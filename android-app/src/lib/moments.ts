import type { Moment } from '../types.ts';

/**
 * 一篇随感最多几张照片。
 * 照片以 base64 存 IndexedDB，同时会进导出备份，9 张（约 1.5 MB 原始）是体验与体积的折中。
 */
export const MAX_MOMENT_PHOTOS = 9;

/**
 * 取一篇随感的全部照片。
 * 新数据看 photos；V1.3 及更早的数据（以及旧备份）只有单张 photo，回落到它。
 */
export function momentPhotos(moment: Moment): string[] {
  const list = Array.isArray(moment.photos)
    ? moment.photos.filter((photo): photo is string => typeof photo === 'string' && photo.length > 0)
    : [];
  if (list.length > 0) return list;
  return typeof moment.photo === 'string' && moment.photo.length > 0 ? [moment.photo] : [];
}

/** 从搜索词解析出的日期条件（年 / 月 / 日 任意子集，但「日」必须与「月」一起出现） */
export interface MomentDateQuery {
  year?: number;
  month?: number;
  day?: number;
}

function buildDateQuery(year: number | undefined, month: number | undefined, day: number | undefined): MomentDateQuery | null {
  if (year !== undefined && (!Number.isInteger(year) || year < 1900 || year > 2100)) return null;
  if (month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12)) return null;
  if (day !== undefined) {
    if (month === undefined || !Number.isInteger(day) || day < 1 || day > 31) return null;
    // 没写年份时用闰年 2024 校验，让「2月29日 / 2-29」可以搜闰年的回忆
    const maxDay = new Date(year ?? 2024, month, 0).getDate();
    if (day > maxDay) return null;
  }
  if (year === undefined && month === undefined && day === undefined) return null;
  const query: MomentDateQuery = {};
  if (year !== undefined) query.year = year;
  if (month !== undefined) query.month = month;
  if (day !== undefined) query.day = day;
  return query;
}

/**
 * 把「像日期」的搜索词解析成日期条件，解析不出来返回 null（退化为纯文字搜索）。
 * 支持：12月27日、12月27号、12 月 27 日、12-27、12.27、12/27、1227、
 *       12月、12月份、2026、2026年、2026-12、2026-12-27、2026年12月27日、20261227。
 * 裸写的 1~2 位数字（如「5」「12」）不当作月份，避免普通数字文字搜不到。
 */
export function parseMomentDateQuery(rawQuery: string): MomentDateQuery | null {
  const s = rawQuery
    .trim()
    .replace(/\s+/g, '')
    .replace(/月份/g, '月')
    .replace(/号/g, '日');
  if (!s) return null;
  if (!/^[0-9年月日./\-]+$/.test(s)) return null;

  // 纯数字紧凑写法：20261227 / 2026 / 1227
  if (/^\d+$/.test(s)) {
    if (s.length === 8) {
      return buildDateQuery(Number(s.slice(0, 4)), Number(s.slice(4, 6)), Number(s.slice(6, 8)));
    }
    if (s.length === 4) {
      if (/^(19|20)\d{2}$/.test(s)) return buildDateQuery(Number(s), undefined, undefined);
      return buildDateQuery(undefined, Number(s.slice(0, 2)), Number(s.slice(2, 4)));
    }
    return null;
  }

  // 中文写法：2026年 / 2026年12月 / 2026年12月27日 / 12月 / 12月27日
  if (s.includes('年')) {
    const m = /^(\d{4})年(?:(\d{1,2})月(?:(\d{1,2})日)?)?$/.exec(s);
    if (!m) return null;
    return buildDateQuery(
      Number(m[1]),
      m[2] !== undefined ? Number(m[2]) : undefined,
      m[3] !== undefined ? Number(m[3]) : undefined,
    );
  }
  if (s.includes('月') || s.includes('日')) {
    const m = /^(\d{1,2})月(\d{1,2})日$/.exec(s) ?? /^(\d{1,2})月(?:(\d{1,2}))?$/.exec(s);
    if (!m) return null;
    return buildDateQuery(
      undefined,
      Number(m[1]),
      m[2] !== undefined ? Number(m[2]) : undefined,
    );
  }

  // 分隔符写法：12-27 / 12.27 / 12/27 / 2026-12 / 2026-12-27
  if (/^[\d./\-]+$/.test(s) && /[-/.]/.test(s)) {
    const parts = s.split(/[-/.]/);
    if (parts.some((part) => part === '')) return null;
    if (parts.length === 3) {
      if (parts[0].length !== 4) return null;
      return buildDateQuery(Number(parts[0]), Number(parts[1]), Number(parts[2]));
    }
    if (parts.length === 2) {
      if (parts[0].length === 4) {
        return buildDateQuery(Number(parts[0]), Number(parts[1]), undefined);
      }
      return buildDateQuery(undefined, Number(parts[0]), Number(parts[1]));
    }
  }
  return null;
}

export function momentMatchesDateQuery(createdAt: number, query: MomentDateQuery): boolean {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return false;
  if (query.year !== undefined && date.getFullYear() !== query.year) return false;
  if (query.month !== undefined && date.getMonth() + 1 !== query.month) return false;
  if (query.day !== undefined && date.getDate() !== query.day) return false;
  return true;
}

/** 随感搜索：文字子串匹配（保持原行为）或日期条件匹配（没写文字的照片随感也能按日期搜到） */
export function matchMomentSearch(
  moment: Pick<Moment, 'note' | 'createdAt'>,
  rawQuery: string,
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  if (moment.note.toLowerCase().includes(q)) return true;
  const dateQuery = parseMomentDateQuery(q);
  return dateQuery ? momentMatchesDateQuery(moment.createdAt, dateQuery) : false;
}
