// 桌面卡片快照同步：内容去重、立即下发、发送中合并、切后台补发与失败重试
import { buildWidgetSnapshot } from '../src/lib/widget-snapshot.ts';
import type { WidgetSnapshot } from '../src/lib/widget-snapshot.ts';
import { createWidgetSnapshotSync, widgetSnapshotSignature } from '../src/lib/widget-sync.ts';
import type { Schedule } from '../src/types.ts';

let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed++;
    console.log(`✗ ${name}\n   期望 ${JSON.stringify(expected)}\n   实际 ${JSON.stringify(actual)}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

function schedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: 's1',
    title: '交报告',
    startDate: '2026-12-14',
    durationDays: 1,
    priority: 5,
    details: '',
    reminder: { enabled: false, timing: 'same-day', time: '09:00', status: 'off' },
    completionMode: 'once',
    completedAt: null,
    completedDays: [],
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    ...overrides,
  };
}

const TODAY = '2026-12-14';
const NOW = new Date(2026, 11, 14, 9, 30).getTime();

function snapshotOf(title: string, now = NOW, hidden = false): WidgetSnapshot {
  return buildWidgetSnapshot([schedule({ title })], TODAY, { hidden, now });
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function main() {
  {
    const base = snapshotOf('交报告');
    const later = snapshotOf('交报告', NOW + 5000);
    check('内容相同但生成时间不同，签名一致', widgetSnapshotSignature(base), widgetSnapshotSignature(later));
    check('隐藏开关变化会改变签名', widgetSnapshotSignature(base) !== widgetSnapshotSignature(snapshotOf('交报告', NOW, true)), true);
    check('标题变化会改变签名', widgetSnapshotSignature(base) !== widgetSnapshotSignature(snapshotOf('洗车')), true);
    const tomorrow = buildWidgetSnapshot([schedule()], '2026-12-15', { hidden: false, now: NOW });
    check('跨天会改变签名', widgetSnapshotSignature(base) !== widgetSnapshotSignature(tomorrow), true);
    const forced = buildWidgetSnapshot([schedule()], TODAY, {
      hidden: false,
      themePreference: 'light',
      now: NOW,
    });
    check('主题偏好变化会改变签名', widgetSnapshotSignature(base) !== widgetSnapshotSignature(forced), true);
  }

  {
    const sent: WidgetSnapshot[] = [];
    const sync = createWidgetSnapshotSync(async (value) => {
      sent.push(value);
    });
    sync.push(snapshotOf('交报告'));
    check('首次推送立即下发，不再等待防抖', sent.length, 1);
    sync.push(snapshotOf('交报告', NOW + 1000));
    check('内容未变不重复下发', sent.length, 1);
    await tick();
    sync.push(snapshotOf('洗车'));
    check('上次完成后新内容立即下发', sent.map((item) => item.items[0].title), ['交报告', '洗车']);
  }

  {
    const sent: string[][] = [];
    const resolvers: Array<() => void> = [];
    const sync = createWidgetSnapshotSync(
      (value) =>
        new Promise<void>((resolve) => {
          sent.push(value.items.map((item) => item.title));
          resolvers.push(resolve);
        }),
    );
    sync.push(snapshotOf('A'));
    check('发送中：第一份立刻发出', sent.length, 1);
    sync.push(snapshotOf('B'));
    sync.push(snapshotOf('C'));
    check('发送中不并发调用原生', sent.length, 1);
    resolvers.shift()!();
    await tick();
    check('上一份结束后只补发最新一份', sent.map((titles) => titles[0]), ['A', 'C']);
    resolvers.shift()!();
    await tick();
    check('全部发送完成后不再重复调用', sent.length, 2);
  }

  {
    const sent: string[][] = [];
    const resolvers: Array<() => void> = [];
    const sync = createWidgetSnapshotSync(
      (value) =>
        new Promise<void>((resolve) => {
          sent.push(value.items.map((item) => item.title));
          resolvers.push(resolve);
        }),
    );
    sync.push(snapshotOf('A'));
    sync.push(snapshotOf('B'));
    check('flush 前 B 还在等待', sent.map((titles) => titles[0]), ['A']);
    sync.flush();
    check('flush 立刻把最新快照交给原生', sent.map((titles) => titles[0]), ['A', 'B']);
    resolvers.shift()!();
    await tick();
    resolvers.shift()!();
    await tick();
    check('flush 之后旧任务完成不会重发或回退', sent.map((titles) => titles[0]), ['A', 'B']);
  }

  {
    let attempts = 0;
    let shouldFail = true;
    const sync = createWidgetSnapshotSync(async () => {
      attempts += 1;
      if (shouldFail) throw new Error('bridge failed');
    });
    sync.push(snapshotOf('A'));
    await tick();
    check('首次发送失败只调用一次，不自动死循环重试', attempts, 1);
    shouldFail = false;
    sync.retry();
    await tick();
    check('回到前台 retry 可补发同一份快照', attempts, 2);
    sync.retry();
    await tick();
    check('补发成功后 retry 不重复调用', attempts, 2);
  }

  {
    let attempts = 0;
    let shouldFail = true;
    const sync = createWidgetSnapshotSync(async () => {
      attempts += 1;
      if (shouldFail) throw new Error('bridge failed');
    });
    sync.push(snapshotOf('A'));
    await tick();
    check('失败后等待重试', attempts, 1);
    shouldFail = false;
    sync.push(snapshotOf('B'));
    await tick();
    check('失败后出现新内容会立即重新下发', attempts, 2);
  }

  if (failed > 0) {
    throw new Error(`${failed} 项未通过`);
  }
  console.log('全部通过');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
