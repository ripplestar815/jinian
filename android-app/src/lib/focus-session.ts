/** 专注计时运行会话的本地持久化与防重复记账（纯数据逻辑，可注入 storage 测试） */

export const FOCUS_SESSION_KEY = 'quick-do-focus-session';
export const FOCUS_DONE_SESSIONS_KEY = 'quick-do-focus-done-sessions';
export const FOCUS_KEEP_SCREEN_KEY = 'quick-do-focus-keep-screen-on';
/** 超过 24 小时没更新的残留会话直接丢弃，避免隔天突然补弹一轮旧提醒 */
export const FOCUS_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const DONE_LIST_LIMIT = 30;
const MAX_TOTAL_SECONDS = 4 * 60 * 60;

export type FocusSessionMode = 'focus' | 'rest';
export type FocusSessionStatus = 'running' | 'paused';

export interface FocusTimerSession {
  id: string;
  mode: FocusSessionMode;
  status: FocusSessionStatus;
  /** running 时为预计结束的毫秒时间戳；paused 时为 null */
  endAt: number | null;
  remainingSeconds: number;
  totalSeconds: number;
  /** 本轮对应的专注分钟数，补记番茄账时用它而不是当前预设 */
  plannedMinutes: number;
  updatedAt: number;
}

export interface FocusTimerEndNotification {
  at: number;
  title: string;
  content: string;
}

