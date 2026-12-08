import { addDays, endDateOf, formatMD, formatRange, toISO } from './date.ts';
import type { ReminderTiming, Schedule } from '../types.ts';

/**
 * 到点提醒的计算层（纯函数，不碰 DOM / IndexedDB）：
 * 把「日程 + 提醒配置」换算成「要给系统登记的提醒时刻」，
 * 再交给原生侧用 reminderAgentManager 登记成后台代理提醒。
 *
 * 约定：
 * - 整体完成（once）：只在开始日（或提前一天）提醒一次；
 * - 每天打卡（daily）：用一条「每天重复」的提醒，从最近一个还没打卡、且时间还没过的日子开始，
 *   到结束日（或结束日提前一天）为止 —— 系统侧只占 1 个提醒名额；
 * - 已过期 / 已完成 / 已删除 / 已打卡的日子都不排提醒。
 */

/** 系统侧每个应用最多 30 条代理提醒；留 1 条给设置页的测试提醒 */
export const MAX_REMINDERS = 29;

/** 给原生侧的提醒条目（对应 reminderAgentManager.ReminderRequestCalendar） */
export interface ReminderPlanItem {
  /** 日程 id，仅用于排查 */
  id: string;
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
  scheduleId: string;
  /** YYYY-MM-DD（已含提前量） */
  date: string;
  /** 首次触发时间戳 */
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

/** 提前一天就把日期整体挪一天 */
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

function contentOf(schedule: Schedule): string {
  const details = (schedule.details ?? '').trim();
  if (schedule.completionMode === 'daily') {
    return details ? `每天打卡 · ${details.slice(0, 40)}` : '每天打卡';
  }
  const range = formatRange(schedule.startDate, schedule.durationDays);
  if (!details) return range;
  // 单日且有详情时省略「· 1 天」，避免提醒正文重复
  const head = schedule.durationDays === 1 ? formatMD(schedule.startDate) : range;
  return `${head} · ${details.slice(0, 40)}`;
}

/** 单条日程 → 一条提醒；不需要提醒时返回 null */
export function reminderSlotOf(
  schedule: Schedule,
  options: { now?: number; today?: string } = {},
): ReminderSlot | null {
  const reminder = schedule.reminder;
  if (!reminder?.enabled) return null;
  if (schedule.deletedAt !== null) return null;
  if (schedule.completedAt !== null) return null;
  if (!schedule.startDate) return null;

  const now = options.now ?? Date.now();
  const today = options.today ?? toISO(new Date(now));
  const { hour, minute } = parseReminderTime(reminder.time);
  const firstDay = shiftDay(schedule.startDate, reminder.timing);
  const lastDay = shiftDay(endDateOf(schedule.startDate, schedule.durationDays), reminder.timing);

  const build = (day: string, daily: boolean, until: string | null): ReminderSlot => {
    const at = atOf(day, hour, minute);
    return {
      id: `${schedule.id}@${day}`,
      scheduleId: schedule.id,
      title: schedule.title,
      content: contentOf(schedule),
      date: day,
      ...partsOf(day),
      hour,
      minute,
      daily,
      until: until === null ? null : partsOf(until),
      at,
    };
  };

  if (schedule.completionMode !== 'daily') {
    const at = atOf(firstDay, hour, minute);
    if (at <= now) return null;
    return build(firstDay, false, null);
  }

  // 每天打卡：从「今天 / 开始日」里较晚的那天起，跳过已打卡和已经过了时间的日子
  let cursor = firstDay > today ? firstDay : today;
  while (cursor <= lastDay) {
    const checked = schedule.completedDays.includes(cursor);
    if (!checked && atOf(cursor, hour, minute) > now) break;
    cursor = addDays(cursor, 1);
  }
  if (cursor > lastDay) return null;
  return build(cursor, true, lastDay);
}

/** 全部日程 → 提醒计划：按触发时间排序，最多 MAX_REMINDERS 条 */
export function buildReminderPlan(
  schedules: Schedule[],
  options: { now?: number; today?: string; limit?: number } = {},
): ReminderSlot[] {
  const slots: ReminderSlot[] = [];
  for (const schedule of schedules) {
    const slot = reminderSlotOf(schedule, options);
    if (slot) slots.push(slot);
  }
  slots.sort((a, b) => a.at - b.at || a.scheduleId.localeCompare(b.scheduleId));
  const limit = Math.max(1, Math.trunc(options.limit ?? MAX_REMINDERS));
  return slots.slice(0, limit);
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
