import { addDays, diffDays, endDateOf, toISO } from './date.ts';
import { halfDateOf, urgencyOf } from './urgency.ts';
import type { ReminderTiming, Schedule } from '../types.ts';

/**
 * 到点提醒的计算层（纯函数，不碰 DOM / IndexedDB）：
 * 把「日程 + 提醒配置」换算成「要给系统登记的提醒时刻」，
 * 再交给原生侧用 AlarmManager 精确闹钟 + 通知发出。
 *
 * 约定（1.6.0 起按完成方式分开，与鸿蒙端口径一致）：
 * - 每天打卡：一条「每天重复」的提醒，从最近一个还没打卡、时间还没过的日子到结束日；
 * - 整体完成：平时不提醒，只在「任务过半」发一条一次性提醒，
 *   最后 3 天（含到期当天）每天一条一次性倒计时提醒，文案带当前自动提升的紧急度；
 * - 名额（与鸿蒙端同口径：每端最多 29 条，留 1 条给设置页的测试提醒）优先给最近
 *   REMINDER_WINDOW_DAYS 天内要响的提醒；仍有空位时，先给尚未覆盖的远期日程各补最近一条，
 *   剩余名额再按时间补充后续提醒。
 */

export const MAX_REMINDERS = 29;
/** 只登记这么多天以内要响的提醒；更远的等临近了再补登记 */
export const REMINDER_WINDOW_DAYS = 14;
/** 整体完成的倒计时天数：还剩 3 / 2 / 1 天 + 到期当天 */
export const COUNTDOWN_DAYS = 3;

/** 给原生侧的提醒条目（安卓 ReminderScheduler / 鸿蒙 ReminderBridge 各自解析） */
export interface ReminderPlanItem {
  /** 唯一标识：日程 id + 触发日 */
  id: string;
  /** 所属日程 id；通知点进来时用它定位日程 */
  scheduleId: string;
  title: string;
  content: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** true：每天重复（每天打卡的日程） */
  daily: boolean;
  /** 重复到哪天为止（含）；daily 才有 */
  until: { year: number; month: number; day: number } | null;
}

/** 计算出来的提醒（带首次触发时间戳，供排序与界面展示） */
export interface ReminderSlot extends ReminderPlanItem {
  /** YYYY-MM-DD */
  date: string;
  /** 触发时间戳 */
  at: number;
}

/** "09:00" → { hour: 9, minute: 0 }；格式不对时退回 09:00 */
export function parseReminderTime(text: string): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec((text ?? '').trim());
  if (!match) return { hour: 9, minute: 0 };
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return { hour: 9, minute: 0 };
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return { hour: 9, minute: 0 };
  return { hour, minute };
}

/** 提前一天就把日期整体挪一天（只给每天打卡的历史数据用） */
function shiftDay(iso: string, timing: ReminderTiming): string {
  return timing === 'prev-day' ? addDays(iso, -1) : iso;
}

