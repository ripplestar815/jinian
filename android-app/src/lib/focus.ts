/** 专注番茄钟：预设、计时格式化与今日统计（纯函数方便测试） */

import { recordCatFocusComplete } from './cat-companion.ts';
import type { CatFocusCompleteResult } from './cat-companion.ts';

export interface FocusPreset {
  id: string;
  /** 专注分钟数 */
  focusMinutes: number;
  /** 休息分钟数 */
  restMinutes: number;
  /** 芯片上显示的文案 */
  label: string;
}

export const FOCUS_PRESETS: readonly FocusPreset[] = [
  { id: '25', focusMinutes: 25, restMinutes: 5, label: '25 / 5' },
  { id: '45', focusMinutes: 45, restMinutes: 10, label: '45 / 10' },
  { id: '60', focusMinutes: 60, restMinutes: 15, label: '60 / 15' },
];

export type FocusMode = 'focus' | 'rest';

export interface FocusDailyStats {
  date: string;
  sessions: number;
  minutes: number;
}

export type FocusDayStats = Pick<FocusDailyStats, 'sessions' | 'minutes'>;

/** 按日期保存的专注历史（YYYY-MM-DD → 当日番茄数与分钟数） */
export type FocusHistory = Record<string, FocusDayStats>;

export interface FocusDurations {
  focusMinutes: number;
  restMinutes: number;
}

export const FOCUS_MINUTES_MIN = 5;
export const FOCUS_MINUTES_MAX = 180;
export const FOCUS_MINUTES_STEP = 5;
export const REST_MINUTES_MIN = 1;
export const REST_MINUTES_MAX = 60;
export const REST_MINUTES_STEP = 1;

const STATS_KEY = 'quick-do-focus-stats';
const HISTORY_KEY = 'quick-do-focus-history';
const DURATION_KEY = 'quick-do-focus-durations';
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const DEFAULT_FOCUS_DURATIONS: FocusDurations = {
  focusMinutes: FOCUS_PRESETS[0].focusMinutes,
  restMinutes: FOCUS_PRESETS[0].restMinutes,
};

function pad2(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

/** 倒计时秒数 → mm:ss（不足 1 秒按 1 秒显示，负值归零） */
export function formatTimer(seconds: number): string {
  const total = Math.max(0, Math.ceil(Number.isFinite(seconds) ? seconds : 0));
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

/** 24 小时制时钟文案 HH:mm */
export function clockText(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** 从剩余秒数估算结束时间文案 HH:mm */
export function endClockText(remainingSeconds: number, now: Date = new Date()): string {
  const left = Math.max(0, Math.ceil(Number.isFinite(remainingSeconds) ? remainingSeconds : 0));
  return clockText(new Date(now.getTime() + left * 1000));
}

/** 已用比例 0–1；用于手绘进度条 */
export function progressRatio(remainingSeconds: number, totalSeconds: number): number {
  if (!(totalSeconds > 0) || !Number.isFinite(remainingSeconds)) return 0;
  const done = 1 - remainingSeconds / totalSeconds;
  return Math.min(1, Math.max(0, done));
}

/** 合并一次完成的专注：跨天自动清零 */
export function mergeFocusStats(
  current: FocusDailyStats | null,
  today: string,
  minutes: number,
): FocusDailyStats {
  const base =
    current && current.date === today
      ? current
      : { date: today, sessions: 0, minutes: 0 };
  return {
    date: today,
    sessions: base.sessions + 1,
    minutes: base.minutes + Math.max(0, Math.round(minutes)),
  };
}

export function parseFocusHistory(raw: string | null): FocusHistory {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: FocusHistory = {};
    for (const [date, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!DATE_KEY_RE.test(date)) continue;
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const record = value as Partial<FocusDayStats>;
      if (typeof record.sessions !== 'number' || !Number.isFinite(record.sessions)) continue;
      if (typeof record.minutes !== 'number' || !Number.isFinite(record.minutes)) continue;
      out[date] = {
        sessions: Math.max(0, Math.floor(record.sessions)),
        minutes: Math.max(0, Math.floor(record.minutes)),
      };
    }
    return out;
  } catch {
    return {};
  }
}

/** 旧版只存当天一条记录；首次读取历史时迁移进 HISTORY_KEY */
export function parseLegacyFocusStats(raw: string | null): FocusDailyStats | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FocusDailyStats>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.date !== 'string' || !DATE_KEY_RE.test(parsed.date)) return null;
    if (typeof parsed.sessions !== 'number' || !Number.isFinite(parsed.sessions)) return null;
    if (typeof parsed.minutes !== 'number' || !Number.isFinite(parsed.minutes)) return null;
    return {
      date: parsed.date,
      sessions: Math.max(0, Math.floor(parsed.sessions)),
      minutes: Math.max(0, Math.floor(parsed.minutes)),
    };
  } catch {
    return null;
  }
}

export function writeFocusHistory(history: FocusHistory): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch {
    /* 写不进去就只在本次会话里生效 */
  }
}

