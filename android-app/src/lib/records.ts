import { WEEKDAY_CN, formatMD, weekdayIdx } from './date.ts';
import type { RecordEntry, RecordSection } from '../types.ts';

/** 一条记录最多几张照片：再多就拖慢时间线和备份 */
export const MAX_RECORD_PHOTOS = 4;

/** 时间线顺序：日期新的在前；同一天里后记的在前 */
export function sortEntries(entries: RecordEntry[]): RecordEntry[] {
  return [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
}

export interface MonthGroup {
  /** YYYY-MM */
  key: string;
  label: string;
  items: RecordEntry[];
}

/** 按月份分组，组内和组间都是倒序，方便时间线从上往下读 */
export function groupByMonth(entries: RecordEntry[]): MonthGroup[] {
  const groups: MonthGroup[] = [];
  for (const entry of sortEntries(entries)) {
    const key = entry.date.slice(0, 7);
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.items.push(entry);
    } else {
      groups.push({
        key,
        label: `${key.slice(0, 4)} 年 ${Number(key.slice(5, 7))} 月`,
        items: [entry],
      });
    }
  }
  return groups;
}

export function latestEntry(entries: RecordEntry[]): RecordEntry | null {
  return sortEntries(entries)[0] ?? null;
}

/** 去掉多余小数：42 → "42"，42.50 → "42.5" */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '';
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

/** 「42.5 cm」；分区没填单位就只显示数字 */
export function formatValue(entry: RecordEntry, unit: string): string {
  if (entry.value === null) return '';
  const text = formatNumber(entry.value);
  return unit ? `${text} ${unit}` : text;
}

/** 最近一次相对上一次的变化；不足两条或没有数值时返回 null */
export function valueDelta(entries: RecordEntry[]): number | null {
  const withValue = sortEntries(entries).filter((entry) => entry.value !== null);
  if (withValue.length < 2) return null;
  const [latest, previous] = withValue;
  return Math.round((latest.value! - previous.value!) * 100) / 100;
}

/** 带符号的变化，例如 +0.5 / -0.4 / 0 */
export function formatDelta(delta: number, unit: string): string {
  const sign = delta > 0 ? '+' : '';
  const text = `${sign}${formatNumber(delta)}`;
  return unit ? `${text} ${unit}` : text;
}

/** 时间线左侧的日期：日号 + 星期 */
export function dayLabel(date: string): { day: string; weekday: string } {
  return {
    day: String(Number(date.slice(8, 10))),
    weekday: WEEKDAY_CN[weekdayIdx(date)].replace('周', ''),
  };
}

/** 分区卡片上的一句话：最近日期 + 最近数值 */
export function sectionSummary(
  section: RecordSection,
  entries: RecordEntry[],
  today: string,
): string {
  const latest = latestEntry(entries);
  if (!latest) return '还没有记录';
  const dateText = latest.date === today ? '今天' : formatMD(latest.date);
  const valueText = formatValue(latest, section.unit);
  return valueText ? `${dateText} · ${valueText}` : dateText;
}