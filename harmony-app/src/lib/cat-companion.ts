/**
 * 小猫专注陪伴挂件：只存本机的显示偏好、停靠边（左/右/底）、对应停靠比例、
 * 互动音效开关、累计专注次数、已解锁配饰，以及挂件状态机
 * （peek-side / idle / bored / daze / sleep / blanket / stretch / shy / tea / eat /
 * whack / victory / melody / pet / timer / focus / read / typing / garden / hero /
 * question / cheer / flower / flag / party / drag）。
 *
 * 不接云端、不改 IndexedDB；localStorage 只存一个小 JSON，随备份导出与恢复。
 */

import { useCallback, useEffect, useState } from 'react';

export type CatState =
  | 'idle'
  | 'bored'
  | 'daze'
  | 'sleep'
  | 'blanket'
  | 'stretch'
  | 'shy'
  | 'tea'
  | 'eat'
  | 'whack'
  | 'victory'
  | 'melody'
  | 'pet'
  | 'timer'
  | 'focus'
  | 'read'
  | 'typing'
  | 'garden'
  | 'hero'
  | 'question'
  | 'cheer'
  | 'flower'
  | 'flag'
  | 'party'
  | 'drag'
  | 'peek-side';

export type CatEdge = 'left' | 'right' | 'bottom';
export type CatSide = 'left' | 'right';
export type CatAccessory = 'party';

export const CAT_STATES: readonly CatState[] = [
  'peek-side',
  'idle',
  'bored',
  'daze',
  'sleep',
  'blanket',
  'stretch',
  'shy',
  'tea',
  'eat',
  'whack',
  'victory',
  'melody',
  'pet',
  'timer',
  'focus',
  'read',
  'typing',
  'garden',
  'hero',
  'question',
  'cheer',
  'flower',
  'flag',
  'party',
  'drag',
];

export const CAT_STORAGE_KEY = 'quick-do-cat-companion';

/** 兼容历史配饰解锁记录；当前 party 作为每次完成专注的反馈 */
export const CAT_PARTY_MILESTONE = 5;

export const CAT_DOUBLE_TAP_MS = 350;
/** 比系统长按（约 500ms）略短，避免原生上下文菜单先打断 */
export const CAT_LONG_PRESS_MS = 480;
export const CAT_PET_MS = 1200;
/** 连续单点（间隔超过双击阈值但不超过该值）切到害羞形态 */
export const CAT_PET_STREAK_MS = 2500;
/** 专注完成后先亮 1.4 秒送花，再进 party 庆祝 */
export const CAT_CHEER_MS = 1400;
export const CAT_PARTY_MS = 2600;
/** 刚打开 / 重新显示时伸懒腰的问候时长 */
export const CAT_GREETING_MS = 2200;
/** 计时牌停留在页面上无人开始时自动收起 */
export const CAT_TIMER_IDLE_MS = 10000;
/** 无操作 18 秒先无聊，38 秒仰躺放空，60 秒后打盹 */
export const CAT_BORED_AFTER_MS = 18000;
export const CAT_DAZE_AFTER_MS = 38000;
export const CAT_SLEEP_AFTER_MS = 60000;
/** 专注进行中：每 60 秒一个循环，前 55 秒按序轮换专注形态，最后 5 秒摇旗 flag 加油 */
export const CAT_FOCUS_FLAG_PERIOD_MS = 60000;
export const CAT_FOCUS_FLAG_FROM_MS = 55000;
export const CAT_FOCUS_FORMS: readonly CatState[] = [
  'focus',
  'read',
  'typing',
  'garden',
  'hero',
];
/** 休息计时中：每 20 秒在热茶 tea 与吃番茄 eat 之间切换 */
export const CAT_REST_CYCLE_MS = 20000;
export const CAT_REST_FORMS: readonly CatState[] = ['tea', 'eat'];
/** 松手时距底部停靠基线小于该距离，或中心点落在屏幕底部 20% 区域，吸附到底边 */
export const CAT_BOTTOM_SNAP_PX = 90;
export const CAT_BOTTOM_SNAP_RATIO = 0.2;

