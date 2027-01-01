import { addDays, isActiveOn } from './date.ts';
import { dailyDoneDays, isArchivedOn } from './completion.ts';
import type { Schedule } from '../types.ts';

/** 某条日程「今天」是否已勾（打卡模式看 completedDays 里有没有今天，一次性看 completedAt） */
export function isCheckedToday(s: Schedule, today: string): boolean {
  if (s.completionMode === 'daily') return dailyDoneDays(s).includes(today);
  return s.completedAt !== null;
}

/** 详情快捷动作今天能否打卡/完成：每天打卡必须落在起止范围内，一次性日程随时可勾 */
export function canQuickToggle(s: Schedule, today: string): boolean {
  return s.completionMode !== 'daily' || isActiveOn(s.startDate, s.durationDays, today);
}

/** 详情 / 右滑完成按钮的文案 */
export function quickToggleLabel(s: Schedule, today: string, short = false): string {
  const isDaily = s.completionMode === 'daily';
  const checked = isCheckedToday(s, today);
  if (isDaily) {
    if (short) return checked ? '取消打卡' : '打卡';
    return checked ? '取消今日打卡' : '今日打卡';
  }
  return checked ? '取消完成' : '标记完成';
}

/**
 * 是否提供「推到明天」快捷动作：
 * - 已完成的一次性日程不再推；
 * - 已结束的打卡日程、已有打卡历史的打卡日程也不推（直接改开始日会把旧打卡移出统计范围或重开一轮）。
 */
export function canQuickPostpone(s: Schedule, today: string): boolean {
  if (s.completedAt !== null) return false;
  if (s.completionMode === 'daily') {
    if (isArchivedOn(s, today)) return false;
    if (dailyDoneDays(s).length > 0) return false;
  }
  return true;
}

/** 把日程推到明天（开始日改为明天，持续天数不变），返回新对象不改动原对象 */
export function postponeScheduleToDate(s: Schedule, nextStartDate: string, now = Date.now()): Schedule {
  return {
    ...s,
    startDate: nextStartDate,
    updatedAt: now,
  };
}

export function tomorrowStartOf(today: string): string {
  return addDays(today, 1);
}