export interface FocusSessionStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStore(): FocusSessionStore | null {
  try {
    if (typeof globalThis.localStorage === 'undefined') return null;
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function sanitizeFocusSession(value: unknown, now: number = Date.now()): FocusTimerSession | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Partial<FocusTimerSession>;
  if (typeof row.id !== 'string' || row.id.length === 0 || row.id.length > 80) return null;
  if (row.mode !== 'focus' && row.mode !== 'rest') return null;
  if (row.status !== 'running' && row.status !== 'paused') return null;
  if (!isFiniteNumber(row.totalSeconds) || row.totalSeconds < 60 || row.totalSeconds > MAX_TOTAL_SECONDS) return null;
  if (!isFiniteNumber(row.plannedMinutes) || row.plannedMinutes < 1 || row.plannedMinutes > 240) return null;
  if (!isFiniteNumber(row.remainingSeconds) || row.remainingSeconds < 0 || row.remainingSeconds > MAX_TOTAL_SECONDS) return null;
  if (!isFiniteNumber(row.updatedAt) || now - row.updatedAt > FOCUS_SESSION_MAX_AGE_MS) return null;
  if (row.status === 'running' && (!isFiniteNumber(row.endAt) || !Number.isFinite(new Date(row.endAt).getTime()))) {
    return null;
  }
  if (row.status === 'paused' && row.endAt !== null && row.endAt !== undefined) {
    return {
      id: row.id,
      mode: row.mode,
      status: 'paused',
      endAt: null,
      remainingSeconds: Math.round(row.remainingSeconds),
      totalSeconds: Math.round(row.totalSeconds),
      plannedMinutes: Math.round(row.plannedMinutes),
      updatedAt: row.updatedAt,
    };
  }
  return {
    id: row.id,
    mode: row.mode,
    status: row.status,
    endAt: row.status === 'running' ? (row.endAt as number) : null,
    remainingSeconds: Math.round(row.remainingSeconds),
    totalSeconds: Math.round(row.totalSeconds),
    plannedMinutes: Math.round(row.plannedMinutes),
    updatedAt: row.updatedAt,
  };
}

export function newFocusSessionId(now: number = Date.now(), random: number = Math.random()): string {
  const r = Math.floor(Math.abs(random) * 1_000_000_000).toString(36);
  return `fs-${Math.max(0, Math.round(now)).toString(36)}-${r}`;
}

export function createRunningSession(input: {
  id?: string;
  mode: FocusSessionMode;
  seconds: number;
  totalSeconds: number;
  plannedMinutes: number;
  now?: number;
}): FocusTimerSession {
  const now = input.now ?? Date.now();
  const seconds = Math.max(0, Math.round(input.seconds));
  return {
    id: input.id ?? newFocusSessionId(now),
    mode: input.mode,
    status: 'running',
    endAt: now + seconds * 1000,
    remainingSeconds: seconds,
    totalSeconds: Math.round(input.totalSeconds),
    plannedMinutes: Math.round(input.plannedMinutes),
    updatedAt: now,
  };
}

export function createPausedSession(
  prev: FocusTimerSession | null,
  input: {
    mode: FocusSessionMode;
    remainingSeconds: number;
    totalSeconds: number;
    plannedMinutes: number;
    now?: number;
  },
): FocusTimerSession {
  const now = input.now ?? Date.now();
  const sameRound =
    prev !== null && prev.mode === input.mode && prev.totalSeconds === Math.round(input.totalSeconds);
  return {
    id: sameRound && prev ? prev.id : newFocusSessionId(now),
    mode: input.mode,
    status: 'paused',
    endAt: null,
    remainingSeconds: Math.max(0, Math.round(input.remainingSeconds)),
    totalSeconds: Math.round(input.totalSeconds),
    plannedMinutes: Math.round(input.plannedMinutes),
    updatedAt: now,
  };
}

export function remainingSecondsFor(session: FocusTimerSession, now: number = Date.now()): number {
  if (session.status === 'running' && session.endAt !== null) {
    return Math.max(0, Math.ceil((session.endAt - now) / 1000));
  }
  return Math.max(0, Math.round(session.remainingSeconds));
}

export function readFocusSession(
  now: number = Date.now(),
  store: FocusSessionStore | null = defaultStore(),
): FocusTimerSession | null {
  if (!store) return null;
  try {
    const raw = store.getItem(FOCUS_SESSION_KEY);
    if (!raw) return null;
    return sanitizeFocusSession(JSON.parse(raw) as unknown, now);
  } catch {
    return null;
  }
}

export function writeFocusSession(
  session: FocusTimerSession,
  store: FocusSessionStore | null = defaultStore(),
): void {
  if (!store) return;
  try {
    store.setItem(FOCUS_SESSION_KEY, JSON.stringify(session));
  } catch {
    /* 存储满或受限时静默降级为内存计时 */
  }
}

export function clearFocusSession(store: FocusSessionStore | null = defaultStore()): void {
  if (!store) return;
  try {
    store.removeItem(FOCUS_SESSION_KEY);
  } catch {
    /* 忽略 */
  }
}

/**
 * 原子地把某一轮会话标记为「已记过账」：第一次返回 true，之后（含进程重启后再读）返回 false。
 * 防止 interval 触发、重载恢复、切回前台补 tick 三条路径把同一轮番茄重复计入今日统计。
 */
export function markFocusSessionDone(
  sessionId: string,
  store: FocusSessionStore | null = defaultStore(),
): boolean {
  if (!sessionId || !store) return !sessionId ? false : true;
  try {
    let list: string[] = [];
    const raw = store.getItem(FOCUS_DONE_SESSIONS_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed.filter((item): item is string => typeof item === 'string');
    }
    if (list.includes(sessionId)) return false;
    list.push(sessionId);
    store.setItem(FOCUS_DONE_SESSIONS_KEY, JSON.stringify(list.slice(-DONE_LIST_LIMIT)));
    return true;
  } catch {
    // 极端情况下读写异常：退化为「本进程只触发一次」（内存层已有防抖）
    return true;
  }
}

export function focusTimerEndNotification(
  session: FocusTimerSession | null,
  now: number = Date.now(),
): FocusTimerEndNotification | null {
  if (!session || session.status !== 'running' || session.endAt === null) return null;
  if (session.endAt <= now + 500) return null;
  if (session.mode === 'focus') {
    return {
      at: session.endAt,
      title: '专注完成，喝口水吧',
      content: `这一轮 ${session.plannedMinutes} 分钟专注结束了，点这里回来休息`,
    };
  }
  return {
    at: session.endAt,
    title: '休息结束啦',
    content: '休息好了，点这里开始下一轮专注',
  };
}

/**
 * 补记番茄归属日期：运行中的专注会话按计划结束时间 endAt 所在本地自然日算，
 * 避免跨天恢复（如昨晚 23:00 的 25 分钟专注今早才打开 App）被记到当前 today。
 */
export function focusSessionCreditDay(
  session: FocusTimerSession | null,
  fallbackDay: string,
): string {
  if (!session || session.mode !== 'focus' || session.endAt === null) return fallbackDay;
  const d = new Date(session.endAt);
  if (!Number.isFinite(d.getTime())) return fallbackDay;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function readFocusKeepScreenOn(store: FocusSessionStore | null = defaultStore()): boolean {
  if (!store) return true;
  try {
    const raw = store.getItem(FOCUS_KEEP_SCREEN_KEY);
    return raw !== '0' && raw !== 'false';
  } catch {
    return true;
  }
}

export function writeFocusKeepScreenOn(
  value: boolean,
  store: FocusSessionStore | null = defaultStore(),
): void {
  if (!store) return;
  try {
    store.setItem(FOCUS_KEEP_SCREEN_KEY, value ? '1' : '0');
  } catch {
    /* 忽略 */
  }
}
