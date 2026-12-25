// 到点提醒的排程计算（纯函数，不碰系统提醒 / IndexedDB）
import { normalizeSchedule } from '../src/lib/normalize.ts';
import {
  COUNTDOWN_DAYS,
  MAX_REMINDERS,
  REMINDER_WINDOW_DAYS,
  anniversaryReminderSlotOf,
  anniversaryReminderSlotsOf,
  buildReminderPlan,
  describeReminder,
  parseReminderTime,
  reminderPlanForSync,
  reminderSlotOf,
  reminderSlotsOf,
} from '../src/lib/reminders.ts';
import type { Anniversary, Schedule } from '../src/types.ts';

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

check('尚未成功读库时保留原有提醒', reminderPlanForSync(null, true, TODAY), null);
check('正常读到空库才清空提醒', reminderPlanForSync([], true, TODAY), []);
check('读库失败仍允许手动关闭通知', reminderPlanForSync(null, false, TODAY), []);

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

// ---- 汇总：近期优先 + 空位补远期 + 排序 + 名额上限 ----
{
  const near = schedule({ id: 'near', startDate: '2026-12-08', durationDays: 5 }); // 倒计时 12-09 起
  const far = schedule({ id: 'far', startDate: '2026-12-08', durationDays: 40 }); // 过半 12-27
  const plan = buildReminderPlan([far, near], { now: NOW, today: TODAY });
  check('近期提醒不被远期挤掉', plan.filter((slot) => slot.scheduleId === 'near').map((slot) => slot.date), [
    '2026-12-09',
    '2026-12-10',
    '2026-12-11',
    '2026-12-12',
  ]);
  check('有空位时补远期日程', plan.map((slot) => slot.date), [
    '2026-12-09',
    '2026-12-10',
    '2026-12-11',
    '2026-12-12',
    '2026-12-27',
    '2027-01-13',
    '2027-01-14',
    '2027-01-15',
    '2027-01-16',
  ]);

  const wide = buildReminderPlan([far], { now: NOW, today: TODAY, windowDays: 30 });
  check('放宽窗口后仍按时间排全部候选', wide.map((slot) => slot.date), [
    '2026-12-27',
    '2027-01-13',
    '2027-01-14',
    '2027-01-15',
    '2027-01-16',
  ]);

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
  check(
    '已完成和已删除不排',
    buildReminderPlan(
      [
        schedule({ id: 'done', completedAt: 5 }),
        schedule({ id: 'gone', deletedAt: 5 }),
      ],
      { now: NOW, today: TODAY },
    ).length,
    0,
  );
}

