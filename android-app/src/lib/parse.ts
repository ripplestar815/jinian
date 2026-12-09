import { addDays, diffDays, fromISO, startOfWeek, toISO } from './date.ts';

export type ParseErrorCode = 'invalid-date' | 'conflict' | 'invalid-duration';

export interface ParseErrorInfo {
  code: ParseErrorCode;
  message: string;
  /** 出错片段原文，用于原位提示 */
  fragment?: string;
}

export type ParseError = ParseErrorInfo | null;

export interface ParseResult {
  /** 移除日期/时长片段后的标题 */
  title: string;
  startDate: string | null;
  durationDays: number | null;
  error: ParseError;
  /** 输入里出现过日期或时长片段（哪怕解析失败） */
  hasTimeFragment: boolean;
  /** 月日表达式省略了年份，按当年解释 */
  yearInferred: boolean;
  /** 从一句话里识别出的时刻（24 小时制 HH:MM）；没识别到为 null */
  reminderTime: string | null;
}

const NUM = String.raw`(?:\d{1,4}|[零〇一二两三四五六七八九十]{1,3})`;
const CN_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4,
  五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

/** 阿拉伯数字与中文数字统一转成整数 */
export function toNumber(token: string): number | null {
  const t = token.trim();
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  if (!/^[零〇一二两三四五六七八九十]+$/.test(t)) return null;
  if (t === '十') return 10;
  const ten = t.indexOf('十');
  if (ten === -1) return t.length === 1 ? CN_DIGITS[t] : null;
  const tens = ten === 0 ? 1 : CN_DIGITS[t.slice(0, ten)];
  const ones = ten === t.length - 1 ? 0 : CN_DIGITS[t.slice(ten + 1)];
  if (tens === undefined || ones === undefined) return null;
  return tens * 10 + ones;
}