export interface CatCompanionData {
  /** 挂件显示开关：长按菜单「暂时隐藏」或设置页开关 */
  enabled: boolean;
  /** 停靠边：拖动松手后按落点决定左 / 右 / 底 */
  edge: CatEdge;
  /** left / right 停靠的纵向比例：0 顶部安全区，1 底部（BottomNav / 安全区上方） */
  yRatio: number;
  /** bottom 停靠的横向比例：0 横向轨道最左，1 最右（避开 NavRail 与屏幕边缘） */
  xRatio: number;
  /** 小猫互动音效开关，默认关闭；与设置页、长按菜单共用 */
  catSoundEnabled: boolean;
  /** 累计完成的专注次数 */
  focusCount: number;
  /** 已解锁配饰：达到里程碑阈值后出现 party */
  unlockedAccessories: CatAccessory[];
}

export const DEFAULT_CAT_COMPANION: CatCompanionData = {
  enabled: true,
  edge: 'right',
  yRatio: 1,
  xRatio: 0.5,
  catSoundEnabled: false,
  focusCount: 0,
  unlockedAccessories: [],
};

function cloneDefault(): CatCompanionData {
  return { ...DEFAULT_CAT_COMPANION, unlockedAccessories: [] };
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** 按累计次数算应解锁的配饰（纯函数，便于测试与历史数据自愈） */
export function accessoriesForFocusCount(focusCount: number): CatAccessory[] {
  return focusCount >= CAT_PARTY_MILESTONE ? ['party'] : [];
}

export function isCatPartyMilestone(focusCount: number): boolean {
  return focusCount > 0 && focusCount % CAT_PARTY_MILESTONE === 0;
}

/** yRatio 合法范围 0~1；缺失 / 非数字回退到默认值（贴底） */
export function clampCatYRatio(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_CAT_COMPANION.yRatio;
  }
  return Math.min(1, Math.max(0, value));
}

/** xRatio 合法范围 0~1；缺失 / 非数字回退到默认值（居中） */
export function clampCatXRatio(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_CAT_COMPANION.xRatio;
  }
  return Math.min(1, Math.max(0, value));
}

function isCatEdge(value: unknown): value is CatEdge {
  return value === 'left' || value === 'right' || value === 'bottom';
}

/** 夜间时段（22:00–06:00）打盹时盖小被子；深色主题也由调用方传入触发 */
export function isNightHour(hour: number): boolean {
  return Number.isFinite(hour) && (hour >= 22 || hour < 6);
}

/** 松手吸附：按小猫中心点在应用宽度中线的左侧还是右侧决定贴边方向 */
export function snapCatSide(centerX: number, width: number): CatSide {
  if (!Number.isFinite(centerX) || !Number.isFinite(width) || width <= 0) {
    return 'right';
  }
  return centerX < width / 2 ? 'left' : 'right';
}

export interface CatSnapInput {
  centerX: number;
  centerY: number;
  appWidth: number;
  appHeight: number;
  /** 底部停靠基线在 app 坐标系中的 y：BottomNav 上沿，或平板视口底部安全区上沿 */
  bottomLimit: number;
}

/**
 * 三边吸附判定：先看小猫中心是否贴近底部安全边缘（< 90px）或落在屏幕底部 20% 区域，
 * 是则吸到底边；否则按中心在屏幕左 / 右半边吸附到左 / 右边。
 */
export function snapCatEdge(input: CatSnapInput): CatEdge {
  const { centerX, centerY, appWidth, appHeight, bottomLimit } = input;
  if (
    !Number.isFinite(centerX) ||
    !Number.isFinite(centerY) ||
    !Number.isFinite(appWidth) ||
    !Number.isFinite(appHeight) ||
    !Number.isFinite(bottomLimit) ||
    appWidth <= 0 ||
    appHeight <= 0
  ) {
    return 'right';
  }
  if (
    bottomLimit - centerY <= CAT_BOTTOM_SNAP_PX ||
    centerY >= appHeight * (1 - CAT_BOTTOM_SNAP_RATIO)
  ) {
    return 'bottom';
  }
  return snapCatSide(centerX, appWidth);
}

/** 把纵向像素位置钳制在 [minTop, maxTop]（自动兼容两项颠倒） */
export function clampCatTop(top: number, minTop: number, maxTop: number): number {
  const low = Math.min(minTop, maxTop);
  const high = Math.max(minTop, maxTop);
  if (!Number.isFinite(top)) return low;
  return Math.min(high, Math.max(low, top));
}

