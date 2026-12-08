import { diffDays, endDateOf, isActiveOn, toISO } from './date.ts';
import type { Schedule } from '../types.ts';

/** 每天打卡模式的已打卡天数（只算落在有效期内、格式合法的日期） */
export function dailyDoneDays(s: Schedule): string[] {
  if (s.completionMode !== 'daily') return [];
  const end = endDateOf(s.startDate, s.durationDays);
  return s.completedDays.filter(
    (day, index) =>
      /^\d{4}-\d{2}-\d{2}$/.test(day) &&
      day >= s.startDate &&
      day <= end &&
      s.completedDays.indexOf(day) === index,
  );
}

export function dailyDoneCount(s: Schedule): number {
  return dailyDoneDays(s).length;
}

export function plannedDays(s: Schedule): number {
  return Math.max(1, Math.trunc(s.durationDays));
}

/** 某天是这条持续日程的第几天（1 起） */
export function dayIndexOn(s: Schedule, iso: string): number {
  return diffDays(s.startDate, iso) + 1;
}

/** 整条日程是否已经归档：整体完成看 completedAt，每天打卡看结束日是否已过 */
export function isArchivedOn(s: Schedule, today: string): boolean {
  if (s.completionMode === 'daily') return endDateOf(s.startDate, s.durationDays) < today;
  return s.completedAt !== null;
}

/** 只有整体完成模式会有「已过期」；每天打卡到期后归档，不算过期 */
export function isOverdueOn(s: Schedule, today: string): boolean {
  return (
    s.completionMode !== 'daily' &&
    s.completedAt === null &&
    endDateOf(s.startDate, s.durationDays) < today
  );
}

/** 今天是否还要在「今天」页出现并等待勾选 */
export function isPendingOn(s: Schedule, today: string): boolean {
  if (!isActiveOn(s.startDate, s.durationDays, today)) return false;
  if (s.completionMode === 'daily') return !dailyDoneDays(s).includes(today);
  return s.completedAt === null;
}

export interface CompletionEvent {
  schedule: Schedule;
  /** 完成 / 打卡的自然日 */
  date: string;
  /** 每天打卡模式是第几天 */
  day?: number;
}

/** 一次完成事件：整体完成记一次，每天打卡按天各记一次 */
export function completionEvents(schedules: readonly Schedule[]): CompletionEvent[] {
  const events: CompletionEvent[] = [];
  for (const s of schedules) {
    if (s.completionMode === 'daily') {
      for (const date of dailyDoneDays(s)) {
        events.push({ schedule: s, date, day: dayIndexOn(s, date) });
      }
    } else if (s.completedAt !== null) {
      events.push({ schedule: s, date: toISO(new Date(s.completedAt)) });
    }
  }
  return events;
}