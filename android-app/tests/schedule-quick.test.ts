import assert from 'node:assert/strict';
import {
  canQuickPostpone,
  canQuickToggle,
  isCheckedToday,
  postponeScheduleToDate,
  quickToggleLabel,
  tomorrowStartOf,
} from '../src/lib/schedule-quick.ts';
import type { Schedule } from '../src/types.ts';

const base: Schedule = {
  id: 'a1',
  title: '写周报',
  details: '',
  startDate: '2026-12-29',
  durationDays: 5,
  priority: 2,
  completionMode: 'once',
  completedAt: null,
  completedDays: [],
  reminder: { enabled: false, timing: 'same-day', time: '09:00', status: 'off' },
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
};

const today = '2026-12-31';
assert.equal(isCheckedToday(base, today), false);
assert.equal(quickToggleLabel(base, today), '标记完成');
assert.equal(quickToggleLabel({ ...base, completedAt: 123 }, today), '取消完成');

const daily: Schedule = { ...base, completionMode: 'daily', completedDays: [today] };
assert.equal(isCheckedToday(daily, today), true);
assert.equal(quickToggleLabel(daily, today), '取消今日打卡');
assert.equal(quickToggleLabel(daily, today, true), '取消打卡');

assert.equal(canQuickToggle(base, '2020-01-01'), true);
assert.equal(canQuickToggle(daily, today), true);
assert.equal(canQuickToggle(daily, '2026-12-29'), true);
assert.equal(canQuickToggle(daily, '2026-12-28'), false);
assert.equal(canQuickToggle(daily, '2027-01-03'), false);
assert.equal(canQuickToggle({ ...daily, startDate: '2027-01-01' }, '2026-12-31'), false);

const moved = postponeScheduleToDate(daily, tomorrowStartOf(today), 999);
assert.equal(moved.startDate, '2027-01-01');
assert.equal(moved.durationDays, 5);
assert.equal(moved.updatedAt, 999);
assert.equal(daily.startDate, '2026-12-29');

// 快捷「推到明天」适用范围：已完成、已结束打卡、已有打卡历史的不提供
assert.equal(canQuickPostpone(base, today), true);
assert.equal(canQuickPostpone({ ...base, completedAt: 123 }, today), false);
assert.equal(canQuickPostpone(daily, today), false);
assert.equal(canQuickPostpone({ ...daily, completedDays: ['bad-date'] }, today), true);
const dailyEmpty: Schedule = { ...daily, completedDays: [] };
assert.equal(canQuickPostpone(dailyEmpty, today), true);
assert.equal(
  canQuickPostpone({ ...dailyEmpty, startDate: '2026-12-01', durationDays: 3 }, today),
  false,
);

console.log('schedule-quick.test.ts: OK');