/** 把持久化的 yRatio 换算成当前窗口里的纵向像素位置 */
export function catTopForYRatio(yRatio: number, minTop: number, maxTop: number): number {
  const low = Math.min(minTop, maxTop);
  const high = Math.max(minTop, maxTop);
  return low + (high - low) * clampCatYRatio(yRatio);
}

/** 松手时把纵向像素位置换算成 0~1 的 yRatio（先钳制到安全区） */
export function catYRatioForTop(top: number, minTop: number, maxTop: number): number {
  const low = Math.min(minTop, maxTop);
  const high = Math.max(minTop, maxTop);
  if (high <= low) return 0;
  const clamped = clampCatTop(top, low, high);
  return clampCatYRatio((clamped - low) / (high - low));
}

/** 把横向像素位置钳制在 [minLeft, maxLeft] */
export function clampCatLeft(left: number, minLeft: number, maxLeft: number): number {
  const low = Math.min(minLeft, maxLeft);
  const high = Math.max(minLeft, maxLeft);
  if (!Number.isFinite(left)) return low;
  return Math.min(high, Math.max(low, left));
}

/** 把持久化的 xRatio 换算成 bottom 停靠时的横向像素位置 */
export function catLeftForXRatio(xRatio: number, minLeft: number, maxLeft: number): number {
  const low = Math.min(minLeft, maxLeft);
  const high = Math.max(minLeft, maxLeft);
  return low + (high - low) * clampCatXRatio(xRatio);
}

/** 松手时把横向像素位置换算成 0~1 的 xRatio（先钳制到左右安全区） */
export function catXRatioForLeft(left: number, minLeft: number, maxLeft: number): number {
  const low = Math.min(minLeft, maxLeft);
  const high = Math.max(minLeft, maxLeft);
  if (high <= low) return 0;
  const clamped = clampCatLeft(left, low, high);
  return clampCatXRatio((clamped - low) / (high - low));
}

export function normalizeCatCompanion(input: unknown): CatCompanionData {
  const raw: Record<string, unknown> =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const enabled =
    typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_CAT_COMPANION.enabled;
  // 兼容第一阶段的 side 字段（left/right），新版本统一写 edge；xRatio 缺失时默认居中。
  // 新字段存在但非法时仍回退到合法的旧 side，避免混合存档丢掉停靠边。
  const edge: CatEdge = isCatEdge(raw.edge)
    ? raw.edge
    : isCatEdge(raw.side)
      ? raw.side
      : DEFAULT_CAT_COMPANION.edge;
  const yRatio = clampCatYRatio(raw.yRatio);
  const xRatio = clampCatXRatio(raw.xRatio);
  const catSoundEnabled =
    typeof raw.catSoundEnabled === 'boolean'
      ? raw.catSoundEnabled
      : DEFAULT_CAT_COMPANION.catSoundEnabled;
  const focusCount =
    typeof raw.focusCount === 'number' && Number.isFinite(raw.focusCount)
      ? Math.max(0, Math.floor(raw.focusCount))
      : 0;
  const stored: CatAccessory[] = Array.isArray(raw.unlockedAccessories)
    ? raw.unlockedAccessories.filter((value): value is CatAccessory => value === 'party')
    : [];
  const unlocked = Array.from(
    new Set<CatAccessory>([...stored, ...accessoriesForFocusCount(focusCount)]),
  );
  return {
    enabled,
    edge,
    yRatio,
    xRatio,
    catSoundEnabled,
    focusCount,
    unlockedAccessories: unlocked,
  };
}

export function parseCatCompanion(raw: string | null): CatCompanionData {
  if (!raw) return cloneDefault();
  try {
    return normalizeCatCompanion(JSON.parse(raw));
  } catch {
    return cloneDefault();
  }
}

export function readCatCompanion(): CatCompanionData {
  // 已经退回内存后备时必须优先读后备：否则旧存档会盖住本会话刚写入的计数/开关
  if (usingMemoryFallback && memoryFallback) return normalizeCatCompanion(memoryFallback);
  const store = getStorage();
  if (!store) return cloneDefault();
  try {
    const raw = store.getItem(CAT_STORAGE_KEY);
    if (raw !== null) return parseCatCompanion(raw);
    return cloneDefault();
  } catch {
    return cloneDefault();
  }
}

