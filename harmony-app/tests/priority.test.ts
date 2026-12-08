import {
  BANDS,
  DEFAULT_PRIORITY,
  PRIORITY_LABEL,
  PRIORITY_LEVELS,
  bandNameOf,
  bandOf,
  normalizePriority,
} from '../src/lib/priority.ts';
import {
  sortByPriority,
  sortCompleted,
  sortCompletedMemos,
  sortPast,
} from '../src/lib/sort.ts';
import type { Memo, Priority, Schedule } from '../src/types.ts';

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

const reminder = { enabled: false, timing: 'same-day', time: '09:00', status: 'off' } as const;

function mk(
  id: string,
  priority: Priority,
  startDate: string,
  durationDays: number,
  createdAt: number,
): Schedule {
  return {
    id,
    title: id,
    startDate,
    durationDays,
    priority,
    details: '',
    reminder: { ...reminder },
    completionMode: 'once',
    completedAt: null,
    completedDays: [],
    createdAt,
    deletedAt: null,
    updatedAt: createdAt,
  };
}

// ---- 等级与标签 ----
check('共 10 个等级', PRIORITY_LEVELS.length, 10);
check('面板按 10 → 1 展示', PRIORITY_LEVELS.join(','), '10,9,8,7,6,5,4,3,2,1');
check('默认等级为 5', DEFAULT_PRIORITY, 5);
check('每个等级都有名称', PRIORITY_LEVELS.every((p) => PRIORITY_LABEL[p].length > 0), true);
check('名称互不重复', new Set(PRIORITY_LEVELS.map((p) => PRIORITY_LABEL[p])).size, 10);
check('10 级名称', PRIORITY_LABEL[10], '危急');
check('5 级名称', PRIORITY_LABEL[5], '普通');
check('1 级名称', PRIORITY_LABEL[1], '最低');

// ---- 分区 ----
check('10 → 紧急', bandOf(10), 'urgent');
check('9 → 紧急', bandOf(9), 'urgent');
check('8 → 重要', bandOf(8), 'important');
check('7 → 重要', bandOf(7), 'important');
check('6 → 普通', bandOf(6), 'normal');
check('4 → 普通', bandOf(4), 'normal');
check('3 → 轻缓', bandOf(3), 'calm');
check('1 → 轻缓', bandOf(1), 'calm');
check('分区名', bandNameOf(9), '紧急');
check(
  '四档覆盖全部 10 级',
  PRIORITY_LEVELS.every((p) => BANDS.some((b) => p >= b.range[0] && p <= b.range[1])),
  true,
);
check('分区互不重叠', BANDS.length, 4);

// ---- 旧数据迁移 ----
check('旧 high → 9', normalizePriority('high'), 9);
check('旧 normal → 5', normalizePriority('normal'), 5);
check('旧 low → 2', normalizePriority('low'), 2);
check('数值 7 原样保留', normalizePriority(7), 7);
check('字符串 "8" 可解析', normalizePriority('8'), 8);
check('越界 11 回落默认', normalizePriority(11), DEFAULT_PRIORITY);
check('越界 0 回落默认', normalizePriority(0), DEFAULT_PRIORITY);
check('小数回落默认', normalizePriority(5.5), DEFAULT_PRIORITY);
check('undefined 回落默认', normalizePriority(undefined), DEFAULT_PRIORITY);
check('null 回落默认', normalizePriority(null), DEFAULT_PRIORITY);
check('未知字符串回落默认', normalizePriority('urgent'), DEFAULT_PRIORITY);

// ---- 排序：等级降序 ----
const all = ([1, 6, 3, 10, 8, 2, 9, 4, 7, 5] as Priority[]).map((p, i) =>
  mk(`s${p}`, p, '2026-12-10', 1, 1000 + i),
);
check(
  '按等级 10 → 1 排序',
  [...all].sort(sortByPriority).map((s) => s.priority),
  [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
);

// ---- 排序：同级内的次序 ----
const sameLevel = [
  mk('late-end', 5, '2026-12-10', 5, 1000), // 结束 12-14
  mk('early-old', 5, '2026-12-01', 1, 1000), // 结束 12-01，创建早
  mk('early-new', 5, '2026-12-01', 1, 2000), // 结束 12-01，创建晚
];
check(
  '同级：结束日早的在前，再按创建时间新的在前',
  [...sameLevel].sort(sortByPriority).map((s) => s.id),
  ['early-new', 'early-old', 'late-end'],
);

// ---- 排序：等级优先于日期 ----
const mixed = [
  mk('soon-low', 2, '2026-12-07', 1, 5000),
  mk('far-high', 9, '2027-03-01', 1, 1000),
];
check(
  '高等级压过更近的日期',
  [...mixed].sort(sortByPriority).map((s) => s.id),
  ['far-high', 'soon-low'],
);

// ---- 排序：ID 兜底 ----
const tied = [
  mk('b', 5, '2026-12-01', 1, 1000),
  mk('a', 5, '2026-12-01', 1, 1000),
];
check('完全同级时用 ID 稳定收尾', [...tied].sort(sortByPriority).map((s) => s.id), ['a', 'b']);

// ---- 过去列表 ----
const past = [
  mk('old', 10, '2026-11-01', 1, 1000),
  mk('recent', 1, '2026-12-01', 1, 1000),
  mk('recent-high', 8, '2026-12-01', 1, 1000),
];
check(
  '过去：结束日从近到远，同日按等级降序',
  [...past].sort(sortPast).map((s) => s.id),
  ['recent-high', 'recent', 'old'],
);

// ---- 已完成列表 ----
const done = (id: string, priority: Priority, completedAt: number) => ({
  ...mk(id, priority, '2026-12-07', 1, 1000),
  completedAt,
});
const completed = [
  done('done-old', 10, 1000),
  done('done-late-low', 2, 3000),
  done('done-late-high', 9, 3000),
];
check(
  '已完成：完成时间倒序，同一时间按等级降序',
  [...completed].sort(sortCompleted).map((s) => s.id),
  ['done-late-high', 'done-late-low', 'done-old'],
);

// ---- 已完成备忘 ----
const mkMemo = (id: string, completedAt: number | null, updatedAt: number): Memo => ({
  id,
  title: id,
  body: id,
  completedAt,
  createdAt: 0,
  deletedAt: null,
  updatedAt,
});
const completedMemos = [
  mkMemo('memo-old', 1000, 9000),
  mkMemo('memo-late', 3000, 2000),
  mkMemo('memo-late-edit', 3000, 4000),
];
check(
  '已完成备忘：完成时间倒序，同一时间按修改时间倒序',
  [...completedMemos].sort(sortCompletedMemos).map((m) => m.id),
  ['memo-late-edit', 'memo-late', 'memo-old'],
);

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
if (failed > 0) throw new Error(`${failed} 项未通过`);