export function readFocusHistory(): FocusHistory {
  try {
    let history = parseFocusHistory(localStorage.getItem(HISTORY_KEY));
    const legacyRaw = localStorage.getItem(STATS_KEY);
    if (legacyRaw) {
      const legacy = parseLegacyFocusStats(legacyRaw);
      if (legacy && !history[legacy.date]) {
        history = {
          ...history,
          [legacy.date]: { sessions: legacy.sessions, minutes: legacy.minutes },
        };
      }
      localStorage.removeItem(STATS_KEY);
      writeFocusHistory(history);
    }
    return history;
  } catch {
    return {};
  }
}

export function readFocusStats(today: string): FocusDailyStats {
  const day = readFocusHistory()[today];
  return day
    ? { date: today, sessions: day.sessions, minutes: day.minutes }
    : { date: today, sessions: 0, minutes: 0 };
}

export function recordFocusSession(today: string, minutes: number): FocusDailyStats {
  const history = readFocusHistory();
  const current = history[today];
  const next = mergeFocusStats(
    current ? { date: today, sessions: current.sessions, minutes: current.minutes } : null,
    today,
    minutes,
  );
  history[today] = { sessions: next.sessions, minutes: next.minutes };
  writeFocusHistory(history);
  return next;
}

export interface FocusSessionCompletion {
  stats: FocusDailyStats;
  cat: CatFocusCompleteResult;
}

/**
 * 完成一轮专注：写专注历史，并联动小猫陪伴挂件——
 * 本地累计专注次数 +1、达到里程碑解锁 party 配饰、表情切到 cheer。
 */
export function completeFocusSession(today: string, minutes: number): FocusSessionCompletion {
  const stats = recordFocusSession(today, minutes);
  const cat = recordCatFocusComplete();
  return { stats, cat };
}

/** 当天专注分钟数 → 五周方格 0–4 档（0、≤25、≤50、≤100、>100 分钟） */
export function focusLevelOf(minutes: number): 0 | 1 | 2 | 3 | 4 {
  if (!(minutes > 0)) return 0;
  if (minutes <= 25) return 1;
  if (minutes <= 50) return 2;
  if (minutes <= 100) return 3;
  return 4;
}

/** 历史记录摊成 日期 → 专注分钟数，供五周方格与连续天数使用 */
export function focusMinutesMap(history: FocusHistory): Map<string, number> {
  const map = new Map<string, number>();
  for (const [date, day] of Object.entries(history)) {
    if (day.minutes > 0) map.set(date, day.minutes);
  }
  return map;
}

/** 统计窗口内累计的专注分钟与番茄数 */
export function focusHistoryTotals(
  history: FocusHistory,
  start: string,
  end: string,
): { minutes: number; sessions: number } {
  let minutes = 0;
  let sessions = 0;
  for (const [date, day] of Object.entries(history)) {
    if (date < start || date > end) continue;
    minutes += day.minutes;
    sessions += day.sessions;
  }
  return { minutes, sessions };
}

function clampStep(value: number, delta: number, min: number, max: number, step: number): number {
  const base = Number.isFinite(value) ? Math.round(value) : min;
  const next = base + Math.sign(delta) * step;
  return Math.min(max, Math.max(min, next));
}

/** 自定义专注时长：每次 ±5 分钟，夹在 5–180 分钟 */
export function stepFocusMinutes(current: number, delta: number): number {
  return clampStep(current, delta, FOCUS_MINUTES_MIN, FOCUS_MINUTES_MAX, FOCUS_MINUTES_STEP);
}

/** 自定义休息时长：每次 ±1 分钟，夹在 1–60 分钟 */
export function stepRestMinutes(current: number, delta: number): number {
  return clampStep(current, delta, REST_MINUTES_MIN, REST_MINUTES_MAX, REST_MINUTES_STEP);
}

export function clampFocusDurations(input: unknown): FocusDurations {
  const raw = (input ?? {}) as Partial<FocusDurations>;
  const clamp = (value: unknown, min: number, max: number, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value)
      ? Math.min(max, Math.max(min, Math.round(value)))
      : fallback;
  return {
    focusMinutes: clamp(
      raw.focusMinutes,
      FOCUS_MINUTES_MIN,
      FOCUS_MINUTES_MAX,
      DEFAULT_FOCUS_DURATIONS.focusMinutes,
    ),
    restMinutes: clamp(
      raw.restMinutes,
      REST_MINUTES_MIN,
      REST_MINUTES_MAX,
      DEFAULT_FOCUS_DURATIONS.restMinutes,
    ),
  };
}

export function readFocusDurations(): FocusDurations {
  try {
    const raw = localStorage.getItem(DURATION_KEY);
    if (!raw) return { ...DEFAULT_FOCUS_DURATIONS };
    return clampFocusDurations(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_FOCUS_DURATIONS };
  }
}

export function writeFocusDurations(durations: FocusDurations): void {
  try {
    localStorage.setItem(DURATION_KEY, JSON.stringify(clampFocusDurations(durations)));
  } catch {
    /* 写不进去就只在本次会话里生效 */
  }
}

/** 当前时长正好等于哪一档预设；自定义时长返回 null */
export function matchingPresetId(focusMinutes: number, restMinutes: number): string | null {
  const hit = FOCUS_PRESETS.find(
    (item) => item.focusMinutes === focusMinutes && item.restMinutes === restMinutes,
  );
  return hit ? hit.id : null;
}
