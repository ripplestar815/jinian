import {
  completionEvents,
  dailyDoneCount,
  isArchivedOn,
  isOverdueOn,
  isPendingOn,
} from '../src/lib/completion.ts';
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
  deletedAt: null,
  updatedAt: 0,
};

const daily: Schedule = {
  ...base,
  id: 'daily',
  startDate: '2026-12-07',
  durationDays: 7,
  completionMode: 'daily',
  completedAt: null,
  completedDays: ['2026-12-07', '2026-12-08', '2026-12-20'],
};

const once: Schedule = {
  ...base,
  id: 'once',
  startDate: '2026-12-07',
  durationDays: 3,
  completionMode: 'once',
  completedAt: Date.UTC(2026, 11, 7, 3),
  completedDays: [],
};

const overdueOnce: Schedule = {
  ...base,
  id: 'overdue',
  startDate: '2026-12-01',
  durationDays: 2,
  completionMode: 'once',
  completedAt: null,
  completedDays: [],
};

check('打卡天数忽略有效期外的日期', dailyDoneCount(daily), 2);
check('打卡日程今天已勾选则今天不再待办', isPendingOn(daily, '2026-12-08'), false);
check('打卡日程次日重新待办', isPendingOn(daily, '2026-12-09'), true);
check('打卡日程最后一天仍未归档', isArchivedOn(daily, '2026-12-13'), false);
check('打卡日程结束后归档', isArchivedOn(daily, '2026-12-14'), true);
check('打卡日程不算过期', isOverdueOn(daily, '2026-12-20'), false);
check('整体完成立即归档', isArchivedOn(once, '2026-12-07'), true);
check('整体完成不再待办', isPendingOn(once, '2026-12-07'), false);
check('未完成的整体日程过期', isOverdueOn(overdueOnce, '2026-12-07'), true);
check('过期日程不归档', isArchivedOn(overdueOnce, '2026-12-07'), false);

const events = completionEvents([daily, once, overdueOnce]);
check('完成事件：打卡按天 + 整体完成', events.length, 3);
check(
  '打卡事件带第几天',
  events
    .filter((event) => event.schedule.id === 'daily')
    .map((event) => event.day),
  [1, 2],
);

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
if (failed > 0) throw new Error(`${failed} 项未通过`);