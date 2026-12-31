import { addDays, diffDays, endDateOf, toISO } from './date.ts';
import { halfDateOf, urgencyOf } from './urgency.ts';
import { nextOccurrence } from './anniversary.ts';
import {
  BACKUP_REMIND_AFTER_DAYS,
  backupReminderStatusOf,
} from './backup-reminder.ts';
import type { Anniversary, ReminderTiming, Schedule } from '../types.ts';

/**
 * 到点提醒的计算层（纯函数，不碰 DOM / IndexedDB）：
 * 把「日程 + 提醒配置」换算成「要给系统登记的提醒时刻」，
 * 再交给原生侧用 AlarmManager 精确闹钟 + 通知发出。
 *
 * 约定（1.6.0 起按完成方式分开，与鸿蒙端口径一致）：
 * - 每天打卡：一条「每天重复」的提醒，从最近一个还没打卡、时间还没过的日子到结束日；
 * - 整体完成：平时不提醒，只在「任务过半」发一条一次性提醒，
 *   最后 3 天（含到期当天）每天一条一次性倒计时提醒，文案带当前自动提升的紧急度；
 * - 名额（与鸿蒙端同口径：每端最多 29 条，留 1 条给设置页的测试提醒；若当次
 *   计划带备份提醒，备份提醒也占其中 1 条，日程/纪念日最多 28 条）优先给最近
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
  /** 唯一标识：所属记录 id + 触发日 */
  id: string;
  /** 所属日程 / 纪念日 id；通知点进来时用它定位并高亮 */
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
  /** true：纪念日提醒（点击通知打开纪念日详情，而不是日程） */
  anniversary: boolean;
  /** true：备份提醒（点击通知打开设置页的备份区域） */
  backup?: boolean;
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
    anniversary: false,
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

/**
 * 纪念日提醒：只对倒数模式生效（和「每年重复」一致）。
 * 每年重复的纪念日自动算下一次；普通倒数日只在还没到点的那一天提醒一次。
 */
export function anniversaryReminderSlotsOf(
  item: Anniversary,
  options: { now?: number; today?: string } = {},
): ReminderSlot[] {
  const reminder = item.reminder;
  if (!reminder?.enabled) return [];
  if (item.deletedAt !== null) return [];
  if (item.mode !== 'until') return [];
  if (!item.date) return [];

  const now = options.now ?? Date.now();
  const today = options.today ?? toISO(new Date(now));
  const { hour, minute } = parseReminderTime(reminder.time);
  let target = item.yearly ? nextOccurrence(item.date, today) : item.date;
  let day = shiftDay(target, reminder.timing);
  if (atOf(day, hour, minute) <= now) {
    // 每年重复：今年这一次已经过了，直接滚到下一次（明年）的日期，别让提醒空掉
    if (!item.yearly) return [];
    target = nextOccurrence(item.date, addDays(target, 1));
    day = shiftDay(target, reminder.timing);
    if (atOf(day, hour, minute) <= now) return [];
  }

  // 文案按「提醒响的那天」来写：当天提醒就是今天，提前一天就是明天
  const content = reminder.timing === 'prev-day' ? '明天' : '就是今天';
  const slot: ReminderSlot = {
    id: `anniversary:${item.id}@${day}`,
    scheduleId: item.id,
    title: item.title.trim() || '纪念日',
    content,
    date: day,
    ...partsOf(day),
    hour,
    minute,
    daily: false,
    until: null,
    anniversary: true,
    at: atOf(day, hour, minute),
  };
  return [slot];
}

/** 单条纪念日 → 最近的一条提醒；没有则为 null */
export function anniversaryReminderSlotOf(
  item: Anniversary,
  options: { now?: number; today?: string } = {},
): ReminderSlot | null {
  return anniversaryReminderSlotsOf(item, options)[0] ?? null;
}

/**
 * 备份提醒：满 30 天的当天在默认提醒时间发一条；
 * 已超过当天提醒时间的逾期提醒不再补发系统通知，只在设置页轻轻提示。
 */
