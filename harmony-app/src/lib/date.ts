/**
 * 自然日工具。所有日期以 YYYY-MM-DD 字符串保存，按设备本地日历构造 Date，
 * 绝不把日期字符串当成 UTC 午夜处理。
 */

export const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function fromISO(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function todayISO(): string {
  return toISO(new Date());
}

export function addDays(iso: string, n: number): string {
  const d = fromISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

export function endDateOf(startDate: string, durationDays: number): string {
  return addDays(startDate, Math.max(1, Math.trunc(durationDays)) - 1);
}

/** b - a 的天数，用四舍五入吃掉夏令时的 ±1 小时 */
export function diffDays(a: string, b: string): number {
  return Math.round((fromISO(b).getTime() - fromISO(a).getTime()) / 86_400_000);
}

export function weekdayIdx(iso: string): number {
  return fromISO(iso).getDay();
}

/** 以周一为一周起点 */
export function startOfWeek(iso: string): string {
  const d = fromISO(iso);
  const offset = (d.getDay() + 6) % 7;
  return addDays(iso, -offset);
}

export function isActiveOn(startDate: string, durationDays: number, iso: string): boolean {
  return startDate <= iso && iso <= endDateOf(startDate, durationDays);
}

export function isValidISODate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [, m, d] = iso.split('-').map(Number);
  const dt = fromISO(iso);
  return !Number.isNaN(dt.getTime()) && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function formatMD(iso: string): string {
  const d = fromISO(iso);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function formatYMD(iso: string): string {
  const d = fromISO(iso);
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function formatFull(iso: string): string {
  return `${formatYMD(iso)} ${WEEKDAY_CN[weekdayIdx(iso)]}`;
}

/** 今天 / 明天 / 昨天，其余给月日 */
export function relativeLabel(iso: string, today: string): string {
  if (iso === today) return '今天';
  if (iso === addDays(today, 1)) return '明天';
  if (iso === addDays(today, -1)) return '昨天';
  return formatMD(iso);
}

function clockOf(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * 详情页落款：创建于 12 月 9 日 18:39 · 最后修改 20:09。
 * 同一天修改就只给时刻，省一行宽度；没改过就不写「最后修改」。
 */
export function formatFoot(createdAt: number, updatedAt: number): string {
  const created = new Date(createdAt);
  const updated = new Date(updatedAt);
  const head = `创建于 ${formatMD(toISO(created))} ${clockOf(created)}`;
  if (updatedAt === createdAt) return head;
  const sameDay = toISO(created) === toISO(updated);
  return `${head} · 最后修改 ${
    sameDay ? clockOf(updated) : `${formatMD(toISO(updated))} ${clockOf(updated)}`
  }`;
}

/** 「12 月 6 日–26 日 · 21 天」 */
export function formatRange(startDate: string, durationDays: number): string {
  const dur = Math.max(1, Math.trunc(durationDays));
  if (dur === 1) return `${formatMD(startDate)} · 1 天`;
  const end = endDateOf(startDate, dur);
  const s = fromISO(startDate);
  const e = fromISO(end);
  let span: string;
  if (s.getFullYear() !== e.getFullYear()) {
    span = `${formatYMD(startDate)}–${formatYMD(end)}`;
  } else if (s.getMonth() === e.getMonth()) {
    span = `${formatMD(startDate)}–${e.getDate()} 日`;
  } else {
    span = `${formatMD(startDate)}–${formatMD(end)}`;
  }
  return `${span} · ${dur} 天`;
}
