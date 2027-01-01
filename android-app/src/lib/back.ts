import type { ScheduleTab, View } from '../components/BottomNav';

/**
 * 返回键 / 侧滑手势的决策。
 *
 * 规则：
 * - 有弹层（新增 / 编辑 / 回收站 / 还原…）→ 先关弹层
 * - 不在「日程 · 今天」→ 一步回到「日程 · 今天」，不管之前切过多少次底部导航
 * - 在「日程 · 今天」→ 第一次只提示，短时间内再返回一次才真的退出
 *
 * 以前是拿 history 栈当返回栈，底部导航每切一次就压一条历史，
 * 切几下之后要连按很多次才能退出；现在返回是固定行为，与切页次数无关。
 */

export type BackAction = 'close-sheet' | 'go-today' | 'arm-exit' | 'exit';

export interface BackState {
  /** 有弹层打开 */
  sheetOpen: boolean;
  view: View;
  /** 记录分区详情页的分区 id */
  sectionId: string | null;
  /** 日程页当前子标签；只有「今天」才是首页，待办页返回时先回今天 */
  scheduleTab?: ScheduleTab;
}

export interface BackPlan {
  action: BackAction;
  /** 交给原生的结论：只有 exit 才真的退出 App */
  decision: 'handled' | 'exit';
  /** 下一次判断要用的「上次提示时间」，0 表示当前没在等待确认 */
  armedAt: number;
}

/** 两次返回的间隔在这之内才算「确认退出」，超时重新提示 */
export const EXIT_WINDOW_MS = 2500;

/** 第一次返回时的提示文案 */
export const EXIT_HINT = '再返回一次退出记念';

export function planBack(state: BackState, armedAt: number, now: number): BackPlan {
  // 弹层优先：关掉它，页面不动
  if (state.sheetOpen) {
    return { action: 'close-sheet', decision: 'handled', armedAt: 0 };
  }
  // 分区详情、其他页面、日程页的待办子标签：一步回「日程 · 今天」
  const onScheduleToday =
    state.view === 'schedule' &&
    state.sectionId === null &&
    (state.scheduleTab ?? 'today') === 'today';
  if (!onScheduleToday) {
    return { action: 'go-today', decision: 'handled', armedAt: 0 };
  }
  // 已经在「日程 · 今天」：窗口内第二次返回才退出
  if (armedAt > 0 && now >= armedAt && now - armedAt <= EXIT_WINDOW_MS) {
    return { action: 'exit', decision: 'exit', armedAt: 0 };
  }
  return { action: 'arm-exit', decision: 'handled', armedAt: now };
}

/**
 * portal 出去的浮层（比如背景裁剪界面）没法靠 App 的 state 判断，
 * 自己注册一个「关掉我」的回调，返回时最先被关掉。
 */
const closers: Array<() => void | boolean> = [];

/**
 * 注册；返回取消注册的函数（在 effect 的清理里调用）。
 * close 返回 false 表示「本次返回已被消费，但浮层暂不关闭（如导出保存中）」——回调留在栈内，不穿透底层；
 * 返回 void / true 维持原行为：关闭出栈。对旧回调完全兼容。
 */
export function registerBackCloser(close: () => void | boolean): () => void {
  closers.push(close);
  return () => {
    const index = closers.lastIndexOf(close);
    if (index >= 0) closers.splice(index, 1);
  };
}

/** 有浮层就处理最上面那个并返回 true（返回非 false 时关掉出栈；返回 false 时保留在栈内） */
export function runBackCloser(): boolean {
  const close = closers[closers.length - 1];
  if (!close) return false;
  let result: void | boolean = true;
  try {
    result = close();
  } finally {
    // 即使 closer 抛错/重入，也只在返回非 false 时出栈，避免同一异常回调卡在栈顶反复触发
    if (result !== false) {
      const index = closers.lastIndexOf(close);
      if (index >= 0) closers.splice(index, 1);
    }
  }
  return true;
}