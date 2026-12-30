/** 专注五周方格里的番茄打地鼠：诱饵、节奏与历史最佳（纯函数方便测试） */

import type { FocusHistory } from './focus';

export const WHACK_LURE_CHANCE = 0.4;
export const WHACK_COUNTDOWN_SECONDS = 3;
export const WHACK_LIVES = 3;
export const WHACK_BURST_MS = 300;
export const WHACK_HIT_BURST_MS = 220;
export const WHACK_MISS_FLASH_MS = 220;

const BEST_KEY = 'quick-do-whack-best';
export const WHACK_SOUND_KEY = 'quick-do:whack-sound';
export const WHACK_SETTINGS_KEY = 'quick-do:whack-settings';

export type WhackPhase = 'idle' | 'burst' | 'countdown' | 'playing' | 'result';
export type WhackLevel = 'easy' | 'normal' | 'hard';

export interface WhackSettings {
  level: WhackLevel;
  /** 每次打开专注概览时番茄诱饵出现的概率 */
  lureChance: number;
}

export const DEFAULT_WHACK_SETTINGS: WhackSettings = {
  level: 'normal',
  lureChance: WHACK_LURE_CHANCE,
};

export const WHACK_LEVELS: readonly { id: WhackLevel; label: string; note: string }[] = [
  { id: 'easy', label: '轻松', note: '停留 1.6 秒 · 最多 4 个 · 4 次机会' },
  { id: 'normal', label: '普通', note: '停留 1.3 秒 · 最多 4 个 · 3 次机会' },
  { id: 'hard', label: '挑战', note: '停留 1.0 秒 · 最多 5 个 · 2 次机会' },
];

export const WHACK_LURE_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 0.2, label: '偶尔' },
  { value: 0.4, label: '普通' },
  { value: 0.6, label: '常见' },
];

export interface WhackCell {
  date: string;
  future?: boolean;
}

export type WhackHistory = FocusHistory;

export interface WhackDifficulty {
  visibleMs: number;
  gapMs: number;
  maxActive: number;
  /** 相对开局的视觉速度倍率，供面板展示 */
  speed: number;
}

interface WhackTuning {
  visibleMs: number;
  baseGapMs: number;
  minGapMs: number;
  gapStepMs: number;
  startActive: number;
  threeAt: number;
  fourAt: number;
  fiveAt: number | null;
  lives: number;
}

const WHACK_TUNING: Record<WhackLevel, WhackTuning> = {
  easy: {
    visibleMs: 1600,
    baseGapMs: 400,
    minGapMs: 220,
    gapStepMs: 3,
    startActive: 2,
    threeAt: 14,
    fourAt: 30,
    fiveAt: null,
    lives: 4,
  },
  normal: {
    visibleMs: 1300,
    baseGapMs: 320,
    minGapMs: 160,
    gapStepMs: 4,
    startActive: 2,
    threeAt: 10,
    fourAt: 24,
    fiveAt: null,
    lives: 3,
  },
  hard: {
    visibleMs: 1000,
    baseGapMs: 260,
    minGapMs: 130,
    gapStepMs: 5,
    startActive: 3,
    threeAt: 0,
    fourAt: 10,
    fiveAt: 22,
    lives: 2,
  },
};

const LEVEL_IDS = new Set<WhackLevel>(['easy', 'normal', 'hard']);

function tuningOf(level: WhackLevel): WhackTuning {
  return WHACK_TUNING[level] ?? WHACK_TUNING.normal;
}

function clampRandom(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 0.999999999;
  return value;
}

/** 非未来、当天专注分钟数为 0 的格子 */
export function whackEligibleDates(
  cells: readonly WhackCell[],
  history: WhackHistory,
): string[] {
  const out: string[] = [];
  for (const cell of cells) {
    if (cell.future) continue;
    if ((history[cell.date]?.minutes ?? 0) > 0) continue;
    out.push(cell.date);
  }
  return out;
}

export function pickWhackLure(
  cells: readonly WhackCell[],
  history: WhackHistory,
  random: () => number = Math.random,
): string | null {
  const dates = whackEligibleDates(cells, history);
  if (dates.length === 0) return null;
  const index = Math.floor(clampRandom(random()) * dates.length);
  return dates[Math.min(dates.length - 1, Math.max(0, index))];
}

export function shouldShowWhackLure(
  randomValue: number,
  chance: number = WHACK_LURE_CHANCE,
): boolean {
  const safeChance = Number.isFinite(chance) ? Math.min(1, Math.max(0, chance)) : WHACK_LURE_CHANCE;
  return Number.isFinite(randomValue) && randomValue >= 0 && randomValue < safeChance;
}

export function whackLives(settings: WhackSettings = DEFAULT_WHACK_SETTINGS): number {
  return tuningOf(settings.level).lives;
}

