// 概览月历：每天的排期数量、点击日期的任务列表与状态
import { normalizeSchedule } from '../src/lib/normalize.ts';
import {
  calendarDayLevel,
  monthCalendarOf,
  monthKeyOf,
  scheduleStateOn,
  shiftMonth,
  tasksOnDate,
} from '../src/lib/calendar.ts';
import type { Schedule } from '../src/types.ts';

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

function schedule(row: Partial<Schedule> = {}): Schedule {
  return normalizeSchedule({
    id: 's1',
    title: '任务',
    startDate: '2026-12-01',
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
    ...row,
  });
}

check('月份键', monthKeyOf('2026-12-25'), '2026-12');
check('下个月', shiftMonth('2026-12', 1), '2027-01');
check('上个月', shiftMonth('2026-01', -1), '2025-12');

check('没有任务不着色', calendarDayLevel(0), 0);
check('1 条任务对应第 1 档', calendarDayLevel(1), 1);
check('5 条任务对应第 5 档', calendarDayLevel(5), 5);
check('10 条任务对应第 10 档', calendarDayLevel(10), 10);
check('超过 10 条保持最高档', calendarDayLevel(12), 10);

// 2026-12-01 是周二：周一留一个空位
const dec = monthCalendarOf('2026-12', [
  schedule({ id: 'a', startDate: '2026-12-01', durationDays: 3, priority: 8 }),
  schedule({ id: 'b', startDate: '2026-12-03', durationDays: 1, priority: 5 }),
  schedule({ id: 'del', startDate: '2026-12-01', durationDays: 31, deletedAt: 1 }),
]);
check('月历按周一开头并补齐整周', dec.map((week) => week.length), [7, 7, 7, 7, 7]);
check('12 月 1 日前有一个空位', dec[0][0], null);
check('12 月 1 日有 1 条任务', dec[0][1]?.date + ':' + dec[0][1]?.count, '2026-12-01:1');
check('12 月 3 日有 2 条任务', dec[0][3]?.date + ':' + dec[0][3]?.count, '2026-12-03:2');
check('12 月 4 日没有任务', dec[0][4]?.date + ':' + dec[0][4]?.count, '2026-12-04:0');
check('12 月 5 日没有任务', dec[0][5]?.count, 0);
check('月末最后一格是 12 月 31 日', dec[4][3]?.date, '2026-12-31');

const list = tasksOnDate(
  [
    schedule({ id: 'low', title: '低', startDate: '2026-12-03', priority: 3 }),
    schedule({ id: 'high', title: '高', startDate: '2026-12-03', priority: 9 }),
    schedule({ id: 'gone', title: '删', startDate: '2026-12-03', priority: 10, deletedAt: 1 }),
  ],
  '2026-12-03',
);
check('当天任务按紧急度排序并排除已删除', list.map((s) => s.id), ['high', 'low']);

check('某天没有任务时为空', tasksOnDate([schedule({ startDate: '2026-12-10' })], '2026-12-09'), []);

const today = '2026-12-03';
check(
  '整体任务未完成 → 待办',
  scheduleStateOn(schedule({ startDate: '2026-12-03', priority: 8 }), '2026-12-03', today).label,
  '待办',
);
check(
  '整体任务已完成',
  scheduleStateOn(
    schedule({ startDate: '2026-12-03', completedAt: new Date(2026, 11, 3, 9).getTime() }),
    '2026-12-03',
    today,
  ),
  { done: true, label: '已完成' },
);
check(
  '整体任务过期',
  scheduleStateOn(schedule({ startDate: '2026-12-01', durationDays: 1 }), '2026-12-01', today),
  { done: false, label: '已过期' },
);

const dailyBase = schedule({
  startDate: '2026-12-01',
  durationDays: 5,
  completionMode: 'daily',
  completedDays: ['2026-12-02'],
});
check('打卡任务已打卡', scheduleStateOn(dailyBase, '2026-12-02', today), { done: true, label: '已打卡' });
check('打卡任务今天待打卡', scheduleStateOn(dailyBase, '2026-12-03', today), {
  done: false,
  label: '待打卡',
});
check('打卡任务过去未打卡', scheduleStateOn(dailyBase, '2026-12-01', today), {
  done: false,
  label: '未打卡',
});

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
