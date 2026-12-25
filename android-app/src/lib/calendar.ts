import { dailyDoneDays } from './completion.ts';
import { endDateOf, isActiveOn } from './date.ts';
import { isOverdueOn } from './completion.ts';
import type { Schedule } from '../types.ts';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function monthKeyOf(date: string): string {
  return date.slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [year, mon] = month.split('-').map(Number);
  const shifted = new Date(year, mon - 1 + delta, 1);
  return `${shifted.getFullYear()}-${pad(shifted.getMonth() + 1)}`;
}

export interface CalendarDay {
  date: string;
  day: number;
  count: number;
}

export type CalendarWeek = Array<CalendarDay | null>;

/** 某天的任务：未删除且有效期覆盖那天，按紧急度 → 结束日 → 新建时间排序 */
export function tasksOnDate(schedules: readonly Schedule[], date: string): Schedule[] {
  return schedules
    .filter((s) => s.deletedAt === null && isActiveOn(s.startDate, s.durationDays, date))
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        endDateOf(a.startDate, a.durationDays).localeCompare(endDateOf(b.startDate, b.durationDays)) ||
        b.createdAt - a.createdAt ||
        a.id.localeCompare(b.id),
    );
}

/** 某个月的月历：周一为一周起点，首尾补空格，每行 7 天 */
export function monthCalendarOf(month: string, schedules: readonly Schedule[]): CalendarWeek[] {
  const [year, mon] = month.split('-').map(Number);
  const first = new Date(year, mon - 1, 1);
  const lead = (first.getDay() + 6) % 7;
  const totalDays = new Date(year, mon, 0).getDate();
  const active = schedules.filter((s) => s.deletedAt === null);
  const cells: Array<CalendarDay | null> = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= totalDays; day += 1) {
    const date = `${year}-${pad(mon)}-${pad(day)}`;
    let count = 0;
    for (const schedule of active) {
      if (isActiveOn(schedule.startDate, schedule.durationDays, date)) count += 1;
    }
    cells.push({ date, day, count });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: CalendarWeek[] = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }
  return weeks;
}

export function calendarDayLevel(count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  return Math.min(10, Math.floor(count));
}

export interface ScheduleDayState {
  done: boolean;
  label: string;
}

/** 某条任务在指定日期的状态文案 */
export function scheduleStateOn(schedule: Schedule, date: string, today: string): ScheduleDayState {
  if (schedule.completionMode === 'daily') {
    if (dailyDoneDays(schedule).includes(date)) return { done: true, label: '已打卡' };
    return { done: false, label: date < today ? '未打卡' : '待打卡' };
  }
  if (schedule.completedAt !== null) return { done: true, label: '已完成' };
  if (isOverdueOn(schedule, today)) return { done: false, label: '已过期' };
  return { done: false, label: '待办' };
}
