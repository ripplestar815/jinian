import { useCallback, useEffect, useState } from 'react';
import type { CompletionMode, Priority, ReminderConfig, ReminderTiming } from '../types.ts';

/**
 * 全局「默认提醒策略」。
 *
 * 只影响两件事：新建日程表单的初始提醒值，以及用户没手动改过提醒时的自动联动。
 * 不改任何已保存日程的 reminder 字段，也不碰 IndexedDB schema（仍是 v4）。
 * 持久化在 localStorage（本机偏好，与主题 / 字号同类，不进备份）。
 */

export type DeadlineTimingPreference = 'same-day' | 'one-day-before' | 'smart-urgent';

export interface ReminderDefaults {
  /** 新建日程是否默认开启到点通知 */
  autoEnable: boolean;
  /** 「每天打卡」类日程的默认提醒时间（HH:mm） */
  dailyTime: string;
  /** 「整体完成（持续性）」类日程的默认提醒时间（HH:mm） */
  deadlineTime: string;
  /** 持续性日程的默认提醒节点 */
  deadlineTiming: DeadlineTimingPreference;
}

export const REMINDER_DEFAULTS_STORAGE_KEY = 'quick-do-reminder-defaults';

const DEFAULT_DAILY_TIME = '09:00';
const DEFAULT_DEADLINE_TIME = '09:00';

/** smart-urgent：紧急度达到该档即视为紧急，默认提前 1 天提醒 */
const URGENT_PRIORITY_MIN = 8;
/** smart-urgent：持续天数达到该值即视为长周期，默认提前 1 天提醒 */
const LONG_DURATION_MIN = 3;

const listeners = new Set<() => void>();

export function defaultReminderDefaults(): ReminderDefaults {
  return {
    autoEnable: true,
    dailyTime: DEFAULT_DAILY_TIME,
    deadlineTime: DEFAULT_DEADLINE_TIME,
    deadlineTiming: 'smart-urgent',
  };
}

/** HH:mm 严格校验（与 TimePicker 的展示格式一致）；不合法返回 false，不悄悄改值 */
export function isValidTimeText(text: unknown): text is string {
  if (typeof text !== 'string') return false;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text);
}

/** 逐字段校验，无效字段回退默认值（轻量配置，不值得整份丢弃） */
export function normalizeReminderDefaults(input: unknown): ReminderDefaults {
  const fallback = defaultReminderDefaults();
  if (typeof input !== 'object' || input === null) return fallback;
  const raw = input as Record<string, unknown>;
  return {
    autoEnable: typeof raw.autoEnable === 'boolean' ? raw.autoEnable : fallback.autoEnable,
    dailyTime: isValidTimeText(raw.dailyTime) ? raw.dailyTime : fallback.dailyTime,
    deadlineTime: isValidTimeText(raw.deadlineTime) ? raw.deadlineTime : fallback.deadlineTime,
    deadlineTiming:
      raw.deadlineTiming === 'same-day' ||
      raw.deadlineTiming === 'one-day-before' ||
      raw.deadlineTiming === 'smart-urgent'
        ? raw.deadlineTiming
        : fallback.deadlineTiming,
  };
}

/** localStorage 原文 → 配置；完全无法解析时返回 null，由调用方决定回退 */
export function parseReminderDefaults(raw: string | null): ReminderDefaults | null {
  if (!raw) return null;
  try {
    return normalizeReminderDefaults(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function readReminderDefaults(): ReminderDefaults {
  try {
    return (
      parseReminderDefaults(localStorage.getItem(REMINDER_DEFAULTS_STORAGE_KEY)) ??
      defaultReminderDefaults()
    );
  } catch {
    return defaultReminderDefaults();
  }
}

export function writeReminderDefaults(defaults: ReminderDefaults): void {
  const safe = normalizeReminderDefaults(defaults);
  try {
    localStorage.setItem(REMINDER_DEFAULTS_STORAGE_KEY, JSON.stringify(safe));
  } catch {
    /* 隐私模式写不进去也不影响本次会话生效 */
  }
  for (const listener of listeners) listener();
}

/** smart-urgent 的节点判定：紧急（优先级 8–10）或周期 ≥ 3 天 → 提前 1 天，其余当天 */
export function resolveSmartTiming(priority: Priority, durationDays: number): ReminderTiming {
  return priority >= URGENT_PRIORITY_MIN || durationDays >= LONG_DURATION_MIN
    ? 'prev-day'
    : 'same-day';
}

/**
 * 新建日程的推荐提醒配置：
 * - daily（每天打卡）：取 dailyTime，从打卡区间内当天的时刻起每天提醒；
 * - once（整体完成 / 持续性）：按 deadlineTiming 取节点；smart-urgent 结合紧急度与持续天数。
 * 返回结构与 Schedule.reminder 完全一致，不引入新存储字段。
 */
export function buildDefaultReminder(
  completionMode: CompletionMode,
  priority: Priority,
  durationDays: number,
  defaults: ReminderDefaults = defaultReminderDefaults(),
): ReminderConfig {
  const duration = Number.isFinite(durationDays) && durationDays >= 1 ? Math.trunc(durationDays) : 1;
  const status: ReminderConfig['status'] = defaults.autoEnable ? 'pending' : 'off';
  if (completionMode === 'daily') {
    return {
      enabled: defaults.autoEnable,
      timing: 'same-day',
      time: defaults.dailyTime,
      status,
    };
  }
  const timing: ReminderTiming =
    defaults.deadlineTiming === 'same-day'
      ? 'same-day'
      : defaults.deadlineTiming === 'one-day-before'
        ? 'prev-day'
        : resolveSmartTiming(priority, duration);
  return {
    enabled: defaults.autoEnable,
    timing,
    time: defaults.deadlineTime,
    status,
  };
}

/** 设置页与新建表单同时挂着时用订阅保持同步（对齐 useFontScale 的模式） */
export function useReminderDefaults() {
  const [defaults, setDefaultsState] = useState<ReminderDefaults>(() => readReminderDefaults());

  useEffect(() => {
    const sync = () => setDefaultsState(readReminderDefaults());
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const setDefaults = useCallback((patch: Partial<ReminderDefaults>) => {
    setDefaultsState((current) => {
      const next = normalizeReminderDefaults({ ...current, ...patch });
      writeReminderDefaults(next);
      return next;
    });
  }, []);

  return { defaults, setDefaults };
}