export function writeCatCompanion(data: CatCompanionData): void {
  const normalized = normalizeCatCompanion(data);
  const store = getStorage();
  if (!store) {
    memoryFallback = normalized;
    usingMemoryFallback = true;
    return;
  }
  try {
    store.setItem(CAT_STORAGE_KEY, JSON.stringify(normalized));
    usingMemoryFallback = false;
    memoryFallback = null;
  } catch {
    /* 隐私模式 / 配额写满：退回会话内后备，至少本次计数与开关不丢 */
    memoryFallback = normalized;
    usingMemoryFallback = true;
  }
}

/** 从备份恢复偏好与累计专注次数，并通知挂件/设置页刷新 */
export function restoreCatCompanion(input: unknown): void {
  const normalized = normalizeCatCompanion(input);
  writeCatCompanion(normalized);
  if (!normalized.enabled) dragActive = false;
  emit();
}

// ---------------------------------------------------------------------------
// 纯状态机：只描述事件如何切换表情，不做存储副作用
// ---------------------------------------------------------------------------

export type CatEvent =
  | 'drag-start'
  | 'drag-end'
  | 'tap'
  | 'pet-streak'
  | 'double-tap'
  | 'long-press'
  | 'pet-end'
  | 'timer-abandon'
  | 'focus-start'
  | 'focus-pause'
  | 'focus-complete'
  | 'rest-start'
  | 'rest-end'
  | 'party-start'
  | 'party-end'
  | 'menu-close'
  | 'bored'
  | 'daze'
  | 'whack-start'
  | 'whack-end'
  | 'melody-start'
  | 'melody-end'
  | 'idle-timeout'
  | 'wake';

const FOCUS_VISUAL_STATES: ReadonlySet<CatState> = new Set<CatState>([
  ...CAT_FOCUS_FORMS,
  'flag',
]);

/** 是否处于专注计时中的展示表情（轮换形态或 flag） */
export function isCatFocusState(state: CatState): boolean {
  return FOCUS_VISUAL_STATES.has(state);
}

export function nextCatState(current: CatState, event: CatEvent): CatState {
  switch (event) {
    case 'drag-start':
      return 'drag';
    case 'drag-end':
      return current === 'drag' ? 'peek-side' : current;
    case 'tap':
      return 'pet';
    case 'pet-streak':
      return 'shy';
    case 'double-tap':
      return 'timer';
    case 'long-press':
      return 'question';
    case 'pet-end':
      return current === 'pet' || current === 'shy' ? 'peek-side' : current;
    case 'timer-abandon':
      return current === 'timer' ? 'peek-side' : current;
    case 'focus-start':
      return 'focus';
    case 'focus-pause':
      return isCatFocusState(current) ? 'timer' : current;
    case 'focus-complete':
      return 'flower';
    case 'rest-start':
      return isCatFocusState(current) || current === 'timer' ? 'tea' : current;
    case 'rest-end':
      return current === 'timer' || current === 'tea' || current === 'eat'
        ? 'peek-side'
        : current;
    case 'party-start':
      return 'party';
    case 'party-end':
      return current === 'party' ? 'peek-side' : current;
    case 'menu-close':
      return current === 'question' ? 'peek-side' : current;
    case 'bored':
      return current === 'peek-side' || current === 'idle' ? 'bored' : current;
    case 'daze':
      return current === 'bored' || current === 'peek-side' || current === 'idle'
        ? 'daze'
        : current;
    case 'whack-start':
      return 'whack';
    case 'whack-end':
      return current === 'whack' || current === 'victory' ? 'peek-side' : current;
    case 'melody-start':
      return 'melody';
    case 'melody-end':
      return current === 'melody' ? 'peek-side' : current;
    case 'idle-timeout':
      return current === 'peek-side' ||
        current === 'idle' ||
        current === 'bored' ||
        current === 'daze'
        ? 'sleep'
        : current;
    case 'wake':
      return current === 'sleep' || current === 'blanket' ? 'peek-side' : current;
  }
}

