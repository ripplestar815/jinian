import { diffDays, endDateOf, formatFoot, formatFull, formatMD, toISO } from './date.ts';
import { describeReminder, reminderSlotOf } from './reminders.ts';
import { urgencyOf, urgencyTextOf } from './urgency.ts';
import type { Urgency } from './urgency.ts';
import type { Schedule } from '../types.ts';

/**
 * 日程详情页要展示的内容（纯函数，不碰 DOM）：
 * 点开一条日程先看详情，再点「编辑」进表单，所以状态和文案都收在这里，
 * 组件只负责排版，方便单测。
 */

export interface ScheduleStatus {
  /** 状态短标签：已完成 / 已过期 / 未开始 / 进行中 / 今天已打卡 … */
  label: string;
  /** 跟在标签后面的一句补充 */
  detail: string;
  /** 状态点的颜色语义 */
  tone: 'pending' | 'active' | 'done' | 'expired';
}

export interface ScheduleProgress {
  done: number;
  /** 时长（含开始日） */
  total: number;
}

export interface ScheduleDetail {
  status: ScheduleStatus;
  /** 2026 年 12 月 8 日 周二 */
  startText: string;
  /** 持续 1 天时为 null，否则是结束日 */
  endText: string | null;
  /** 21 天 */
  durationText: string;
  /** 整体完成 / 每天打卡 */
  modeText: string;
  /** 每天打卡的打卡进度；整体完成为 null */
  progress: ScheduleProgress | null;
  /** 提醒配置：「关闭」/「每天 09:00」/「倒计时 3 天 · 09:00」 */
  reminderText: string;
  /** 下一次提醒，例如「明天 09:00」；没有则为 null */
  nextReminderText: string | null;
  /** 当前紧急度（初始等级 + 临近到期自动提升） */
  urgency: Urgency;
  /** 「初始 5 级 → 当前 7 级（剩余 1 天 · 自动 +2）」 */
  urgencyText: string;
  /** 创建于 12 月 9 日 18:39 · 最后修改 20:09 */
  footText: string;
}

function spanDays(schedule: Schedule): number {
  const days = Math.trunc(schedule.durationDays);
  return Number.isFinite(days) && days > 0 ? days : 1;
}

/** 每天打卡：只数落在日程区间里的打卡日，区间外的旧记录不计入 */
export function dailyProgress(schedule: Schedule): ScheduleProgress {
  const total = spanDays(schedule);
  const end = endDateOf(schedule.startDate, total);
  const done = schedule.completedDays.filter(
    (day) => day >= schedule.startDate && day <= end,
  ).length;
  return { done, total };
}

export function scheduleStatus(schedule: Schedule, today: string): ScheduleStatus {
  if (schedule.completedAt !== null) {
    const day = new Date(schedule.completedAt);
    const hh = String(day.getHours()).padStart(2, '0');
    const mm = String(day.getMinutes()).padStart(2, '0');
    return {
      label: '已完成',
      detail: `完成于 ${formatMD(toISO(day))} ${hh}:${mm}`,
      tone: 'done',
    };
  }

  const total = spanDays(schedule);
  const end = endDateOf(schedule.startDate, total);

  if (schedule.completionMode === 'daily') {
    const { done } = dailyProgress(schedule);
    if (today > end) {
      return { label: '已结束', detail: `打卡 ${done}/${total} 天`, tone: 'expired' };
    }
    if (today < schedule.startDate) {
      const gap = diffDays(today, schedule.startDate);
      return {
        label: '未开始',
        detail: gap === 1 ? '明天开始' : `还有 ${gap} 天开始`,
        tone: 'pending',
      };
    }
    const day = diffDays(schedule.startDate, today) + 1;
    return {
      label: schedule.completedDays.includes(today) ? '今天已打卡' : '今天还没打卡',
      detail: `第 ${day}/${total} 天 · 已打卡 ${done} 天`,
      tone: 'active',
    };
  }

  if (today < schedule.startDate) {
    const gap = diffDays(today, schedule.startDate);
    return {
      label: '未开始',
      detail: gap === 1 ? '明天开始' : `还有 ${gap} 天开始`,
      tone: 'pending',
    };
  }
  if (today <= end) {
    const day = diffDays(schedule.startDate, today) + 1;
    return {
      label: '进行中',
      detail: total === 1 ? '就是今天' : `第 ${day}/${total} 天`,
      tone: 'active',
    };
  }
  return { label: '已过期', detail: `原定 ${formatMD(end)} 结束`, tone: 'expired' };
}

/** 提醒配置的一句话：关闭 / 每天 09:00（打卡）/ 倒计时 3 天 · 09:00（整体完成） */
export function reminderTextOf(schedule: Schedule): string {
  if (!schedule.reminder.enabled) return '关闭';
  const time = schedule.reminder.time;
  return schedule.completionMode === 'daily' ? `每天 ${time}` : `倒计时 3 天 · ${time}`;
}

export function nextReminderTextOf(
  schedule: Schedule,
  today: string,
  now: number = Date.now(),
): string | null {
  if (!schedule.reminder.enabled) return null;
  const slot = reminderSlotOf(schedule, { today, now });
  return slot ? describeReminder(slot, today) : null;
}

export function buildScheduleDetail(
  schedule: Schedule,
  today: string,
  now: number = Date.now(),
): ScheduleDetail {
  const total = spanDays(schedule);
  const end = endDateOf(schedule.startDate, total);
  const urgency = urgencyOf(schedule, today);
  return {
    status: scheduleStatus(schedule, today),
    startText: formatFull(schedule.startDate),
    endText: total > 1 ? formatFull(end) : null,
    durationText: `${total} 天`,
    modeText: schedule.completionMode === 'daily' ? '每天打卡' : '整体完成',
    progress: schedule.completionMode === 'daily' ? dailyProgress(schedule) : null,
    reminderText: reminderTextOf(schedule),
    nextReminderText: nextReminderTextOf(schedule, today, now),
    urgency,
    urgencyText: urgencyTextOf(urgency),
    footText: formatFoot(schedule.createdAt, schedule.updatedAt),
  };
}
