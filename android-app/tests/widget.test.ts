// 桌面卡片只读快照（纯函数）
import { buildWidgetSnapshot, WIDGET_ITEM_LIMIT } from '../src/lib/widget-snapshot.ts';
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

{
  const rows: Schedule[] = [
    schedule({ id: 'low', title: '洗车', priority: 2 }),
    schedule({ id: 'high', title: '交报告', priority: 9, startDate: '2026-12-14', durationDays: 3 }),
    schedule({
      id: 'done-once',
      title: '已完成',
      priority: 10,
      completedAt: NOW,
    }),
    schedule({ id: 'future', title: '还没开始', startDate: '2026-12-20' }),
    schedule({ id: 'past', title: '已过期', startDate: '2026-12-01', durationDays: 3 }),
    schedule({
      id: 'daily',
      title: '每日跑步',
      startDate: '2026-12-01',
      durationDays: 30,
      priority: 6,
      completionMode: 'daily',
      completedDays: ['2026-12-14'],
    }),
    schedule({
      id: 'daily-open',
      title: '背单词',
      startDate: '2026-12-01',
      durationDays: 30,
      priority: 7,
      completionMode: 'daily',
      completedDays: ['2026-12-13'],
    }),
  ];
  const snapshot = buildWidgetSnapshot(rows, TODAY, { hidden: false, now: NOW });
  check('版本', snapshot.version, 1);
  check('日期文案', snapshot.dateLabel, '12 月 14 日');
  check('星期', snapshot.weekday, '周一');
  check('只统计今天待办', snapshot.pendingCount, 3);
  check('按当前紧急度排序并带颜色（含临近自动提升）', snapshot.items.map((item) => [item.title, item.color]), [
    ['交报告', '#c22250'],
    ['背单词', '#855f00'],
    ['洗车', '#1f7038'],
  ]);
  const dueToday = buildWidgetSnapshot(
    [schedule({ id: 'due', title: '今天到期', priority: 5 })],
    TODAY,
    { hidden: false, now: NOW },
  );
  check('今天到期按提升后的 8 级取色', dueToday.items[0].color, '#9a4d0c');
  check('单次日程文案', snapshot.items[0].meta, '还剩 2 天');
  check('每天打卡文案', snapshot.items[1].meta, '每天打卡');
  check('今天到期文案', snapshot.items[2].meta, '今天到期');
  check('今日完成数包含当天打卡和完成', snapshot.completedToday, 2);
  check('生成时间', snapshot.generatedAt, NOW);
  check('默认浅色主题', snapshot.theme, 'light');
  check(
    '深色主题跟随应用',
    buildWidgetSnapshot(rows, TODAY, { hidden: false, theme: 'dark', now: NOW }).theme,
    'dark',
  );
  check('默认主题偏好为跟随系统', snapshot.themePreference, 'system');
  check(
    '主题偏好随参数下发',
    buildWidgetSnapshot(rows, TODAY, { hidden: false, theme: 'dark', themePreference: 'dark', now: NOW })
      .themePreference,
    'dark',
  );
}

{
  const many: Schedule[] = Array.from({ length: 6 }, (_, index) =>
    schedule({ id: `m${index}`, title: `任务 ${index}`, priority: (index + 1) as Schedule['priority'] }),
  );
  const full = buildWidgetSnapshot(many, TODAY, { hidden: false, now: NOW });
  check('最多下发 4 条', full.items.length, WIDGET_ITEM_LIMIT);
  check('待办总数仍是全部', full.pendingCount, 6);

  const hidden = buildWidgetSnapshot(many, TODAY, { hidden: true, now: NOW });
  check('隐藏内容不携带标题', hidden.items, []);
  check('隐藏内容保留数量', hidden.pendingCount, 6);
  check('隐藏标记', hidden.hidden, true);
}

{
  const empty = buildWidgetSnapshot([], TODAY, { hidden: false, now: NOW });
  check('空列表待办数为 0', [empty.pendingCount, empty.items.length, empty.completedToday], [0, 0, 0]);

  const longTitle = buildWidgetSnapshot(
    [schedule({ title: '很长的标题'.repeat(20) })],
    TODAY,
    { hidden: false, now: NOW },
  );
  check('标题截断到 60 字', longTitle.items[0].title.length, 60);

  const noTitle = buildWidgetSnapshot([schedule({ title: '   ' })], TODAY, {
    hidden: false,
    now: NOW,
  });
  check('空标题兜底', noTitle.items[0].title, '未命名日程');
}

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
