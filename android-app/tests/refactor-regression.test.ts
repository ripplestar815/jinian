import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReminderPlan, describeReminder, reminderPlanSignature } from '../src/lib/reminders.ts';
import type { Schedule } from '../src/types.ts';

function makeSchedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: 's1',
    title: '晨跑',

    details: '绕湖两圈',
    startDate: '2026-12-08',
    durationDays: 1,
    completionMode: 'once',
    completedAt: null,
    completedDays: [],
    priority: 5,
    reminder: { enabled: true, time: '09:00', timing: 'same-day', status: 'off' },
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    ...overrides,
  };
}

test('describeReminder 保留中文与时间之间的空格', () => {
  const plan = buildReminderPlan([makeSchedule()], {
    now: new Date(2026, 11, 8, 7, 0).getTime(),
    today: '2026-12-08',
  });
  assert.equal(plan.length, 1);
  assert.equal(plan[0].content, '12 月 8 日 · 绕湖两圈');
  assert.equal(describeReminder(plan[0], '2026-12-08'), '今天 09:00');
  assert.equal(describeReminder(plan[0], '2026-12-07'), '明天 09:00');
  assert.equal(describeReminder(plan[0], '2026-12-01'), '12 月 8 日 09:00');
});

test('reminderPlanSignature 同日去重、跨天放行', () => {
  const schedule = makeSchedule({
    startDate: '2026-12-10',
    completionMode: 'daily',
    durationDays: 5,
  });
  const now = new Date(2026, 11, 8, 8, 0).getTime();
  const planDay1 = buildReminderPlan([schedule], { now, today: '2026-12-08' });
  const planDay1Again = buildReminderPlan([schedule], { now, today: '2026-12-08' });
  const planDay2 = buildReminderPlan([schedule], { now, today: '2026-12-09' });

  assert.equal(
    reminderPlanSignature(planDay1, '2026-12-08'),
    reminderPlanSignature(planDay1Again, '2026-12-08'),
  );
  assert.notEqual(
    reminderPlanSignature(planDay1, '2026-12-08'),
    reminderPlanSignature(planDay2, '2026-12-09'),
  );
});