// ---- 长期日程：14 天窗口外也要有余量时覆盖 ----
{
  const now = new Date(2026, 11, 14, 8, 0, 0, 0).getTime();
  const today = '2026-12-14';
  const long = schedule({
    id: 'long',
    startDate: '2026-12-14',
    durationDays: 60,
    reminder: { enabled: true, timing: 'same-day', time: '09:00', status: 'pending' },
  });
  const slots = reminderSlotsOf(long, { now, today });
  check('60 天任务候选 5 条', slots.map((slot) => slot.date), [
    '2027-01-12',
    '2027-02-08',
    '2027-02-09',
    '2027-02-10',
    '2027-02-11',
  ]);
  const plan = buildReminderPlan([long], { now, today });
  check('60 天任务有空位时全部纳入', plan.map((slot) => slot.date), [
    '2027-01-12',
    '2027-02-08',
    '2027-02-09',
    '2027-02-10',
    '2027-02-11',
  ]);
  // 同步函数不接收 now，会走真实时钟；临时把 Date.now 钉在基准时间，避免日期过去后用例失效
  const realNow = Date.now;
  Date.now = () => now;
  try {
    check('同步函数也带上远期提醒', reminderPlanForSync([long], true, today)?.length, 5);
  } finally {
    Date.now = realNow;
  }

  // 名额被近期提醒占满时，远期任务一条都不挤进来
  const crowded: Schedule[] = Array.from({ length: MAX_REMINDERS + 1 }, (_, index) =>
    schedule({
      id: `near-${String(index).padStart(2, '0')}`,
      startDate: '2026-12-15',
      durationDays: 1,
    }),
  );
  const fullPlan = buildReminderPlan([...crowded, long], { now, today });
  check('名额满时只保留 29 条', fullPlan.length, MAX_REMINDERS);
  check('名额满时远期不挤掉近期', fullPlan.every((slot) => slot.scheduleId !== 'long'), true);

  // 多个远期任务：先保证每个日程至少有一条，再按时间补后续
  const farTasks: Schedule[] = Array.from({ length: 10 }, (_, index) =>
    schedule({
      id: `far-${String(index).padStart(2, '0')}`,
      startDate: '2026-12-20',
      durationDays: 60,
    }),
  );
  const nearTwo = [
    schedule({ id: 'n1', startDate: '2026-12-14', durationDays: 3 }),
    schedule({ id: 'n2', startDate: '2026-12-16', durationDays: 3 }),
  ];
  const covered = buildReminderPlan([...nearTwo, ...farTasks], { now, today });
  const coveredIds = new Set(covered.map((slot) => slot.scheduleId));
  check('每个远期日程至少覆盖一条', farTasks.every((task) => coveredIds.has(task.id)), true);
  check('补远期时仍保留近期', nearTwo.every((task) => coveredIds.has(task.id)), true);
  check('总名额仍受限', covered.length <= MAX_REMINDERS, true);

  // 超过 29 条候选：按时间取前 29，跨年日期排序正确
  const tooMany: Schedule[] = Array.from({ length: 40 }, (_, index) => {
    const day = new Date(2027, 0, 1 + index);
    const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    return schedule({ id: `x-${String(index).padStart(2, '0')}`, startDate: date, durationDays: 1 });
  });
  const capped = buildReminderPlan(tooMany, { now, today });
  check('超过 29 条只取最近 29 条', capped.length, MAX_REMINDERS);
  check('跨年排序首条', capped[0].date, '2027-01-01');
  check('跨年排序末条是第 29 天', capped[capped.length - 1].date, '2027-01-29');

  // 远期每天打卡：只占 1 条名额，仍保留重复规则
  const farDaily = schedule({
    id: 'daily-far',
    startDate: '2027-01-05',
    durationDays: 10,
    completionMode: 'daily',
    reminder: { enabled: true, timing: 'same-day', time: '09:00', status: 'pending' },
  });
  const dailyPlan = buildReminderPlan([farDaily], { now, today });
  check('远期每天打卡纳入一条', dailyPlan.length, 1);
  check('远期每天打卡保持重复', [dailyPlan[0].daily, dailyPlan[0].until], [
    true,
    { year: 2027, month: 1, day: 14 },
  ]);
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

// ---- 纪念日提醒 ----
{
  const anniversary = (overrides: Partial<Anniversary> = {}): Anniversary => ({
    id: 'a1',
    title: '她的生日',
    date: '2026-12-25',
    mode: 'until',
    yearly: false,
    note: '',
    pinned: false,
    cover: null,
    reminder: { enabled: true, timing: 'same-day', time: '09:00', status: 'pending' },
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    ...overrides,
  });

  const same = anniversaryReminderSlotOf(anniversary(), { now: NOW, today: TODAY });
  check(
    '纪念日当天提醒',
    same ? [same.date, same.hour, same.minute, same.content, same.anniversary, same.title, same.daily] : null,
    ['2026-12-25', 9, 0, '就是今天', true, '她的生日', false],
  );

  const prev = anniversaryReminderSlotOf(
    anniversary({ reminder: { enabled: true, timing: 'prev-day', time: '09:00', status: 'pending' } }),
    { now: NOW, today: TODAY },
  );
  check('提前一天提醒', prev ? [prev.date, prev.content] : null, ['2026-12-24', '明天']);

  const yearly = anniversaryReminderSlotOf(
    anniversary({ date: '1998-12-25', yearly: true }),
    { now: NOW, today: TODAY },
  );
  check('每年重复取下一次', yearly ? yearly.date : null, '2026-12-25');

  const yearlyPast = anniversaryReminderSlotOf(
    anniversary({ date: '1998-01-01', yearly: true }),
    { now: NOW, today: TODAY },
  );
  check('今年已过的周年推到明年', yearlyPast ? yearlyPast.date : null, '2027-01-01');

  check(
    '关闭提醒不发',
    anniversaryReminderSlotsOf(
      anniversary({ reminder: { enabled: false, timing: 'same-day', time: '09:00', status: 'off' } }),
      { now: NOW, today: TODAY },
    ),
    [],
  );
  check(
    '纪念模式不提醒',
    anniversaryReminderSlotsOf(anniversary({ mode: 'since', date: '2025-06-23' }), { now: NOW, today: TODAY }),
    [],
  );
  check(
    '已过的倒数日不提醒',
    anniversaryReminderSlotsOf(anniversary({ date: '2026-12-01' }), { now: NOW, today: TODAY }),
    [],
  );
  const tooLate = anniversaryReminderSlotOf(anniversary({ date: TODAY }), {
    now: new Date(2026, 11, 8, 10, 0).getTime(),
    today: TODAY,
  });
  check('当天时间已过不提醒', tooLate, null);

  const yearlyFiredToday = anniversaryReminderSlotOf(anniversary({ date: TODAY, yearly: true }), {
    now: new Date(2026, 11, 8, 10, 0).getTime(),
    today: TODAY,
  });
  check(
    '每年重复：当天时间已过滚到明年',
    yearlyFiredToday ? yearlyFiredToday.date : null,
    '2027-12-08',
  );
  const yearlyPrevDayFired = anniversaryReminderSlotOf(
    anniversary({
      date: '2026-12-09',
      yearly: true,
      reminder: { enabled: true, timing: 'prev-day', time: '09:00', status: 'pending' },
    }),
    { now: new Date(2026, 11, 8, 10, 0).getTime(), today: TODAY },
  );
  check(
    '每年重复提前一天：提醒日时间已过滚到明年',
    yearlyPrevDayFired ? yearlyPrevDayFired.date : null,
    '2027-12-08',
  );

  const plan = buildReminderPlan([schedule({ startDate: '2026-12-25' })], {
    now: NOW,
    today: TODAY,
    anniversaries: [anniversary()],
  });
  check(
    '同一份计划里同时有日程和纪念日提醒',
    [
      plan.some((item) => item.anniversary && item.scheduleId === 'a1'),
      plan.some((item) => !item.anniversary && item.scheduleId === 's1'),
    ],
    [true, true],
  );

  const limited = buildReminderPlan([], {
    now: NOW,
    today: TODAY,
    limit: 1,
    anniversaries: [
      anniversary({ id: 'a2', date: '2026-12-30' }),
      anniversary({ id: 'a1', date: '2026-12-25' }),
    ],
  });
  check('纪念日也按时间先后占名额', limited.map((item) => item.scheduleId), ['a1']);

  const syncPlan = reminderPlanForSync([], true, TODAY, [anniversary({ date: '2099-12-25' })]);
  check(
    '同步计划带上纪念日',
    syncPlan ? syncPlan.map((item) => [item.anniversary, item.scheduleId]) : null,
    [[true, 'a1']],
  );
  check('总开关关闭不发纪念日提醒', reminderPlanForSync([], false, TODAY, [anniversary()]), []);
}

if (failed > 0) {
  throw new Error(`${failed} 项未通过`);
}
console.log('全部通过');
