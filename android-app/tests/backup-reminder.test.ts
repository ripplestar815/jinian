// 备份提醒：30 天时间计算、设置页文案与系统提醒排程（纯函数，不碰 DOM / IndexedDB）
import {
  BACKUP_REMIND_AFTER_DAYS,
  backupReminderStatusOf,
  describeLastBackupExport,
} from '../src/lib/backup-reminder.ts';
import {
  MAX_REMINDERS,
  buildBackupReminderSlot,
  buildReminderPlan,
  reminderPlanForSync,
  reminderPlanSignature,
} from '../src/lib/reminders.ts';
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
    startDate: '2026-12-30',
    durationDays: 1,
    priority: 5,
    details: '',
    reminder: { enabled: true, timing: 'same-day', time: '09:00', status: 'pending' },
    completionMode: 'once',
    completedAt: null,
    completedDays: [],
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    ...overrides,
  };
}

const EXPORTED_AT = new Date(2026, 11, 1, 10, 0, 0, 0).getTime();
const TRACKED_AT = new Date(2026, 10, 1, 10, 0, 0, 0).getTime();
const NOW = new Date(2026, 11, 30, 8, 0, 0, 0).getTime();
const TODAY = '2026-12-30';

// ---- 30 天状态 ----
{
  const before = backupReminderStatusOf(EXPORTED_AT, TRACKED_AT, '2026-12-30');
  check('导出第 29 天尚未到期', [before.daysSince, before.overdue, before.dueDate, before.neverExported], [
    29,
    false,
    '2026-12-31',
    false,
  ]);
  check('阈值是 30 天', BACKUP_REMIND_AFTER_DAYS, 30);

  const due = backupReminderStatusOf(EXPORTED_AT, TRACKED_AT, '2026-12-31');
  check('第 30 天到期', [due.daysSince, due.overdue], [30, true]);
  check('超过 30 天仍提示', [backupReminderStatusOf(EXPORTED_AT, TRACKED_AT, '2027-01-05').daysSince, backupReminderStatusOf(EXPORTED_AT, TRACKED_AT, '2027-01-05').overdue], [35, true]);

  const never = backupReminderStatusOf(null, TRACKED_AT, '2026-12-30');
  check('从未导出从开始有数据起算', [never.neverExported, never.daysSince, never.overdue], [true, 59, true]);
}

// ---- 设置页文案 ----
{
  check('尚未导出文案', describeLastBackupExport(backupReminderStatusOf(null, TRACKED_AT, TODAY), TODAY), '尚未导出');
  check('今天导出文案', describeLastBackupExport(backupReminderStatusOf(NOW, TRACKED_AT, TODAY), TODAY), '今天');
  check(
    '历史导出天数',
    describeLastBackupExport(backupReminderStatusOf(EXPORTED_AT, TRACKED_AT, '2026-12-31'), '2026-12-31'),
    '12 月 1 日（30 天前）',
  );
}

// ---- 系统提醒条目 ----
{
  check('没有数据不排备份提醒', buildBackupReminderSlot({
    lastExportAt: EXPORTED_AT,
    trackingSince: TRACKED_AT,
    time: '09:00',
    hasData: false,
    now: NOW,
    today: TODAY,
  }), null);

  const slot = buildBackupReminderSlot({
    lastExportAt: EXPORTED_AT,
    trackingSince: TRACKED_AT,
    time: '08:30',
    hasData: true,
    now: NOW,
    today: TODAY,
  });
  check('到期日当天默认时间', [
    slot?.date,
    slot?.year,
    slot?.month,
    slot?.day,
    slot?.hour,
    slot?.minute,
    slot?.backup,
    slot?.anniversary,
  ], ['2026-12-31', 2026, 12, 31, 8, 30, true, false]);
  check('已导出过的文案', slot?.content, '距上次备份已超过 30 天，花一分钟导出一份吧');

  const neverSlot = buildBackupReminderSlot({
    lastExportAt: null,
    trackingSince: EXPORTED_AT,
    time: '08:30',
    hasData: true,
    now: NOW,
    today: TODAY,
  });
  check('从未导出的文案', neverSlot?.content, '还没有导出过备份，花一分钟保存一份吧');

  const dueDayBeforeTime = buildBackupReminderSlot({
    lastExportAt: EXPORTED_AT,
    trackingSince: TRACKED_AT,
    time: '09:00',
    hasData: true,
    now: new Date(2026, 11, 31, 8, 0).getTime(),
    today: '2026-12-31',
  });
  check('到期日当天还没到时间仍排', dueDayBeforeTime?.date, '2026-12-31');

  const dueDayPassed = buildBackupReminderSlot({
    lastExportAt: EXPORTED_AT,
    trackingSince: TRACKED_AT,
    time: '09:00',
    hasData: true,
    now: new Date(2026, 11, 31, 10, 0).getTime(),
    today: '2026-12-31',
  });
  check('逾期后不补发系统提醒', dueDayPassed, null);
}

// ---- 接入提醒计划：占一条名额、与日程一起排序 ----
{
  const backup = buildBackupReminderSlot({
    lastExportAt: EXPORTED_AT,
    trackingSince: TRACKED_AT,
    time: '09:00',
    hasData: true,
    now: NOW,
    today: TODAY,
  });
  const plan = buildReminderPlan([schedule({ startDate: '2026-12-30', durationDays: 3 })], {
    now: NOW,
    today: TODAY,
    backup,
  });
  check('日程提醒与备份提醒一起下发', plan.map((item) => item.id), [
    's1@2026-12-30',
    'backup@2026-12-31',
    's1@2026-12-31',
    's1@2027-01-01',
  ]);
  check('按触发时间排序', plan.map((item) => item.date), [
    '2026-12-30',
    '2026-12-31',
    '2026-12-31',
    '2027-01-01',
  ]);
  check('同步函数带上备份提醒', reminderPlanForSync([], true, TODAY, [], backup)?.map((item) => item.id), [
    'backup@2026-12-31',
  ]);
  check('通知总开关关闭不排备份提醒', reminderPlanForSync([], false, TODAY, [], backup), []);
  check(
    '签名包含备份标记',
    reminderPlanSignature([backup!], TODAY).includes('"backup":true'),
    true,
  );

  // 40 条日程挤名额时，仍给备份提醒留 1 条，总数不超过 29（另留 1 条测试提醒）
  const crowded = Array.from({ length: 40 }, (_, index) =>
    schedule({ id: `m${String(index).padStart(2, '0')}` }),
  );
  const full = buildReminderPlan(crowded, { now: NOW, today: TODAY, backup });
  check('带备份提醒时总名额仍为 29', full.length, MAX_REMINDERS);
  check('名额满仍保留备份提醒', full.some((item) => item.backup === true), true);
  check('日程只占剩余 28 条', full.filter((item) => item.backup !== true).length, MAX_REMINDERS - 1);
}

if (failed > 0) {
  throw new Error(` ${failed} 项未通过 `);
}
console.log('全部通过');
