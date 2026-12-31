import { frequencyOfMidi, midiOfScaleDegree } from './instrument.ts';

/** 五周方格上的小乐谱：每行是方格音级 0–10（C4–F5）；第一行是概览里的随机暗号 */
export interface MelodySong {
  id: string;
  title: string;
  lines: readonly (readonly number[])[];
}

/** 从设置页乐谱列表跳到概览演奏时传递的请求 */
export interface MelodyPlayRequest {
  id: string;
  nonce: number;
}

/** 从设置页或小猫菜单跳到概览解谱时传递的请求 */
export interface MelodyHintRequest {
  songId: string;
  nonce: number;
}

/** 都是公版传统旋律，且完全落在 C4–F5、没有升降音 */
export const MELODY_SONGS: readonly MelodySong[] = [
  {
    id: 'two-tigers',
    title: '两只老虎',
    lines: [
      [0, 1, 2, 0],
      [0, 1, 2, 0],
      [2, 3, 4, 2, 3, 4],
      [4, 5, 4, 3, 2, 0, 0, 4, 0],
    ],
  },
  {
    id: 'twinkle',
    title: '小星星',
    lines: [
      [0, 0, 4, 4, 5, 5, 4],
      [3, 3, 2, 2, 1, 1, 0],
      [4, 4, 3, 3, 2, 2, 1],
      [3, 3, 2, 2, 1, 1, 0],
    ],
  },
  {
    id: 'ode-to-joy',
    title: '欢乐颂',
    lines: [
      [2, 2, 3, 4, 4, 3, 2, 1],
      [0, 0, 1, 2, 2, 1, 1],
      [2, 2, 3, 4, 4, 3, 2, 1],
      [0, 0, 1, 2, 1, 0, 0],
    ],
  },
  {
    id: 'london-bridge',
    title: '伦敦桥',
    lines: [
      [4, 5, 4, 3, 2, 3, 4],
      [1, 2, 3, 2, 3, 4],
      [4, 5, 4, 3, 2, 3, 4],
    ],
  },
  {
    id: 'mary-lamb',
    title: '玛丽有只小羊羔',
    lines: [
      [2, 1, 0, 1, 2, 2, 2],
      [2, 1, 0, 1, 2, 2, 2],
      [1, 1, 2, 1, 0],
    ],
  },
  {
    id: 'farewell',
    title: '送别',
    lines: [
      [4, 2, 4, 7, 5, 7, 4],
      [4, 7, 8, 9, 8, 7, 5],
      [7, 5, 7, 4],
    ],
  },
  {
    id: 'canon',
    title: '卡农',
    lines: [
      [9, 8, 7, 6, 5, 4, 5, 6],
      [7, 6, 5, 4, 3, 2, 3, 1],
      [0, 2, 4, 3, 2, 0, 2, 1],
      [0, 5, 0, 4, 3, 5, 4, 3],
    ],
  },
  {
    id: 'nocturne',
    title: '肖邦夜曲',
    // 简化主旋律：原谱 #4 在方格上按 4 记
    lines: [
      [4, 2, 2, 4, 3, 2, 1, 0],
      [1, 2, 4, 5, 4, 2, 1],
    ],
  },
  {
    id: 'silent-night',
    title: '平安夜',
    lines: [
      [4, 5, 4, 2, 4, 5, 4, 2],
      [8, 8, 6, 7, 7, 4],
      [5, 5, 7, 6, 5, 4, 5, 4, 2],
      [5, 5, 7, 6, 5, 4, 5, 4, 2],
    ],
  },
  {
    id: 'jasmine',
    title: '茉莉花',
    lines: [
      [2, 1, 2, 4, 5, 4, 7, 5],
      [4, 2, 4, 5, 7, 8, 9, 8, 7, 5, 7, 4],
    ],
  },
  {
    id: 'auld-lang-syne',
    title: '友谊地久天长',
    lines: [
      [0, 3, 3, 3, 5, 4, 3, 4, 5],
      [3, 3, 5, 7, 8, 8, 7, 5, 5, 3],
      [4, 3, 4, 5, 3, 1, 1, 0, 3],
    ],
  },
  {
    id: 'jingle-bells',
    title: '铃儿响叮当',
    lines: [
      [2, 2, 2, 2, 2, 2],
      [2, 4, 7, 8, 9],
      [10, 10, 10, 10, 10, 9, 9, 9],
      [8, 8, 9, 8, 4],
    ],
  },
  {
    id: 'brahms-lullaby',
    title: '摇篮曲',
    lines: [
      [2, 4, 4, 2, 2, 4, 2, 4],
      [7, 6, 5, 5, 4, 1, 2, 3, 1, 1, 2],
      [3, 1, 3, 6, 5, 4, 6, 7, 0, 0],
    ],
  },
];

