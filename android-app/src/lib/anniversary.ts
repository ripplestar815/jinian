import { diffDays, formatYMD } from './date.ts';
import type { Anniversary } from '../types.ts';

/**
 * 纪念日 / 倒计时的展示与排序。纯函数，按自然日计算，不碰 DOM。
 *
 * - 倒数（until）：算距离目标日还有几天；每年重复时自动推到下一次
 * - 纪念（since）：算从起始日已经过了几天；每年重复只对倒数有意义
 */

export type AnniversaryTone = 'today' | 'upcoming' | 'passed' | 'since';

export interface AnniversaryStatus {
  /** 列表大数字：倒数模式是剩余天数（已过为负），纪念模式是已过天数 */
  days: number;
  /** 大数字下的单位 */
  unit: string;
  /** 一句话状态 */
  headline: string;
  /** 副行：日期与周年信息 */
  subline: string;
  tone: AnniversaryTone;
  /** 实际用来计算的那一天（每年重复时是下一次） */
  targetDate: string;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** 某个年份里的同月同日；2 月 29 日在平年落到 2 月 28 日 */
function occurrenceInYear(date: string, year: number): string {
  const [, month, day] = date.split('-').map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  return `${year}-${pad(month)}-${pad(Math.min(day, lastDay))}`;
}

/** 每年重复时的下一次：今年还没过就用今年，否则明年 */
export function nextOccurrence(date: string, today: string): string {
  const year = Number(today.slice(0, 4));
  const thisYear = occurrenceInYear(date, year);
  return thisYear >= today ? thisYear : occurrenceInYear(date, year + 1);
}

export function anniversaryStatus(item: Anniversary, today: string): AnniversaryStatus {
  if (item.mode === 'since') {
    const elapsed = diffDays(item.date, today);
    const days = Math.abs(elapsed);
    const headline =
      elapsed > 0 ? `已经 ${elapsed} 天` : elapsed === 0 ? '从今天开始' : `还有 ${days} 天开始`;
    return {
      days,
      unit: elapsed === 0 ? '今天' : '天',
      headline,
      subline: formatYMD(item.date),
      tone: 'since',
      targetDate: item.date,
    };
  }

  const target = item.yearly ? nextOccurrence(item.date, today) : item.date;
  const left = diffDays(today, target);
  const headline = left > 0 ? `还有 ${left} 天` : left === 0 ? '就是今天' : `已过 ${-left} 天`;
  return {
    days: Math.abs(left),
    unit: left > 0 ? '天后' : left === 0 ? '今天' : '天前',
    headline,
    subline: formatYMD(target) + (item.yearly ? ' · 每年' : ''),
    tone: left === 0 ? 'today' : left > 0 ? 'upcoming' : 'passed',
    targetDate: target,
  };
}

/**
 * 列表次序：置顶优先；然后是未到期的倒数（越近越前）、纪念（最近开始的在前）、
 * 已过期的倒数（最近过期的在前）。同级按创建时间与 id 收尾，保证顺序稳定。
 */
export function sortAnniversaries(items: readonly Anniversary[], today: string): Anniversary[] {
  const rankOf = (item: Anniversary): number => {
    const status = anniversaryStatus(item, today);
    if (item.mode === 'since') return 1;
    return status.tone === 'passed' ? 2 : 0;
  };
  /** 同组内都是「离今天近的在前」：未到期看剩余天数，纪念看已过天数，已过期看已过天数 */
  const distanceOf = (item: Anniversary): number => anniversaryStatus(item, today).days;

  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const rank = rankOf(a) - rankOf(b);
    if (rank !== 0) return rank;
    const distance = distanceOf(a) - distanceOf(b);
    if (distance !== 0) return distance;
    if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
