// 返回键 / 侧滑的决策规则（纯函数）
import { EXIT_WINDOW_MS, planBack, registerBackCloser, runBackCloser } from '../src/lib/back.ts';
import type { BackState } from '../src/lib/back.ts';

let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed += 1;
    console.log(`✗ ${name}`);
    console.log(`  实际: ${JSON.stringify(actual)}`);
    console.log(`  期望: ${JSON.stringify(expected)}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

const today: BackState = { sheetOpen: false, view: 'schedule', scheduleTab: 'today', sectionId: null };
const plan = (state: BackState, armedAt: number, now: number) => {
  const result = planBack(state, armedAt, now);
  return { action: result.action, decision: result.decision };
};

// 弹层优先
check(
  '弹层打开时先关弹层',
  plan({ ...today, sheetOpen: true }, 0, 1000),
  { action: 'close-sheet', decision: 'handled' },
);
check(
  '在设置页弹层打开时也是先关弹层',
  plan({ sheetOpen: true, view: 'settings', sectionId: null }, 0, 1000),
  { action: 'close-sheet', decision: 'handled' },
);

// 其他页面一步回今天
check(
  '「日程·待办」一步回今天',
  plan({ sheetOpen: false, view: 'schedule', scheduleTab: 'open', sectionId: null }, 0, 1000),
  { action: 'go-today', decision: 'handled' },
);
check(
  '「专注」一步回今天',
  plan({ sheetOpen: false, view: 'focus', sectionId: null }, 0, 1000),
  { action: 'go-today', decision: 'handled' },
);
check(
  '「记录」分区详情一步回今天',
  plan({ sheetOpen: false, view: 'records', sectionId: 's1' }, 0, 1000),
  { action: 'go-today', decision: 'handled' },
);
check(
  '「设置」一步回今天',
  plan({ sheetOpen: false, view: 'settings', sectionId: null }, 0, 1000),
  { action: 'go-today', decision: 'handled' },
);

// 在「今天」：第一次只提示
const first = planBack(today, 0, 5000);
check('今天第一次返回不退出', { action: first.action, decision: first.decision }, {
  action: 'arm-exit',
  decision: 'handled',
});
check('第一次返回会记下时间', first.armedAt, 5000);

// 窗口内第二次退出
check('2 秒内再返回一次退出', plan(today, 5000, 7000), { action: 'exit', decision: 'exit' });
check(
  '刚好到窗口边界仍算确认',
  plan(today, 5000, 5000 + EXIT_WINDOW_MS),
  { action: 'exit', decision: 'exit' },
);

// 超时重新提示
const late = planBack(today, 5000, 5000 + EXIT_WINDOW_MS + 1);
check('超过窗口要重新提示', { action: late.action, decision: late.decision }, {
  action: 'arm-exit',
  decision: 'handled',
});
check('重新提示会刷新时间', late.armedAt, 5000 + EXIT_WINDOW_MS + 1);

// 回今天会清掉退出确认，避免过一会儿再按直接退出
check(
  '从别的页面回今天时不退出',
  plan({ sheetOpen: false, view: 'moments', sectionId: null }, 5000, 5200),
  { action: 'go-today', decision: 'handled' },
);
check(
  '关弹层后不会残留退出确认',
  planBack({ ...today, sheetOpen: true }, 5000, 5200).armedAt,
  0,
);

// 关键回归：底部导航切多少次都只按一次返回就回今天
let state: BackState = { sheetOpen: false, view: 'schedule', scheduleTab: 'today', sectionId: null };
const tabs: BackState[] = [
  { sheetOpen: false, view: 'schedule', scheduleTab: 'open', sectionId: null },
  { sheetOpen: false, view: 'focus', sectionId: null },
  { sheetOpen: false, view: 'moments', sectionId: null },
  { sheetOpen: false, view: 'anniversary', sectionId: null },
  { sheetOpen: false, view: 'records', sectionId: null },
  { sheetOpen: false, view: 'settings', sectionId: null },
  { sheetOpen: false, view: 'focus', sectionId: null },
  { sheetOpen: false, view: 'anniversary', sectionId: null },
];
for (const item of tabs) state = item;
check('切多次后返回一次就回今天', plan(state, 0, 9000), {
  action: 'go-today',
  decision: 'handled',
});
check(
  '回到今天后第一次返回仍只是提示',
  plan(today, 0, 9100),
  { action: 'arm-exit', decision: 'handled' },
);

// portal 浮层（背景裁剪界面等）注册的「关掉我」回调
check('没有浮层时 runBackCloser 返回 false', runBackCloser(), false);

let closed = '';
const off1 = registerBackCloser(() => {
  closed += 'a';
});
check('有浮层时返回 true', runBackCloser(), true);
check('浮层被关掉', closed, 'a');
off1();
check('取消注册后不再拦截', runBackCloser(), false);

const off2 = registerBackCloser(() => {
  closed += 'b';
});
const off3 = registerBackCloser(() => {
  closed += 'c';
});
runBackCloser();
check('先关最上面那个', closed, 'ac');
runBackCloser();
check('再关下一个', closed, 'acb');
check('关完以后返回 false', runBackCloser(), false);
off2();
off3();

// 保存/渲染 busy 守卫：closer 返回 false 表示「已消费本次返回但不关闭」，绝不能弹出 closer 栈
let guardRuns = 0;
let guardBlocking = true;
const offGuard = registerBackCloser(() => {
  guardRuns += 1;
  if (guardBlocking) return false;
  return undefined;
});
check('busy 时 closer 返回 false 仍视为已拦截', runBackCloser(), true);
check('busy 期间连续两次返回仍拦截且 closer 不出栈', [runBackCloser(), runBackCloser(), guardRuns], [true, true, 3]);
guardBlocking = false;
check('解除 busy 后下一次返回关闭浮层并出栈', runBackCloser(), true);
check('出栈后再次返回交还底层（栈已清空）', runBackCloser(), false);
offGuard();

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');