/** 全角数字转半角，长度一一对应，保证下标可映射回原文 */
function normalizeDigits(input: string): string {
  return input.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

function makeDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(year, month - 1, day);
  if (d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return toISO(d);
}

function removeSpans(text: string, spans: Array<[number, number]>): string {
  if (!spans.length) return text;
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  let out = '';
  let cursor = 0;
  for (const [s, e] of sorted) {
    out += text.slice(cursor, s) + ' ';
    cursor = Math.max(cursor, e);
  }
  out += text.slice(cursor);
  return out;
}

function cleanTitle(input: string): string {
  let t = input.replace(/\s+/g, ' ').trim();
  t = t.replace(/^[\s，,、。.·:：;；\-—~～]+/, '');
  t = t.replace(/[\s，,、。.·:：;；\-—~～]+$/, '');
  t = t.replace(/\s{2,}/g, ' ');
  return t.trim();
}

const PERIOD = '凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里|早|晚';
const CN_CLOCK = '[零〇一二两三四五六七八九十]{1,3}';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * 从一句话里提取时刻，返回补零后的 24 小时制 'HH:MM'；识别不到返回 null。
 * 只取第一个匹配。`下午三点` / `晚 9 点` / `9:30` / `晚上九点十五` 都支持。
 */
export function extractTimeOfDay(text: string): string | null {
  const t = normalizeDigits(text).replace(/：/g, ':');

  // 1) 标准 HH:MM / H:MM（前后不能紧挨数字）
  const colon = /(^|[^\d])(\d{1,2}):(\d{2})(?!\d)/.exec(t);
  if (colon) {
    const hour = Number(colon[2]);
    const minute = Number(colon[3]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return `${pad2(hour)}:${pad2(minute)}`;
    }
  }

  // 2) 中文时段 + 点钟：下午三点半 / 晚上九点十五 / 中午12点 / 8时30分
  const clockRe = new RegExp(
    String.raw`(?<period>${PERIOD})?\s*(?<h>\d{1,2}|${CN_CLOCK})\s*(?:点|时(?!小))\s*(?:(?<half>半)|(?<m>\d{1,2}|${CN_CLOCK})\s*分?)?`,
  );
  const m = clockRe.exec(t);
  if (!m?.groups) return null;

  let hour = m.groups.h ? toNumber(m.groups.h) : null;
  const minute = m.groups.half ? 30 : m.groups.m ? toNumber(m.groups.m) : 0;
  if (hour === null || minute === null) return null;

  const period = m.groups.period ?? '';
  if (/(下午|傍晚|晚上|晚|夜里)/.test(period) && hour >= 1 && hour <= 11) {
    hour += 12;
  } else if (period === '中午' && hour >= 1 && hour <= 5) {
    hour += 12;
  } else if (/(凌晨|早上|早晨|早|上午)/.test(period) && hour === 12) {
    hour = 0;
  }
  if (hour === 24) hour = 0; // 24 点归一化为 00:00

  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `${pad2(hour)}:${pad2(minute)}`;
}

const WEEK_OFFSET: Record<string, number> = { 上: -1, 下下: 2, 下: 1, 本: 0, 这: 0 };

export function parseScheduleInput(raw: string, todayISO: string): ParseResult {
  const text = normalizeDigits(raw);
  const reminderTime = extractTimeOfDay(raw);
  const today = todayISO;
  const currentYear = fromISO(today).getFullYear();
  const weekMon = startOfWeek(today);

  const spans: Array<[number, number]> = [];
  let startDate: string | null = null;
  let durationDays: number | null = null;
  let error: ParseError = null;
  let yearInferred = false;
  let hasTimeFragment = false;

  const isConsumed = (a: number, b: number) => spans.some(([s, e]) => a < e && b > s);

  /** 认领片段，同时吞掉紧邻的连接词（开始 / 从 / 自 / 于），避免标题里留下碎片 */
  const claim = (a: number, b: number) => {
    let s = a;
    let e = b;
    const after = text.slice(e);
    const mAfter = after.match(/^\s*(?:开始)/);
    if (mAfter) e += mAfter[0].length;
    const before = text.slice(0, s);
    const mBefore = before.match(/(?:从|自|于)$/);
    if (mBefore) s -= mBefore[0].length;
    spans.push([s, e]);
    hasTimeFragment = true;
  };

  const setStart = (iso: string | null) => {
    if (!iso) return;
    if (startDate && startDate !== iso) {
      if (!error) {
        error = { code: 'conflict', message: '出现了两个不同的日期，请手选一个开始日' };
      }
      return;
    }
    startDate = iso;
  };

  const setDuration = (n: number | null) => {
    if (n === null) return;
    if (!Number.isFinite(n) || n < 1 || n > 3650) {
      if (!error) error = { code: 'invalid-duration', message: '持续天数需为 1–3650 之间的整数' };
      return;
    }
    durationDays = n;
  };

  const invalidDate = (fragment: string) => {
    if (!error) {
      error = { code: 'invalid-date', message: `「${fragment}」不是有效日期，请选择开始日期`, fragment };
    }
  };

  // 1) 12 月 7 日到 12 月 27 日
  const rangeRe = new RegExp(
    String.raw`(?:(?<y1>20\d{2})\s*年\s*)?(?<m1>${NUM})\s*月\s*(?<d1>${NUM})\s*[日号]\s*(?:到|至|~|～|–|—|-)\s*(?:(?<y2>20\d{2})\s*年\s*)?(?<m2>${NUM})\s*月\s*(?<d2>${NUM})\s*[日号]?`,
    'g',
  );
  for (const m of text.matchAll(rangeRe)) {
    const a = m.index ?? 0;
    const b = a + m[0].length;
    if (isConsumed(a, b)) continue;
    const g = m.groups!;
    const y1 = g.y1 ? Number(g.y1) : currentYear;
    const y2 = g.y2 ? Number(g.y2) : y1;
    const start = makeDate(y1, toNumber(g.m1) ?? 0, toNumber(g.d1) ?? 0);
    const end = makeDate(y2, toNumber(g.m2) ?? 0, toNumber(g.d2) ?? 0);
    if (!start || !end) {
      claim(a, b);
      invalidDate(m[0].trim());
      continue;
    }
    let finalEnd = end;
    if (!g.y2 && finalEnd < start) {
      finalEnd = makeDate(y2 + 1, toNumber(g.m2) ?? 0, toNumber(g.d2) ?? 0) ?? end;
    }
    claim(a, b);
    if (!g.y1 && !g.y2) yearInferred = true;
    setStart(start);
    setDuration(diffDays(start, finalEnd) + 1);
  }

  // 2) 接下来三周 / 未来 10 天
  const nextNRe = new RegExp(
    String.raw`(?:接下来|未来|往后|今后)\s*(?<n>${NUM})\s*(?:个)?\s*(?<u>天|日|周|星期|礼拜)`,
    'g',
  );
  for (const m of text.matchAll(nextNRe)) {
    const a = m.index ?? 0;
    const b = a + m[0].length;
    if (isConsumed(a, b)) continue;
    const n = toNumber(m.groups!.n);
    if (n === null) continue;
    const isWeek = /周|星期|礼拜/.test(m.groups!.u);
    claim(a, b);
    setStart(today);
    setDuration(isWeek ? n * 7 : n);
  }

  // 3) 周末 / 下周末
  const weekendRe = new RegExp(String.raw`(?:(?<w>上|下下|下|本|这)\s*(?:个)?\s*)?周末`, 'g');
  for (const m of text.matchAll(weekendRe)) {
    const a = m.index ?? 0;
    const b = a + m[0].length;
    if (isConsumed(a, b)) continue;
    const offset = m.groups?.w ? WEEK_OFFSET[m.groups.w] ?? 0 : 0;
    claim(a, b);
    setStart(addDays(weekMon, offset * 7 + 5));
    setDuration(2);
  }

  // 4) 下周六 / 本周六 / 周六
  const weekdayRe = new RegExp(
    String.raw`(?:(?<w>上|下下|下|本|这)\s*(?:个)?\s*)?(?:周|星期|礼拜)\s*(?<d>[一二三四五六日天])`,
    'g',
  );
  const DAY_IDX: Record<string, number> = {
    一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0,
  };
  for (const m of text.matchAll(weekdayRe)) {
    const a = m.index ?? 0;
    const b = a + m[0].length;
    if (isConsumed(a, b)) continue;
    const explicitWeek = !!m.groups?.w;
    const offset = explicitWeek ? WEEK_OFFSET[m.groups!.w] ?? 0 : 0;
    const day = DAY_IDX[m.groups!.d];
    const shift = day === 0 ? 6 : day - 1;
    let resolved = addDays(weekMon, offset * 7 + shift);
    // 裸星期（如「周三」）且本周那天已经过去时，顺延到下周三
    if (!explicitWeek && resolved < today) resolved = addDays(resolved, 7);
    claim(a, b);
    setStart(resolved);
  }

  // 5) 本周 / 下周（整周）
  const weekSpanRe = new RegExp(String.raw`(?<w>上|下下|下|本|这)\s*(?:个)?\s*(?:周|星期|礼拜)`, 'g');
  for (const m of text.matchAll(weekSpanRe)) {
    const a = m.index ?? 0;
    const b = a + m[0].length;
    if (isConsumed(a, b)) continue;
    const offset = WEEK_OFFSET[m.groups!.w] ?? 0;
    claim(a, b);
    setStart(addDays(weekMon, offset * 7));
    setDuration(7);
  }

  // 6) 12 月 12 日
  const monthDayRe = new RegExp(
    String.raw`(?:(?<y>20\d{2})\s*年\s*)?(?<m>${NUM})\s*月\s*(?<d>${NUM})\s*[日号]?`,
    'g',
  );
  for (const m of text.matchAll(monthDayRe)) {
    const a = m.index ?? 0;
    const b = a + m[0].length;
    if (isConsumed(a, b)) continue;
    const g = m.groups!;
    const year = g.y ? Number(g.y) : currentYear;
    const iso = makeDate(year, toNumber(g.m) ?? 0, toNumber(g.d) ?? 0);
    claim(a, b);
    if (!g.y) yearInferred = true;
    if (!iso) {
      invalidDate(m[0].trim());
      continue;
    }
    setStart(iso);
  }

  // 7) 今天 / 明天 / 后天（含明早 / 明晚 / 今早 / 今晚）
  const relativeRe = /(?<rel>大后天|后天|明早|明晚|明天|明日|今天|今日|今早|今晚|昨天|昨日)/g;
  const REL_OFFSET: Record<string, number> = {
    今天: 0, 今日: 0, 今早: 0, 今晚: 0,
    明天: 1, 明日: 1, 明早: 1, 明晚: 1,
    后天: 2, 大后天: 3, 昨天: -1, 昨日: -1,
  };
  for (const m of text.matchAll(relativeRe)) {
    const a = m.index ?? 0;
    const b = a + m[0].length;
    if (isConsumed(a, b)) continue;
    claim(a, b);
    setStart(addDays(today, REL_OFFSET[m.groups!.rel] ?? 0));
  }

  // 8) 3 天后 / 两周以后
  const laterRe = new RegExp(
    String.raw`(?<n>${NUM})\s*(?<u>天|日|周|星期|礼拜)\s*(?:以)?后`,
    'g',
  );
  for (const m of text.matchAll(laterRe)) {
    const a = m.index ?? 0;
    const b = a + m[0].length;
    if (isConsumed(a, b)) continue;
    const n = toNumber(m.groups!.n);
    if (n === null) continue;
    const isWeek = /周|星期|礼拜/.test(m.groups!.u);
    claim(a, b);
    setStart(addDays(today, isWeek ? n * 7 : n));
  }

  // 9) 持续 10 天 / 学 7 天 / 三周
  const durationRe = new RegExp(
    String.raw`(?:(?:持续|为期|历时|共|一共|总共)\s*)?(?<n>${NUM})\s*(?:个)?\s*(?<u>天|日|周|星期|礼拜)`,
    'g',
  );
  for (const m of text.matchAll(durationRe)) {
    const a = m.index ?? 0;
    const b = a + m[0].length;
    if (isConsumed(a, b)) continue;
    const n = toNumber(m.groups!.n);
    if (n === null) continue;
    const isWeek = /周|星期|礼拜/.test(m.groups!.u);
    claim(a, b);
    setDuration(isWeek ? n * 7 : n);
  }

  const title = cleanTitle(removeSpans(text, spans));

  return {
    title,
    startDate,
    durationDays,
    error,
    hasTimeFragment,
    yearInferred,
    reminderTime,
  };
}

/** 快捷选项用的「下周六」等标签对应的日期 */
export function nextWeekday(todayISO: string, weekday: number, weekOffset = 0): string {
  const weekMon = startOfWeek(todayISO);
  const shift = weekday === 0 ? 6 : weekday - 1;
  return addDays(weekMon, weekOffset * 7 + shift);
}