/** 专注进行中：每 60 秒按序轮换 focus / read / typing / garden / hero，最后 5 秒 flag */
export function focusCompanionState(elapsedMs: number): CatState {
  const elapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  const phase = elapsed % CAT_FOCUS_FLAG_PERIOD_MS;
  if (phase >= CAT_FOCUS_FLAG_FROM_MS) return 'flag';
  const cycle = Math.floor(elapsed / CAT_FOCUS_FLAG_PERIOD_MS);
  return CAT_FOCUS_FORMS[cycle % CAT_FOCUS_FORMS.length] ?? 'focus';
}

/** 休息计时中：每 20 秒在 tea / eat 之间切换 */
export function restCompanionState(elapsedMs: number): CatState {
  const elapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  const cycle = Math.floor(elapsed / CAT_REST_CYCLE_MS);
  return CAT_REST_FORMS[cycle % CAT_REST_FORMS.length] ?? 'tea';
}

// ---------------------------------------------------------------------------
// 运行时状态（不持久化，重启回到停靠待机）与订阅
// ---------------------------------------------------------------------------

let runtimeState: CatState = 'peek-side';
let runtimeSequence = 0;
/** 是否有一轮专注正在计时（用于暂停/互动后回到正确的表情） */
let focusRunning = false;
/** 休息计时进行中（cheer 会持续到休息结束） */
let restRunning = false;
/** 打地鼠 / 演奏乐谱进行中：优先展示对应陪伴表情 */
let whackRunning = false;
let whackVictory = false;
let melodyRunning = false;
let focusElapsedMs = 0;
let restElapsedMs = 0;
/** 拖动覆盖层：指针未松开前保持 drag 表情，专注/休息只更新底层标志，松手再回到 baseState */
let dragActive = false;
/** localStorage 不可用或写失败时的会话内后备，避免计数与开关每次都回到默认值 */
let memoryFallback: CatCompanionData | null = null;
let usingMemoryFallback = false;

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function setRuntimeState(next: CatState, force = false): void {
  // 拖动中专注开始/完成、休息开始/暂停、party 开始等只更新标志，不覆盖被拎起的表情
  if (dragActive && next !== 'drag') return;
  if (!force && runtimeState === next) return;
  runtimeState = next;
  runtimeSequence += 1;
  emit();
}

function baseState(): CatState {
  if (whackRunning) return whackVictory ? 'victory' : 'whack';
  if (melodyRunning) return 'melody';
  if (focusRunning) return focusCompanionState(focusElapsedMs);
  if (restRunning) return restCompanionState(restElapsedMs);
  return 'peek-side';
}