const SONG_IDS = new Set(MELODY_SONGS.map((song) => song.id));

/** 连续两下之间超过这个时长就重新开始记录 */
export const MELODY_GAP_MS = 3200;
/** 每次打开概览时，小乐谱出现的概率 */
export const MELODY_HINT_CHANCE = 0.1;
export const MELODY_UNLOCKED_KEY = 'quick-do:melody-unlocked';
export const CUSTOM_MELODIES_KEY = 'quick-do:custom-melodies';

/** 音级换成简谱数字 1–7（同一音不同八度算同一数字） */
export function melodyDigit(degree: number): number {
  const safe = Math.max(0, Math.floor(degree));
  return (safe % 7) + 1;
}

export function lineDigits(line: readonly number[]): number[] {
  return line.map(melodyDigit);
}

/** 音级换成带八度标记的简谱：0–6 → 1–7，7–10 → 1′–4′ */
export function degreeLabel(degree: number): string {
  const safe = Math.max(0, Math.floor(degree));
  const digit = (safe % 7) + 1;
  return safe >= 7 ? `${digit}′` : String(digit);
}

export function lineHint(line: readonly number[]): string {
  return line.map(degreeLabel).join(' ');
}

export function melodyHint(song: MelodySong): string {
  return lineHint(song.lines[0] ?? []);
}

export function linePitchClasses(line: readonly number[]): number[] {
  return line.map((degree) => ((Math.floor(degree) % 7) + 7) % 7);
}

export function melodyPitchClasses(song: MelodySong): number[] {
  return linePitchClasses(song.lines[0] ?? []);
}

export function lineFrequencies(line: readonly number[]): number[] {
  return line.map((degree) => frequencyOfMidi(midiOfScaleDegree(degree)));
}

/** 整首乐谱按行拼接后的音高，用于首次解锁时演奏更长的乐章片段 */
export function melodyFrequencies(song: MelodySong): number[] {
  return song.lines.flatMap((line) => lineFrequencies(line));
}

export function melodyNoteCount(song: MelodySong): number {
  return song.lines.reduce((sum, line) => sum + line.length, 0);
}

export function melodyById(
  id: string | null | undefined,
  custom: readonly MelodySong[] = [],
): MelodySong | null {
  if (!id) return null;
  return (
    MELODY_SONGS.find((song) => song.id === id) ??
    custom.find((song) => song.id === id) ??
    null
  );
}

/** 玩家自建乐谱：只存本机，不随预置曲目发布 */
export function createCustomMelodyId(): string {
  return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function parseCustomMelodies(raw: string | null): MelodySong[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: MelodySong[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as { id?: unknown; title?: unknown; lines?: unknown };
      if (typeof obj.id !== 'string' || !obj.id.startsWith('custom-')) continue;
      if (result.some((song) => song.id === obj.id)) continue;
      const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 24) : '';
      if (!title || !Array.isArray(obj.lines)) continue;
      const lines: number[][] = [];
      for (const rawLine of obj.lines) {
        if (!Array.isArray(rawLine)) continue;
        const line: number[] = [];
        for (const degree of rawLine) {
          if (
            typeof degree === 'number' &&
            Number.isInteger(degree) &&
            degree >= 0 &&
            degree <= 10
          ) {
            line.push(degree);
          }
          if (line.length >= 64) break;
        }
        if (line.length > 0) lines.push(line);
        if (lines.length >= 8) break;
      }
      if (lines.length === 0) continue;
      result.push({ id: obj.id, title, lines });
      if (result.length >= 40) break;
    }
    return result;
  } catch {
    return [];
  }
}

export function readCustomMelodies(): MelodySong[] {
  try {
    return parseCustomMelodies(localStorage.getItem(CUSTOM_MELODIES_KEY));
  } catch {
    return [];
  }
}