export function buildBackupReminderSlot(options: {
  lastExportAt: number | null;
  trackingSince: number;
  time: string;
  hasData: boolean;
  now?: number;
  today?: string;
}): ReminderSlot | null {
  if (!options.hasData) return null;
  const now = options.now ?? Date.now();
  const today = options.today ?? toISO(new Date(now));
  const status = backupReminderStatusOf(options.lastExportAt, options.trackingSince, today);
  const { hour, minute } = parseReminderTime(options.time);
  const at = atOf(status.dueDate, hour, minute);
  if (at <= now) return null;
  const never = status.neverExported;
  return {
    id: `backup@${status.dueDate}`,
    scheduleId: '__backup__',
    title: '记念 · 备份提醒',
    content: never
      ? '还没有导出过备份，花一分钟保存一份吧'
      : `距上次备份已超过 ${BACKUP_REMIND_AFTER_DAYS} 天，花一分钟导出一份吧`,
    date: status.dueDate,
    ...partsOf(status.dueDate),
    hour,
    minute,
    daily: false,
    until: null,
    anniversary: false,
    backup: true,
    at,
  };
}

/** null 暂停同步并保留系统提醒，空数组明确要求系统清空提醒。 */
export function reminderPlanForSync(
  schedules: Schedule[] | null,
  enabled: boolean,
  today: string,
  anniversaries: readonly Anniversary[] = [],
  backup: ReminderSlot | null = null,
): ReminderSlot[] | null {
  if (!enabled) return [];
  if (schedules === null) return null;
  return buildReminderPlan(schedules, { today, anniversaries, backup });
}

/**
 * 全部日程 → 提醒计划（最多 limit 条，按触发时间排序）：
 * 1. 先保留窗口内（最近 windowDays 天）的提醒，按时间排序占名额；
 * 2. 还有空位时，给尚无任何已选提醒的日程各补它最近的一条远期提醒；
 * 3. 仍有空位再按时间补齐其余后续提醒。
 */
export function buildReminderPlan(
  schedules: Schedule[],
  options: {
    now?: number;
    today?: string;
    limit?: number;
    windowDays?: number;
    anniversaries?: readonly Anniversary[];
    backup?: ReminderSlot | null;
  } = {},
): ReminderSlot[] {
  const now = options.now ?? Date.now();
  const today = options.today ?? toISO(new Date(now));
  const horizon = addDays(today, Math.max(0, Math.trunc(options.windowDays ?? REMINDER_WINDOW_DAYS)));
  const backup = options.backup ?? null;
  const limit = Math.max(0, Math.trunc(options.limit ?? MAX_REMINDERS) - (backup ? 1 : 0));

  const allSlots: ReminderSlot[] = [];
  /** 每个提醒对象的槽都归到同一个 key 下：日程和纪念日 id 各自命名空间，互不冲突 */
  const slotsByTarget = new Map<string, ReminderSlot[]>();
  for (const schedule of schedules) {
    const slots = reminderSlotsOf(schedule, { now, today });
    if (slots.length === 0) continue;
    slotsByTarget.set(`s:${schedule.id}`, slots);
    allSlots.push(...slots);
  }
  for (const anniversary of options.anniversaries ?? []) {
    const slots = anniversaryReminderSlotsOf(anniversary, { now, today });
    if (slots.length === 0) continue;
    slotsByTarget.set(`a:${anniversary.id}`, slots);
    allSlots.push(...slots);
  }

  const targetKeyOf = (slot: ReminderSlot) =>
    `${slot.anniversary ? 'a' : 's'}:${slot.scheduleId}`;
  const compare = (a: ReminderSlot, b: ReminderSlot) => a.at - b.at || a.id.localeCompare(b.id);
  const selected: ReminderSlot[] = [];
  const selectedIds = new Set<string>();
  const coveredTargets = new Set<string>();

  const take = (slot: ReminderSlot) => {
    if (selected.length >= limit || selectedIds.has(slot.id)) return;
    selected.push(slot);
    selectedIds.add(slot.id);
    coveredTargets.add(targetKeyOf(slot));
  };

  const near = allSlots.filter((slot) => slot.date <= horizon).sort(compare);
  for (const slot of near) {
    if (selected.length >= limit) break;
    take(slot);
  }

  if (selected.length < limit) {
    const firstFar: ReminderSlot[] = [];
    for (const [targetKey, slots] of slotsByTarget) {
      if (coveredTargets.has(targetKey)) continue;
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

  if (backup) selected.push(backup);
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
    anniversary: item.anniversary,
    backup: item.backup === true,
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
