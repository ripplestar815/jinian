import {
  dailyCompletionCounts,
  heatmapCellOn,
  heatmapCellsInOrder,
  heatmapGridOf,
  levelOf,
  streakOf,
  totalOf,
} from '../src/lib/stats.ts';
import { addDays, weekdayIdx } from '../src/lib/date.ts';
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

const base = {
  title: 'x',
  details: '',
  priority: 5 as const,
  reminder: { enabled: false, timing: 'same-day', time: '09:00', status: 'off' } as const,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
};

function make(overrides: Partial<Schedule>): Schedule {
  return {
    ...base,
    id: 's1',
    startDate: '2026-12-07',
    durationDays: 1,
    completionMode: 'once',
    completedAt: null,
    completedDays: [],
    ...overrides,
  };
}

// 整体完成按完成当天计
const doneDec7 = new Date(2026, 11, 7, 21, 5).getTime();
const once = make({ completedAt: doneDec7 });
const counts = dailyCompletionCounts([once], '2026-12-01', '2026-12-14');
check('整体完成计到完成日', counts.get('2026-12-07'), 1);
check('区间外不计', counts.get('2026-12-20'), undefined);

// 每天打卡的每一天都计
const daily = make({
  id: 'd1',
  startDate: '2026-12-01',
  durationDays: 10,
  completionMode: 'daily',
  completedDays: ['2026-12-05', '2026-12-06', '2026-12-20'],
});
const dailyCounts = dailyCompletionCounts([daily], '2026-12-01', '2026-12-14');
check('打卡日各计 1', [dailyCounts.get('2026-12-05'), dailyCounts.get('2026-12-06')], [1, 1]);
check('窗口外打卡不计', dailyCounts.get('2026-12-20'), undefined);

// 同一天多条会累加
const both = dailyCompletionCounts(
  [make({ id: 'a', completedAt: doneDec7 }), make({ id: 'b', completedAt: doneDec7 })],
  '2026-12-01',
  '2026-12-14',
);
check('同一天累加', both.get('2026-12-07'), 2);

// 5×7 方格：周一开始，截止本周日
const grid = heatmapGridOf('2026-12-13', new Map([['2026-12-13', 3]]));
check('共 5 列', grid.columns.length, 5);
check('每列 7 天', grid.columns.every((col) => col.length === 7), true);
check('起始是周一', weekdayIdx(grid.start), 1);
check('结束是周日', weekdayIdx(grid.end), 0);
check('范围是最近 5 周共 35 天', grid.end, addDays(grid.start, 34));
check('今天在阵内且有计数', grid.columns[4][6], {
  date: '2026-12-13',
  count: 3,
  future: false,
});
check('今天不是未来格', grid.columns[4][6].future, false);
const midWeek = heatmapGridOf('2026-12-09', new Map());
check('本周之后的格子是未来格', midWeek.columns[4][3].future, true);
check('今天仍是实际格', midWeek.columns[4][2].future, false);
const ordered = heatmapCellsInOrder(grid);
check('展示顺序长度 35', ordered.length, 35);
check(
  '展示顺序按日期严格递增',
  ordered.every((cell, index) => index === 0 || cell.date > ordered[index - 1].date),
  true,
);
check(
  '每行从周一开始',
  [0, 7, 14, 21, 28].every((index) => weekdayIdx(ordered[index].date) === 1),
  true,
);
check('首格是起始周一', ordered[0].date, grid.start);
check('末格是结束周日', ordered[34].date, grid.end);
check('按日期取格子', heatmapCellOn(grid, '2026-12-13'), {
  date: '2026-12-13',
  count: 3,
  future: false,
});
const updatedGrid = heatmapGridOf('2026-12-13', new Map([['2026-12-13', 5]]));
check('数据变化后取到最新数量', heatmapCellOn(updatedGrid, '2026-12-13')?.count, 5);
check('窗口外日期返回空', heatmapCellOn(grid, '2027-01-01'), null);

// 档位与连续天数
check('0 条是 0 档', levelOf(0), 0);
check('1 条是 1 档', levelOf(1), 1);
check('2 条是 2 档', levelOf(2), 2);
check('4 条是 3 档', levelOf(4), 3);
check('5 条封顶 4 档', levelOf(5), 4);

const streakCounts = new Map([
  ['2026-12-13', 1],
  ['2026-12-12', 2],
  ['2026-12-11', 1],
  ['2026-12-09', 3],
]);
check('连续天数遇到断档停', streakOf(streakCounts, '2026-12-13'), 3);
check('今天没完成从昨天算', streakOf(streakCounts, '2026-12-14'), 3);
check('完全没记录是 0', streakOf(new Map(), '2026-12-13'), 0);
check('合计只加有数值的日期', totalOf(streakCounts), 7);

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
if (failed > 0) throw new Error(`${failed} 项未通过`);