export function readUnlockedMelodies(): string[] {
  try {
    return parseUnlockedMelodies(localStorage.getItem(MELODY_UNLOCKED_KEY));
  } catch {
    return [];
  }
}

export function writeUnlockedMelodies(ids: readonly string[]): void {
  const cleaned = Array.from(new Set(ids.filter((id) => SONG_IDS.has(id))));
  try {
    localStorage.setItem(MELODY_UNLOCKED_KEY, JSON.stringify(cleaned));
  } catch {
    /* 写不进去就只在本次会话里生效 */
  }
}

export function writeCustomMelodies(songs: readonly MelodySong[]): void {
  try {
    localStorage.setItem(CUSTOM_MELODIES_KEY, JSON.stringify(songs));
  } catch {
    /* 写不进去就只在本次会话里生效 */
  }
}

function endsWith(sequence: readonly number[], target: readonly number[]): boolean {
  if (sequence.length < target.length) return false;
  const offset = sequence.length - target.length;
  for (let i = 0; i < target.length; i += 1) {
    if (sequence[offset + i] !== target[i]) return false;
  }
  return true;
}

function prefixLength(sequence: readonly number[], target: readonly number[]): number {
  const limit = Math.min(sequence.length, target.length);
  let matched = 0;
  while (matched < limit && sequence[matched] === target[matched]) matched += 1;
  return matched;
}

export interface MelodyPushResult {
  buffer: number[];
  matched: boolean;
}

/**
 * 把刚敲下的音名（音级对 7 取模）推进缓冲。
 * 命中后清空缓冲；没命中就只保留「能当作目标开头」的最长后缀，错音自动回退。
 */
export function pushMelodyNote(
  buffer: readonly number[],
  pitchClass: number,
  target: readonly number[],
): MelodyPushResult {
  if (target.length === 0) return { buffer: [], matched: false };
  const next = [...buffer, pitchClass];
  if (endsWith(next, target)) return { buffer: [], matched: true };

  const maxKeep = Math.min(next.length, target.length - 1);
  let keep = 0;
  for (let len = maxKeep; len > 0; len -= 1) {
    if (prefixLength(next.slice(next.length - len), target) === len) {
      keep = len;
      break;
    }
  }
  return { buffer: next.slice(next.length - keep), matched: false };
}

/** 按日期稳定地选一首当天的乐谱，不用随机数，刷新后不跳 */
export function melodyIndexForDate(date: string, count: number = MELODY_SONGS.length): number {
  if (count <= 0) return 0;
  let hash = 0;
  for (let i = 0; i < date.length; i += 1) {
    hash = (hash * 31 + date.charCodeAt(i)) >>> 0;
  }
  return hash % count;
}

export function shouldShowMelodyHint(
  randomValue: number,
  chance: number = MELODY_HINT_CHANCE,
): boolean {
  const safeChance = Number.isFinite(chance) ? Math.min(1, Math.max(0, chance)) : MELODY_HINT_CHANCE;
  return Number.isFinite(randomValue) && randomValue >= 0 && randomValue < safeChance;
}

/** 还没解锁的曲目；概览随机暗号和“换一首”只在它们里挑 */
export function lockedMelodies(unlocked: readonly string[]): MelodySong[] {
  return MELODY_SONGS.filter((song) => !unlocked.includes(song.id));
}

export function parseUnlockedMelodies(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && SONG_IDS.has(item) && !result.includes(item)) {
        result.push(item);
      }
    }
    return result;
  } catch {
    return [];
  }
}

export function addUnlockedMelody(ids: readonly string[], id: string): string[] {
  if (!SONG_IDS.has(id) || ids.includes(id)) return [...ids];
  return [...ids, id];
}

/** 从还没解锁的曲目里按随机值挑一首；全部解锁时返回 null */
export function pickLockedMelody(
  unlocked: readonly string[],
  randomValue: number,
): MelodySong | null {
  const locked = lockedMelodies(unlocked);
  if (locked.length === 0) return null;
  const safe = Number.isFinite(randomValue)
    ? Math.min(1 - Number.EPSILON, Math.max(0, randomValue))
    : 0;
  return locked[Math.floor(safe * locked.length)] ?? locked[0];
}