/** 按难度档位和当前得分算出本轮节奏；默认普通档保持原来的数值 */
export function whackDifficulty(
  score: number,
  settings: WhackSettings = DEFAULT_WHACK_SETTINGS,
): WhackDifficulty {
  const tuning = tuningOf(settings.level);
  const hits = sanitizeWhackScore(score);
  const gapMs = Math.max(tuning.minGapMs, tuning.baseGapMs - hits * tuning.gapStepMs);
  let maxActive = tuning.startActive;
  if (hits >= tuning.threeAt) maxActive = Math.max(maxActive, 3);
  if (hits >= tuning.fourAt) maxActive = Math.max(maxActive, 4);
  if (tuning.fiveAt !== null && hits >= tuning.fiveAt) maxActive = Math.max(maxActive, 5);
  return {
    visibleMs: tuning.visibleMs,
    gapMs,
    maxActive,
    speed: Math.min(2, Math.round((tuning.baseGapMs / gapMs) * 100) / 100),
  };
}

export function sanitizeWhackSettings(raw: unknown): WhackSettings {
  const fallback = { ...DEFAULT_WHACK_SETTINGS };
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as { level?: unknown; lureChance?: unknown };
  const level =
    typeof obj.level === 'string' && LEVEL_IDS.has(obj.level as WhackLevel)
      ? (obj.level as WhackLevel)
      : fallback.level;
  const rawChance = typeof obj.lureChance === 'number' ? obj.lureChance : Number.NaN;
  const lureChance =
    Number.isFinite(rawChance) && rawChance >= 0 && rawChance <= 1
      ? rawChance
      : fallback.lureChance;
  return { level, lureChance };
}

export function parseWhackSettings(raw: string | null): WhackSettings {
  if (!raw) return { ...DEFAULT_WHACK_SETTINGS };
  try {
    return sanitizeWhackSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_WHACK_SETTINGS };
  }
}

export function readWhackSettings(): WhackSettings {
  try {
    return parseWhackSettings(localStorage.getItem(WHACK_SETTINGS_KEY));
  } catch {
    return { ...DEFAULT_WHACK_SETTINGS };
  }
}

export function writeWhackSettings(next: WhackSettings): WhackSettings {
  const value = sanitizeWhackSettings(next);
  try {
    localStorage.setItem(WHACK_SETTINGS_KEY, JSON.stringify(value));
  } catch {
    /* 写不进去就只在本次会话里生效 */
  }
  return value;
}

/** 在没被占用的格子里随机挑一个；尽量不连续落在上一次冒出的格子 */
export function pickWhackHole(
  total: number,
  occupied: readonly number[] = [],
  previous: number | null = null,
  random: () => number = Math.random,
): number {
  const count = Number.isFinite(total) ? Math.floor(total) : 0;
  if (count <= 0) return -1;
  const used = new Set(occupied);
  const pool: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (!used.has(i)) pool.push(i);
  }
  if (pool.length === 0) return -1;
  if (previous !== null && pool.length > 1) {
    const withoutPrevious = pool.filter((hole) => hole !== previous);
    if (withoutPrevious.length > 0) {
      const index = Math.floor(clampRandom(random()) * withoutPrevious.length);
      return withoutPrevious[Math.min(withoutPrevious.length - 1, Math.max(0, index))];
    }
  }
  const index = Math.floor(clampRandom(random()) * pool.length);
  return pool[Math.min(pool.length - 1, Math.max(0, index))];
}

export function sanitizeWhackScore(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

export function parseWhackBest(raw: string | null): number {
  if (!raw) return 0;
  return sanitizeWhackScore(raw);
}

export function nextWhackBest(score: number, best: number): number {
  return Math.max(sanitizeWhackScore(score), sanitizeWhackScore(best));
}

/** 点错空格扣一次机会，最低为 0 */
export function nextWhackLives(lives: number): number {
  const current = Number.isFinite(lives) ? Math.floor(lives) : 0;
  return Math.max(0, current - 1);
}

export function readWhackBest(): number {
  try {
    return parseWhackBest(localStorage.getItem(BEST_KEY));
  } catch {
    return 0;
  }
}

export function writeWhackBest(score: number): number {
  const value = sanitizeWhackScore(score);
  try {
    localStorage.setItem(BEST_KEY, String(value));
  } catch {
    /* 写不进去就只在本次会话里生效 */
  }
  return value;
}

/** 番茄小游戏音效默认开启，只有明确存过 off 才静音 */
export function readWhackSound(): boolean {
  try {
    return localStorage.getItem(WHACK_SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeWhackSound(on: boolean): void {
  try {
    localStorage.setItem(WHACK_SOUND_KEY, on ? 'on' : 'off');
  } catch {
    /* 写不进去就只在本次会话里生效 */
  }
}