function atOf(iso: string, hour: number, minute: number): number {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

function partsOf(iso: string): { year: number; month: number; day: number } {
  const [year, month, day] = iso.split('-').map(Number);
  return { year, month, day };
}

function dailyContentOf(schedule: Schedule): string {
  const details = (schedule.details ?? '').trim();
  return details ? `每天打卡 · ${details.slice(0, 40)}` : '每天打卡';
}

/** 倒计时文案：还剩 N 天 / 今天到期，后面跟上当天生效的自动提升 */
function countdownContentOf(schedule: Schedule, day: string, end: string): string {
  const left = diffDays(day, end);
  const head = left <= 0 ? '今天到期' : `还剩 ${left} 天`;
  const { boost } = urgencyOf(schedule, day);
  return boost > 0 ? `${head} · 紧急度 +${boost}` : head;
}

/** 单条日程 → 它全部的提醒条目（按时间升序）；不需要提醒时返回空数组 */
export function reminderSlotsOf(
  schedule: Schedule,
  options: { now?: number; today?: string } = {},
): ReminderSlot[] {
  const reminder = schedule.reminder;
  if (!reminder?.enabled) return [];
  if (schedule.deletedAt !== null) return [];
  if (schedule.completedAt !== null) return [];
  if (!schedule.startDate) return [];

  const now = options.now ?? Date.now();
  const today = options.today ?? toISO(new Date(now));
  const { hour, minute } = parseReminderTime(reminder.time);
  const end = endDateOf(schedule.startDate, schedule.durationDays);

  const build = (day: string, content: string, daily: boolean, until: string | null): ReminderSlot => ({
    id: `${schedule.id}@${day}`,
    scheduleId: schedule.id,
    title: schedule.title,
    content,
    date: day,
    ...partsOf(day),
    hour,
    minute,
    daily,
    until: until === null ? null : partsOf(until),
    at: atOf(day, hour, minute),
  });

  if (schedule.completionMode === 'daily') {
    // 每天打卡：从「今天 / 开始日」里较晚的那天起，跳过已打卡和已经过了时间的日子
    const firstDay = shiftDay(schedule.startDate, reminder.timing);
    const lastDay = shiftDay(end, reminder.timing);
    let cursor = firstDay > today ? firstDay : today;
    while (cursor <= lastDay) {
      const checked = schedule.completedDays.includes(cursor);
      if (!checked && atOf(cursor, hour, minute) > now) break;
      cursor = addDays(cursor, 1);
    }
    if (cursor > lastDay) return [];
    return [build(cursor, dailyContentOf(schedule), true, lastDay)];
  }

  // 整体完成：倒计时每天一条一次性提醒（不会早于开始日）
  const slots: ReminderSlot[] = [];
  for (let left = COUNTDOWN_DAYS; left >= 0; left--) {
    const day = addDays(end, -left);
    if (day < schedule.startDate) continue;
    if (atOf(day, hour, minute) <= now) continue;
    slots.push(build(day, countdownContentOf(schedule, day, end), false, null));
  }

  // 过半提醒：只在这一天落在倒计时之外时才单独发（短任务的过半日已经在倒计时里）
  const half = halfDateOf(schedule);
  if (half < addDays(end, -COUNTDOWN_DAYS) && atOf(half, hour, minute) > now) {
    slots.push(build(half, '过半了 · 紧急度自动 +1', false, null));
  }

  return slots.sort((a, b) => a.at - b.at);
}

/** 单条日程 → 最近的一条提醒；没有则为 null */
export function reminderSlotOf(
  schedule: Schedule,
  options: { now?: number; today?: string } = {},
): ReminderSlot | null {
  return reminderSlotsOf(schedule, options)[0] ?? null;
}

/** null 暂停同步并保留系统提醒，空数组明确要求系统清空提醒。 */
export function reminderPlanForSync(
  schedules: Schedule[] | null,
  enabled: boolean,
  today: string,
): ReminderSlot[] | null {
  if (!enabled) return [];
  if (schedules === null) return null;
  return buildReminderPlan(schedules, { today });
}

/**
 * 全部日程 → 提醒计划（最多 limit 条，按触发时间排序）：
 * 1. 先保留窗口内（最近 windowDays 天）的提醒，按时间排序占名额；
 * 2. 还有空位时，给尚无任何已选提醒的日程各补它最近的一条远期提醒；
 * 3. 仍有空位再按时间补齐其余后续提醒。
 */
export function buildReminderPlan(
  schedules: Schedule[],
  options: { now?: number; today?: string; limit?: number; windowDays?: number } = {},
): ReminderSlot[] {
  const now = options.now ?? Date.now();
  const today = options.today ?? toISO(new Date(now));
  const horizon = addDays(today, Math.max(0, Math.trunc(options.windowDays ?? REMINDER_WINDOW_DAYS)));
  const limit = Math.max(1, Math.trunc(options.limit ?? MAX_REMINDERS));

  const allSlots: ReminderSlot[] = [];
  const slotsBySchedule = new Map<string, ReminderSlot[]>();
  for (const schedule of schedules) {
    const slots = reminderSlotsOf(schedule, { now, today });
    if (slots.length === 0) continue;
    slotsBySchedule.set(schedule.id, slots);
    allSlots.push(...slots);
  }

  const compare = (a: ReminderSlot, b: ReminderSlot) => a.at - b.at || a.id.localeCompare(b.id);
  const selected: ReminderSlot[] = [];
  const selectedIds = new Set<string>();
  const coveredSchedules = new Set<string>();

  const take = (slot: ReminderSlot) => {
    if (selected.length >= limit || selectedIds.has(slot.id)) return;
    selected.push(slot);
    selectedIds.add(slot.id);
    coveredSchedules.add(slot.scheduleId);
  };

  const near = allSlots.filter((slot) => slot.date <= horizon).sort(compare);
  for (const slot of near) {
    if (selected.length >= limit) break;
    take(slot);
  }

  if (selected.length < limit) {
    const firstFar: ReminderSlot[] = [];
    for (const [scheduleId, slots] of slotsBySchedule) {
      if (coveredSchedules.has(scheduleId)) continue;
      const next = slots.find((slot) => !selectedIds.has(slot.id));
      if (next) firstFar.push(next);
    }
    firstFar.sort(compare);
    for (const slot of firstFar) {
      if (selected.length >= limit) break;
      take(slot);
    }
  }

  if (selected.length < limit) {
    const rest = allSlots.filter((slot) => !selectedIds.has(slot.id)).sort(compare);
    for (const slot of rest) {
      if (selected.length >= limit) break;
      take(slot);
    }
  }

  return selected.sort(compare);
}

/**
 * 提取发往原生侧的有效载荷签名（已排序且截断至 MAX_REMINDERS），
 * 并带上 today 标识：跨天时即便条目属性未变也放行重排，同一天内只有提醒条目实质变动才触发原生重排。
 */
export function reminderPlanSignature(plan: readonly ReminderPlanItem[], today: string): string {
  const items = plan.map((item) => ({
    id: item.id,
    title: item.title,
    content: item.content,
    year: item.year,
    month: item.month,
    day: item.day,
    hour: item.hour,
    minute: item.minute,
    daily: item.daily,
    until: item.until,
  }));
  return `${today}|${JSON.stringify(items)}`;
}

/** 界面文案：今天 09:00 / 12 月 9 日 09:00（每天） */
export function describeReminder(slot: ReminderSlot, today: string): string {
  const hhmm = `${String(slot.hour).padStart(2, '0')}:${String(slot.minute).padStart(2, '0')}`;
  const day =
    slot.date === today
      ? '今天'
      : slot.date === addDays(today, 1)
        ? '明天'
        : slot.date === addDays(today, -1)
          ? '昨天'
          : `${Number(slot.date.slice(5, 7))} 月 ${Number(slot.date.slice(8, 10))} 日`;
  return `${day} ${hhmm}${slot.daily ? ' · 每天' : ''}`;
}