export function subscribeCatCompanion(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export interface CatRuntime {
  state: CatState;
  /** 每次状态切换递增；相同表情被重复触发时也会变，便于重放动画 */
  sequence: number;
}

export interface CatCompanionSnapshot extends CatCompanionData, CatRuntime {}

export function catCompanionSnapshot(): CatCompanionSnapshot {
  return {
    ...readCatCompanion(),
    state: runtimeState,
    sequence: runtimeSequence,
  };
}

// ---------------------------------------------------------------------------
// 本地偏好动作
// ---------------------------------------------------------------------------

export function setCatEnabled(enabled: boolean): void {
  const current = readCatCompanion();
  if (current.enabled === enabled) return;
  writeCatCompanion({ ...current, enabled });
  if (!enabled) dragActive = false;
  setRuntimeState(enabled ? baseState() : 'idle', true);
}

export function setCatEdge(edge: CatEdge): void {
  if (!isCatEdge(edge)) return;
  const current = readCatCompanion();
  if (current.edge === edge) return;
  writeCatCompanion({ ...current, edge });
  emit();
}

export function setCatYRatio(yRatio: number): void {
  const current = readCatCompanion();
  const next = clampCatYRatio(yRatio);
  if (current.yRatio === next) return;
  writeCatCompanion({ ...current, yRatio: next });
  emit();
}

export function setCatXRatio(xRatio: number): void {
  const current = readCatCompanion();
  const next = clampCatXRatio(xRatio);
  if (current.xRatio === next) return;
  writeCatCompanion({ ...current, xRatio: next });
  emit();
}

export function setCatSoundEnabled(enabled: boolean): void {
  const current = readCatCompanion();
  const next = Boolean(enabled);
  if (current.catSoundEnabled === next) return;
  writeCatCompanion({ ...current, catSoundEnabled: next });
  emit();
}

export function toggleCatSound(): boolean {
  const next = !readCatCompanion().catSoundEnabled;
  setCatSoundEnabled(next);
  return next;
}

function persistCatDock(edge: CatEdge, ratio: number): boolean {
  if (!isCatEdge(edge)) return false;
  const current = readCatCompanion();
  if (edge === 'bottom') {
    const nextX = clampCatXRatio(ratio);
    if (current.edge === 'bottom' && current.xRatio === nextX) return false;
    writeCatCompanion({ ...current, edge, xRatio: nextX });
    return true;
  }
  const nextY = clampCatYRatio(ratio);
  if (current.edge === edge && current.yRatio === nextY) return false;
  writeCatCompanion({ ...current, edge, yRatio: nextY });
  return true;
}

/** 直接改停靠点（保留单次写盘，不改变运行时表情）；bottom 的 ratio 是 xRatio，其余是 yRatio */
export function setCatDock(edge: CatEdge, ratio: number): void {
  if (persistCatDock(edge, ratio)) emit();
}

// ---------------------------------------------------------------------------
// 挂件交互 / 专注联动动作
// ---------------------------------------------------------------------------

export interface CatFocusCompleteResult {
  data: CatCompanionData;
  /** 本次刚达到阈值、第一次解锁 party 配饰 */
  unlockedParty: boolean;
  /** 本次累计次数正好落在里程碑上（每 5 次） */
  milestone: boolean;
}

/** 完成一轮专注：本地专注次数 +1、保持配饰解锁记录，先切到送花 flower 再进 party 庆祝 */
export function recordCatFocusComplete(): CatFocusCompleteResult {
  const previous = readCatCompanion();
  const focusCount = previous.focusCount + 1;
  const unlockedAccessories = Array.from(
    new Set<CatAccessory>([
      ...previous.unlockedAccessories,
      ...accessoriesForFocusCount(focusCount),
    ]),
  );
  const data: CatCompanionData = { ...previous, focusCount, unlockedAccessories };
  writeCatCompanion(data);
  focusRunning = false;
  restRunning = false;
  restElapsedMs = 0;
  if (!dragActive) {
    runtimeState = 'flower';
    runtimeSequence += 1;
  }
  emit();
  return {
    data,
    unlockedParty:
      !previous.unlockedAccessories.includes('party') && unlockedAccessories.includes('party'),
    milestone: isCatPartyMilestone(focusCount),
  };
}

export function catTap(): void {
  setRuntimeState('pet', true);
}

/** 连续单点：同样按摸头计时回落，只换成害羞捂脸形态 */
export function catShy(): void {
  setRuntimeState('shy', true);
}

export function catPetEnd(): void {
  if (runtimeState === 'pet' || runtimeState === 'shy') setRuntimeState(baseState(), true);
}

/** 双击 / 菜单「开始专注」进入 FocusView 前的计时牌表情；专注/休息/小游戏/演奏中不打断 */
export function catArmTimer(): void {
  if (focusRunning || restRunning || whackRunning || melodyRunning) return;
  setRuntimeState('timer', true);
}

export function catTimerAbandon(): void {
  if (runtimeState === 'timer') setRuntimeState(baseState(), true);
}

export function catAsk(): void {
  setRuntimeState('question', true);
}

export function catCloseQuestion(): void {
  if (runtimeState === 'question') setRuntimeState(baseState(), true);
}

/** 刚打开 / 重新显示时的问候：伸懒腰 stretch，2.2 秒后回到停靠待机 */
export function catGreeting(): void {
  if (dragActive || focusRunning || restRunning || whackRunning || melodyRunning) return;
  if (runtimeState !== 'peek-side' && runtimeState !== 'idle') return;
  setRuntimeState('stretch', true);
}

export function catGreetingEnd(): void {
  if (runtimeState !== 'stretch') return;
  setRuntimeState(baseState(), true);
}

export function catBored(): void {
  if (focusRunning || restRunning || whackRunning || melodyRunning) return;
  if (runtimeState === 'peek-side' || runtimeState === 'idle') {
    setRuntimeState('bored', true);
  }
}

export function catDaze(): void {
  if (focusRunning || restRunning || whackRunning || melodyRunning) return;
  if (runtimeState === 'peek-side' || runtimeState === 'idle' || runtimeState === 'bored') {
    setRuntimeState('daze', true);
  }
}

/** 闲置打盹：夜间时段（22:00–06:00）或深色主题盖小被子 blanket，否则普通 sleep */
export function catSleep(nightMode = false): void {
  if (focusRunning || restRunning || whackRunning || melodyRunning) return;
  if (
    runtimeState === 'peek-side' ||
    runtimeState === 'idle' ||
    runtimeState === 'bored' ||
    runtimeState === 'daze'
  ) {
    setRuntimeState(nightMode ? 'blanket' : 'sleep', true);
  }
}

export function catWake(): void {
  if (runtimeState === 'sleep' || runtimeState === 'blanket') {
    setRuntimeState(baseState(), true);
  }
}

/** 开始拖动：切到被拎起表情（专注/休息的底层状态保留，松手后按 baseState 恢复） */
export function catDragStart(): void {
  if (dragActive) return;
  dragActive = true;
  setRuntimeState('drag', true);
}

/** 拖动被取消：不写位置，回到拖动前的底层表情 */
export function catDragEnd(): void {
  if (!dragActive && runtimeState !== 'drag') return;
  dragActive = false;
  setRuntimeState(baseState(), true);
}

/** 松手吸附：持久化停靠边与对应比例（bottom 存 xRatio，left/right 存 yRatio），并结束 drag 状态 */
export function catDrop(edge: CatEdge, ratio: number): void {
  const changed = persistCatDock(edge, ratio);
  const wasDragging = dragActive || runtimeState === 'drag';
  dragActive = false;
  if (wasDragging) {
    runtimeState = baseState();
    runtimeSequence += 1;
  }
  if (changed || wasDragging) emit();
}

export function catFocusStart(elapsedMs = 0): void {
  focusRunning = true;
  restRunning = false;
  restElapsedMs = 0;
  focusElapsedMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  if (whackRunning || melodyRunning) return;
  setRuntimeState(focusCompanionState(focusElapsedMs), true);
}

export function catFocusProgress(elapsedMs: number): void {
  focusElapsedMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  if (!focusRunning) return;
  if (whackRunning || melodyRunning) return;
  if (!isCatFocusState(runtimeState)) return;
  const next = focusCompanionState(focusElapsedMs);
  if (next !== runtimeState) setRuntimeState(next);
}

export function catFocusPause(): void {
  if (!focusRunning) return;
  focusRunning = false;
  if (whackRunning || melodyRunning) return;
  setRuntimeState('timer', true);
}

/**
 * 重置 / 离开专注页 / 跳过休息：结束专注相关表情回到停靠待机（拖动中不打断）。
 * keepCelebration 为 true 时保留正在播放的 cheer / flower / party，让庆祝计时器自然收尾。
 */
export function catFocusStop(keepCelebration = false): void {
  focusRunning = false;
  restRunning = false;
  restElapsedMs = 0;
  if (keepCelebration && isCatCelebrating()) return;
  if (
    isCatFocusState(runtimeState) ||
    runtimeState === 'timer' ||
    runtimeState === 'cheer' ||
    runtimeState === 'flower' ||
    runtimeState === 'party' ||
    runtimeState === 'pet' ||
    runtimeState === 'shy' ||
    runtimeState === 'question' ||
    runtimeState === 'victory' ||
    runtimeState === 'tea' ||
    runtimeState === 'eat'
  ) {
    setRuntimeState(baseState(), true);
  }
}

/** 是否正处在完成反馈表情（离开专注页时不打断，交给庆祝计时器收尾） */
export function isCatCelebrating(): boolean {
  return runtimeState === 'cheer' || runtimeState === 'flower' || runtimeState === 'party';
}

/** 离开专注页且计时未运行：收起专注相关表情，但保留 cheer / flower / party 庆祝直到计时器结束 */
export function catFocusLeave(): void {
  focusRunning = false;
  restRunning = false;
  restElapsedMs = 0;
  if (
    isCatFocusState(runtimeState) ||
    runtimeState === 'timer' ||
    runtimeState === 'pet' ||
    runtimeState === 'shy' ||
    runtimeState === 'question' ||
    runtimeState === 'victory' ||
    runtimeState === 'tea' ||
    runtimeState === 'eat'
  ) {
    setRuntimeState('peek-side', true);
  }
}

/** 休息计时：每 20 秒在热茶 tea / 吃番茄 eat 之间轮换 */
export function catRestStart(elapsedMs = 0): void {
  focusRunning = false;
  restRunning = true;
  restElapsedMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  if (whackRunning || melodyRunning || dragActive) return;
  if (runtimeState === 'party' || runtimeState === 'flower' || runtimeState === 'cheer') return;
  if (
    isCatFocusState(runtimeState) ||
    runtimeState === 'timer' ||
    runtimeState === 'peek-side' ||
    runtimeState === 'idle' ||
    runtimeState === 'bored' ||
    runtimeState === 'daze' ||
    runtimeState === 'sleep' ||
    runtimeState === 'blanket' ||
    runtimeState === 'stretch' ||
    runtimeState === 'tea' ||
    runtimeState === 'eat'
  ) {
    setRuntimeState(restCompanionState(restElapsedMs), true);
  }
}

export function catRestProgress(elapsedMs: number): void {
  restElapsedMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  if (!restRunning) return;
  if (whackRunning || melodyRunning || dragActive) return;
  if (runtimeState !== 'tea' && runtimeState !== 'eat') return;
  const next = restCompanionState(restElapsedMs);
  if (next !== runtimeState) setRuntimeState(next);
}

export function catRestPause(): void {
  restRunning = false;
  restElapsedMs = 0;
  if (runtimeState === 'tea' || runtimeState === 'eat') {
    setRuntimeState(baseState(), true);
  }
}

export function catRestEnd(): void {
  restRunning = false;
  restElapsedMs = 0;
  if (
    runtimeState === 'tea' ||
    runtimeState === 'eat' ||
    runtimeState === 'timer'
  ) {
    setRuntimeState(baseState(), true);
  }
}

/** 完成一条日程后的短暂 cheer 反馈，到点自然回落 */
export function catCheerStart(): void {
  if (dragActive) return;
  setRuntimeState('cheer', true);
}

export function catCheerEnd(): void {
  if (runtimeState === 'cheer') setRuntimeState(baseState(), true);
}

export function catPartyStart(): void {
  setRuntimeState('party', true);
}

export function catPartyEnd(): void {
  if (runtimeState !== 'party') return;
  setRuntimeState(baseState(), true);
}

/** 打地鼠进行中：小猫捧着掌机陪玩 */
export function catWhackStart(): void {
  whackRunning = true;
  whackVictory = false;
  if (!dragActive) setRuntimeState('whack', true);
}

/** 打地鼠结算：得分 > 0 或新纪录时举旗欢呼 victory，否则保持陪玩形态 */
export function catWhackResult(victory: boolean): void {
  whackRunning = true;
  whackVictory = Boolean(victory);
  if (!dragActive) setRuntimeState(whackVictory ? 'victory' : 'whack', true);
}

export function catWhackEnd(): void {
  const wasGame =
    whackRunning || runtimeState === 'whack' || runtimeState === 'victory';
  whackRunning = false;
  whackVictory = false;
  if (!wasGame) return;
  if (runtimeState === 'whack' || runtimeState === 'victory') {
    setRuntimeState(baseState(), true);
  }
}

/** 演奏乐谱进行中：小猫拿着话筒唱歌 */
export function catMelodyStart(): void {
  if (melodyRunning) return;
  melodyRunning = true;
  if (!dragActive) setRuntimeState('melody', true);
}

export function catMelodyEnd(): void {
  if (!melodyRunning) return;
  melodyRunning = false;
  if (runtimeState === 'melody') setRuntimeState(baseState(), true);
}

// ---------------------------------------------------------------------------
// React 订阅 hook：CatCompanion 与设置页共享同一份本地状态
// ---------------------------------------------------------------------------

export function useCatCompanion() {
  const [snapshot, setSnapshot] = useState<CatCompanionSnapshot>(() => catCompanionSnapshot());

  useEffect(() => {
    const sync = () => setSnapshot(catCompanionSnapshot());
    const unsubscribe = subscribeCatCompanion(sync);
    sync();
    return unsubscribe;
  }, []);

  const setEnabled = useCallback((next: boolean) => setCatEnabled(next), []);
  const setEdge = useCallback((next: CatEdge) => setCatEdge(next), []);
  const setSoundEnabled = useCallback((next: boolean) => setCatSoundEnabled(next), []);

  return { ...snapshot, setEnabled, setEdge, setSoundEnabled };
}
