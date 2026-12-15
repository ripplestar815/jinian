import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildReminderPlan, describeReminder, reminderPlanSignature } from '../src/lib/reminders.ts';
import type { Schedule } from '../src/types.ts';

test('前端版本与安卓工程版本一致', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const gradle = read('../android/app/build.gradle');
  const name = /versionName\s+"([^"]+)"/.exec(gradle);
  const code = /versionCode\s+(\d+)/.exec(gradle);
  assert.ok(name, 'build.gradle 缺少 versionName');
  assert.ok(code, 'build.gradle 缺少 versionCode');
  const pkg = JSON.parse(read('../package.json'));
  const lock = JSON.parse(read('../package-lock.json'));
  assert.equal(pkg.version, name[1]);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
});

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
  assert.equal(plan[0].content, '今天到期 · 紧急度 +3');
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
