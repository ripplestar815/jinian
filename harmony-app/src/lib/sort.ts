import { endDateOf, fromISO } from './date.ts';
import { urgencyOf } from './urgency.ts';
import type { Memo, Moment, Schedule } from '../types.ts';

/** 同级内的次序：结束日较早 → 较新创建 → ID 稳定收尾 */
function tieBreak(a: Schedule, b: Schedule): number {
  const ea = endDateOf(a.startDate, a.durationDays);
  const eb = endDateOf(b.startDate, b.durationDays);
  if (ea !== eb) return ea < eb ? -1 : 1;
  if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** 当前及未来：按初始紧急程度降序（10 → 1） */
export function sortByPriority(a: Schedule, b: Schedule): number {
  const rank = b.priority - a.priority;
  if (rank !== 0) return rank;
  return tieBreak(a, b);
}

/** 当前及未来：按「当前紧急度」降序（初始等级 + 临近到期自动提升） */
export function byCurrentPriority(today: string) {
  return (a: Schedule, b: Schedule): number => {
    const rank = urgencyOf(b, today).current - urgencyOf(a, today).current;
    if (rank !== 0) return rank;
    return tieBreak(a, b);
  };
}

/** 过去：结束日从近到远；同日仍按紧急程度降序 */
export function sortPast(a: Schedule, b: Schedule): number {
  const ea = endDateOf(a.startDate, a.durationDays);
  const eb = endDateOf(b.startDate, b.durationDays);
  if (ea !== eb) return ea > eb ? -1 : 1;
  return sortByPriority(a, b);
}

/** 归档时间：整体完成用完成时间，每天打卡用结束日 */
function archivedTime(s: Schedule): number {
  if (s.completionMode === 'daily') {
    return fromISO(endDateOf(s.startDate, s.durationDays)).getTime();
  }
  return s.completedAt ?? 0;
}

/** 已完成：最近归档的在前；同一时间再按紧急程度 */
export function sortCompleted(a: Schedule, b: Schedule): number {
  const ca = archivedTime(a);
  const cb = archivedTime(b);
  if (ca !== cb) return cb - ca;
  return sortByPriority(a, b);
}

/** 随感：拍下的时间从新到旧 */
export function sortMoments(a: Moment, b: Moment): number {
  if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function sortMemos(a: Memo, b: Memo): number {
  if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** 已完成备忘：最近完成的在前，同一时间按修改时间 */
export function sortCompletedMemos(a: Memo, b: Memo): number {
  const ca = a.completedAt ?? 0;
  const cb = b.completedAt ?? 0;
  if (ca !== cb) return cb - ca;
  return sortMemos(a, b);
}

export function firstLine(body: string): string {
  const line = body
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  return line ?? '无标题备忘';
}

export function memoDisplayTitle(memo: Memo): string {
  return memo.title.trim() || firstLine(memo.body);
}

export function memoExcerpt(memo: Memo): string {
  return memo.title.trim()
    ? memo.body.trim()
    : memo.body
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(1)
        .join(' ')
        .trim();
}
