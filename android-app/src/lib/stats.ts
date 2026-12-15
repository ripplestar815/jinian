import { addDays, startOfWeek, toISO } from './date.ts';
import type { Schedule } from '../types.ts';

export const HEATMAP_WEEKS = 5;

/**
 * 把日程的完成记录摊到每一天：
 * - 整体完成按 completedAt 的本地日期计 1 条；
 * - 每天打卡按 completedDays 里的每个日期计 1 条；
 * - 只保留 [start, end] 内的日期，避免给方格阵塞无关数据。
 */
export function dailyCompletionCounts(
  schedules: Schedule[],
  start: string,
  end: string,
): Map<string, number> {
  const counts = new Map<string, number>();
  const bump = (date: string) => {
    if (date < start || date > end) return;
    counts.set(date, (counts.get(date) ?? 0) + 1);
  };
  for (const schedule of schedules) {
    if (schedule.completedAt !== null) bump(toISO(new Date(schedule.completedAt)));
    for (const day of schedule.completedDays) bump(day);
  }
  return counts;
}

export interface HeatmapCell {
  date: string;
  count: number;
  /** 本周还没到的日期，显示成空格子 */
  future: boolean;
}

export interface HeatmapGrid {
  start: string;
  end: string;
  weeks: number;
  /** columns[week][weekday]，weekday 0 = 周一 */
  columns: HeatmapCell[][];
}

/**
 * 最近 5 周（周一到周日）的方格阵，截止到本周日。
 * 用周对齐是为了让每一列对应同一个星期几，未来几天留空。
 */
export function heatmapGridOf(
  today: string,
  counts: Map<string, number>,
  weeks: number = HEATMAP_WEEKS,
): HeatmapGrid {
  const monday = startOfWeek(today);
  const start = addDays(monday, -(weeks - 1) * 7);
  const end = addDays(start, weeks * 7 - 1);
  const columns: HeatmapCell[][] = [];
  for (let week = 0; week < weeks; week += 1) {
    const column: HeatmapCell[] = [];
    for (let day = 0; day < 7; day += 1) {
      const date = addDays(start, week * 7 + day);
      column.push({
        date,
        count: counts.get(date) ?? 0,
        future: date > today,
      });
    }
    columns.push(column);
  }
  return { start, end, weeks, columns };
}

/** 展示顺序：按行从本周一→周日、再逐周向下，日期严格递增 */
export function heatmapCellsInOrder(grid: HeatmapGrid): HeatmapCell[] {
  const cells: HeatmapCell[] = [];
  for (const week of grid.columns) {
    for (const cell of week) cells.push(cell);
  }
  return cells;
}

/** 按日期取当前格子；日期不在窗口内时返回 null */
export function heatmapCellOn(grid: HeatmapGrid, date: string): HeatmapCell | null {
  for (const week of grid.columns) {
    for (const cell of week) {
      if (cell.date === date) return cell;
    }
  }
  return null;
}

/** 0–4 档；一天完成 5 条就是最深一档 */
export function levelOf(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count <= 4) return 3;
  return 4;
}

/** 连续完成天数；今天还没完成时从昨天往前数，不算断档 */
export function streakOf(counts: Map<string, number>, today: string): number {
  let cursor = (counts.get(today) ?? 0) > 0 ? today : addDays(today, -1);
  let streak = 0;
  while ((counts.get(cursor) ?? 0) > 0) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function totalOf(counts: Map<string, number>): number {
  let total = 0;
  for (const count of counts.values()) total += count;
  return total;
}
