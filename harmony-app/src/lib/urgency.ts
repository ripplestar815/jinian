import { addDays, diffDays, endDateOf } from './date.ts';
import type { Priority } from './priority.ts';
import type { Schedule } from '../types.ts';

/**
 * 紧急度自动提升（纯函数）。
 *
 * 日程只存用户设的初始等级；当前等级每次读取时按「今天」现算，不落库：
 * - 只对「整体完成」生效，每天打卡、未开始、已完成、已删除的都不动；
 * - 任务过半 +1，剩余 2 天 +1，剩余 1 天 +2，到期当天 +3，取较大值不叠加，封顶 10；
 * - 已过期不再保持提升，统一按最低（1 级）显示，由「已过期」分组收着。
 */

export type BoostReason = 'half' | 'left-2' | 'left-1' | 'due' | 'overdue';

export interface Urgency {
  /** 用户设的初始等级 */
  base: Priority;
  /** 自动提升的档数；没提升为 0 */
  boost: number;
  /** 当前生效的等级 */
  current: Priority;
  reason: BoostReason | null;
  /** 距离结束日还有几天；负数表示已过期 */
  daysLeft: number;
}

const LOWEST: Priority = 1;

function spanDays(schedule: Schedule): number {
  const days = Math.trunc(schedule.durationDays);
  return Number.isFinite(days) && days > 0 ? days : 1;
}

/** 进度首次达到 50% 的那一天 */
export function halfDateOf(schedule: Schedule): string {
  return addDays(schedule.startDate, Math.ceil(spanDays(schedule) / 2) - 1);
}

export function urgencyOf(schedule: Schedule, today: string): Urgency {
  const base = schedule.priority;
  const end = endDateOf(schedule.startDate, spanDays(schedule));
  const daysLeft = diffDays(today, end);
  const idle: Urgency = { base, boost: 0, current: base, reason: null, daysLeft };

  if (schedule.deletedAt !== null || schedule.completedAt !== null) return idle;
  if (schedule.completionMode === 'daily') return idle;
  if (!schedule.startDate || today < schedule.startDate) return idle;
  if (daysLeft < 0) return { base, boost: 0, current: LOWEST, reason: 'overdue', daysLeft };

  let boost = 0;
  let reason: BoostReason | null = null;
  if (daysLeft === 0) {
    boost = 3;
    reason = 'due';
  } else if (daysLeft === 1) {
    boost = 2;
    reason = 'left-1';
  } else if (daysLeft === 2) {
    boost = 1;
    reason = 'left-2';
  }
  if (boost < 1 && today >= halfDateOf(schedule)) {
    boost = 1;
    reason = 'half';
  }

  return { base, boost, current: Math.min(10, base + boost) as Priority, reason, daysLeft };
}

const REASON_TEXT: Record<BoostReason, string> = {
  half: '任务过半',
  'left-2': '剩余 2 天',
  'left-1': '剩余 1 天',
  due: '今天到期',
  overdue: '已过期',
};

export function reasonTextOf(reason: BoostReason): string {
  return REASON_TEXT[reason];
}

/** 详情页那一行：初始 X 级 → 当前 Y 级（原因 · 自动 +N） */
export function urgencyTextOf(urgency: Urgency): string {
  if (urgency.reason === 'overdue') return '已过期 · 按最低显示';
  if (urgency.boost === 0 || urgency.reason === null) return `${urgency.base} 级`;
  const tail = `${reasonTextOf(urgency.reason)} · 自动 +${urgency.boost}`;
  if (urgency.current === urgency.base) return `${urgency.base} 级（${tail}，已到最高）`;
  return `初始 ${urgency.base} 级 → 当前 ${urgency.current} 级（${tail}）`;
}
