// 到点提醒的排程计算（纯函数，不碰系统提醒 / IndexedDB）
import { normalizeSchedule } from '../src/lib/normalize.ts';
import {
  COUNTDOWN_DAYS,
  MAX_REMINDERS,
  REMINDER_WINDOW_DAYS,
  buildReminderPlan,
  describeReminder,
  parseReminderTime,
  reminderSlotOf,
  reminderSlotsOf,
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

/** 基准：2026-12-08 08:00（周二） */
const NOW = new Date(2026, 11, 8, 8, 0, 0, 0).getTime();
const TODAY = '2026-12-08';

function schedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: 's1',
    title: '交报告',
    startDate: TODAY,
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

function withReminder(patch: Partial<Schedule['reminder']>, overrides: Partial<Schedule> = {}): Schedule {
  const base = schedule(overrides);
  return { ...base, reminder: { ...base.reminder, ...patch } };
}

// ---- 时间解析 ----
{
  check('09:00', parseReminderTime('09:00'), { hour: 9, minute: 0 });
  check('7:05 补零', parseReminderTime('7:05'), { hour: 7, minute: 5 });
  check('23:59', parseReminderTime('23:59'), { hour: 23, minute: 59 });
  check('越界退回 09:00', parseReminderTime('25:00'), { hour: 9, minute: 0 });
  check('乱写退回 09:00', parseReminderTime('早上'), { hour: 9, minute: 0 });
  check('空串退回 09:00', parseReminderTime(''), { hour: 9, minute: 0 });
}

// ---- 整体完成：只在倒计时里提醒，每天一条一次性条目 ----
{
  const five = schedule({ startDate: '2026-12-08', durationDays: 5 }); // 结束 12-12
  const slots = reminderSlotsOf(five, { now: NOW, today: TODAY });
  check('倒计时 4 条', slots.map((s) => s.date), ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']);
  check('都是一次性', slots.every((s) => s.daily === false && s.until === null), true);
  check('倒计时文案带自动提升', slots.map((s) => s.content), [
    '还剩 3 天',
    '还剩 2 天 · 紧急度 +1',
    '还剩 1 天 · 紧急度 +2',
    '今天到期 · 紧急度 +3',
  ]);
  check('id 带日期', slots[0].id, 's1@2026-12-09');
  check('带日程 id', slots[0].scheduleId, 's1');
  check('最近一条', reminderSlotOf(five, { now: NOW, today: TODAY })?.date, '2026-12-09');

  // 短任务的过半日落在倒计时里，不再单独发
  check('短任务没有单独过半提醒', slots.length, COUNTDOWN_DAYS + 1);

  // 单日任务：只剩到期当天一条
  const one = reminderSlotsOf(schedule(), { now: NOW, today: TODAY });
  check('单日任务只提醒到期当天', one.map((s) => [s.date, s.content]), [
    ['2026-12-08', '今天到期 · 紧急度 +3'],
  ]);
}

// ---- 整体完成：长任务多一条过半提醒 ----
{
  const long = schedule({ startDate: '2026-12-08', durationDays: 30 }); // 结束 2027-01-06
  const slots = reminderSlotsOf(long, { now: NOW, today: TODAY });
  check('长任务 5 条（过半 + 倒计时）', slots.map((s) => s.date), [
    '2026-12-22',
    '2027-01-03',
    '2027-01-04',
    '2027-01-05',
    '2027-01-06',
  ]);
  check('过半文案', slots[0].content, '过半了 · 紧急度自动 +1');
  check('倒计时第一条（已过半）', slots[1].content, '还剩 3 天 · 紧急度 +1');
}

// ---- 不该排的情况 ----
{
  const now = new Date(2026, 11, 8, 10, 0).getTime();
  check('今天到期但时间已过', reminderSlotsOf(schedule(), { now, today: TODAY }), []);
  check('提醒关闭', reminderSlotsOf(withReminder({ enabled: false }), { now: NOW, today: TODAY }), []);
  check('已完成', reminderSlotsOf(schedule({ completedAt: 5 }), { now: NOW, today: TODAY }), []);
  check('已删除', reminderSlotsOf(schedule({ deletedAt: 5 }), { now: NOW, today: TODAY }), []);
  check('开始日为空', reminderSlotsOf(schedule({ startDate: '' }), { now: NOW, today: TODAY }), []);
  check('已过期', reminderSlotsOf(schedule({ startDate: '2026-12-01', durationDays: 3 }), { now: NOW, today: TODAY }), []);
}

// ---- 每天打卡：一条重复提醒，到结束日为止 ----
{
  const daily = schedule({
    startDate: '2026-12-06',
    durationDays: 5,
    completionMode: 'daily',
  });
  const slot = reminderSlotOf(daily, { now: NOW, today: TODAY });
  check('从今天开始（开始日已过）', [slot?.date, slot?.daily], [TODAY, true]);
  check('重复到结束日', slot?.until, { year: 2026, month: 12, day: 10 });
  check('每天打卡的文案', slot?.content, '每天打卡');
  check('打卡只有一条', reminderSlotsOf(daily, { now: NOW, today: TODAY }).length, 1);

  const skipped = reminderSlotOf({ ...daily, completedDays: [TODAY] }, { now: NOW, today: TODAY });
  check('今天已打卡 → 明天', skipped?.date, '2026-12-09');

  const passed = reminderSlotOf(
    { ...daily, completedDays: [TODAY] },
    { now: new Date(2026, 11, 8, 10, 0).getTime(), today: TODAY },
  );
  check('今天已过时间 + 已打卡 → 明天', passed?.date, '2026-12-09');

  const over = reminderSlotOf(daily, {
    now: new Date(2026, 11, 20, 8, 0).getTime(),
    today: '2026-12-20',
  });
  check('区间已过 → 不排', over, null);

  const lastDay = reminderSlotOf(daily, {
    now: new Date(2026, 11, 10, 8, 0).getTime(),
    today: '2026-12-10',
  });
  check('最后一天仍排', [lastDay?.date, lastDay?.until], ['2026-12-10', { year: 2026, month: 12, day: 10 }]);

  const prevDaily = reminderSlotOf(
    withReminder({ timing: 'prev-day' }, { startDate: '2026-12-09', durationDays: 2, completionMode: 'daily' }),
    { now: NOW, today: TODAY },
  );
  check('提前一天的每天打卡', [prevDaily?.date, prevDaily?.until], [TODAY, { year: 2026, month: 12, day: 9 }]);
}

// ---- 汇总：窗口筛选 + 排序 + 名额上限 ----
{
  const near = schedule({ id: 'near', startDate: '2026-12-08', durationDays: 5 }); // 倒计时 12-09 起
  const far = schedule({ id: 'far', startDate: '2026-12-08', durationDays: 40 }); // 过半 12-28
  const plan = buildReminderPlan([far, near], { now: NOW, today: TODAY });
  check('窗口内只留近的', plan.every((slot) => slot.scheduleId === 'near'), true);

  const wide = buildReminderPlan([far], { now: NOW, today: TODAY, windowDays: 30 });
  check('放宽窗口才纳入', wide.map((slot) => slot.scheduleId), ['far']);

  const many: Schedule[] = Array.from({ length: 5 }, (_, index) => ({
    ...schedule({ id: `m${index}`, startDate: `2026-12-${String(9 + index).padStart(2, '0')}` }),
  }));
  const sorted = buildReminderPlan(many, { now: NOW, today: TODAY });
  check('按触发时间排序', sorted.map((slot) => slot.date), [
    '2026-12-09',
    '2026-12-10',
    '2026-12-11',
    '2026-12-12',
    '2026-12-13',
  ]);
  check('名额上限', buildReminderPlan(many, { now: NOW, today: TODAY, limit: 2 }).length, 2);
  check('默认上限', MAX_REMINDERS, 29);
  check('默认窗口', REMINDER_WINDOW_DAYS, 14);
  check(
    '关掉提醒的不排',
    buildReminderPlan(
      [
        schedule({ id: 'a' }),
        schedule({
          id: 'b',
          reminder: { enabled: false, timing: 'same-day', time: '09:00', status: 'off' },
        }),
      ],
      { now: NOW, today: TODAY },
    ).length,
    1,
  );
}

// ---- 旧数据的 timing 迁移 ----
{
  const legacy = normalizeSchedule({
    id: 'old',
    title: '旧日程',
    startDate: TODAY,
    durationDays: 1,
    priority: 5,
    details: '',
    reminder: { enabled: true, timing: 'day-before-9', time: '08:30', status: 'scheduled' },
    completionMode: 'once',
    completedAt: null,
    completedDays: [],
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
  });
  check('day-before-9 → prev-day', legacy.reminder.timing, 'prev-day');
  check('时间保留', legacy.reminder.time, '08:30');
  check('enabled 保留', legacy.reminder.enabled, true);

  const broken = normalizeSchedule({ reminder: { timing: '什么鬼', time: '99:99', enabled: 'yes' } });
  check('坏 timing 回落 same-day', broken.reminder.timing, 'same-day');
  check('坏时间回落 09:00', broken.reminder.time, '09:00');
  check('非布尔 enabled 视为关闭', broken.reminder.enabled, false);
}

// ---- 界面文案 ----
{
  const slot = reminderSlotOf(schedule(), { now: NOW, today: TODAY });
  check('今天的文案', slot ? describeReminder(slot, TODAY) : null, '今天 09:00');
  const tomorrow = reminderSlotOf(schedule({ startDate: '2026-12-09' }), { now: NOW, today: TODAY });
  check('明天的文案', tomorrow ? describeReminder(tomorrow, TODAY) : null, '明天 09:00');
  const far = reminderSlotOf(schedule({ startDate: '2026-12-20' }), { now: NOW, today: TODAY });
  check('远期的文案', far ? describeReminder(far, TODAY) : null, '12 月 20 日 09:00');
  const daily = reminderSlotOf(
    schedule({ startDate: '2026-12-06', durationDays: 5, completionMode: 'daily' }),
    { now: NOW, today: TODAY },
  );
  check('每天打卡的文案', daily ? describeReminder(daily, TODAY) : null, '今天 09:00 · 每天');
}

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
