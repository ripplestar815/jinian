/**
 * 小猫专注陪伴挂件：只存本机的显示偏好、停靠边（左/右/底）、对应停靠比例、
 * 互动音效开关、累计专注次数、最近一次完成专注的时间、已解锁配饰，以及挂件
 * 状态机（peek-side / idle / sleep / pet / timer / focus / question / cheer /
 * flag / party / drag / game / victory）与 18 个新形态的贴图轮换
 * （stretch / tea / music / daydream / read / shy / pout / flower / blanket /
 * game / victory / typing / eat / garden / panic / hero / workout / box）。
 *
 * 不接云端、不改 IndexedDB；localStorage 只存一个小 JSON，随备份导出与恢复。
 */

import { useCallback, useEffect, useState } from 'react';

/**
 * 逻辑状态。melody 是纯逻辑态（演奏乐谱中），没有同名贴图，显示时用 music 形态。
 */
export type CatState =
  | 'idle'
  | 'sleep'
  | 'pet'
  | 'timer'
  | 'focus'
  | 'question'
  | 'cheer'
  | 'flag'
  | 'party'
  | 'drag'
  | 'peek-side'
  | 'game'
  | 'victory'
  | 'melody';

/** 所有可用贴图形态：基础 13 态 + 18 张新形态，与 public/cat/<form>.png 一一对应 */
export type CatForm =
  | Exclude<CatState, 'melody'>
  | 'stretch'
  | 'tea'
  | 'music'
  | 'daydream'
  | 'read'
  | 'shy'
  | 'pout'
  | 'flower'
  | 'blanket'
  | 'typing'
  | 'eat'
  | 'garden'
  | 'panic'
  | 'hero'
  | 'workout'
  | 'box';

export type CatEdge = 'left' | 'right' | 'bottom';
export type CatSide = 'left' | 'right';
export type CatAccessory = 'party';

/** 基础表情（保留原有白猫形态、drag 与 peek-side） */
export const CAT_STATES: readonly CatState[] = [
  'peek-side',
  'idle',
  'sleep',
  'pet',
  'timer',
  'focus',
  'question',
  'cheer',
  'flag',
  'party',
  'drag',
  'game',
  'victory',
];

/** 本次新增的 18 个白猫形态（与两张 3×3 贴纸顺序一致） */
export const CAT_NEW_FORMS: readonly CatForm[] = [
  'stretch',
  'tea',
  'music',
  'daydream',
  'read',
  'shy',
  'pout',
  'flower',
  'blanket',
  'game',
  'victory',
  'typing',
  'eat',
  'garden',
  'panic',
  'hero',
  'workout',
  'box',
];

/** 全部 29 张表情文件，预加载与测试都按这个清单走 */
export const CAT_FORMS: readonly CatForm[] = [
  'peek-side',
  'idle',
  'sleep',
  'pet',
  'timer',
  'focus',
  'question',
  'cheer',
  'flag',
  'party',
  'drag',
  'game',
  'victory',
  'stretch',
  'tea',
  'music',
  'daydream',
  'read',
  'shy',
  'pout',
  'flower',
  'blanket',
  'typing',
  'eat',
  'garden',
  'panic',
  'hero',
  'workout',
  'box',
];

export const CAT_STORAGE_KEY = 'quick-do-cat-companion';

/** 累计完成 5 次专注解锁派对配饰；之后每个 5 的倍数会再放一次 party 庆祝 */
export const CAT_PARTY_MILESTONE = 5;

export const CAT_DOUBLE_TAP_MS = 350;
/** 比系统长按（约 500ms）略短，避免原生上下文菜单先打断 */
export const CAT_LONG_PRESS_MS = 480;
export const CAT_PET_MS = 1200;
/** 连续单点（两次轻点间隔超过双击阈值但不超过该值）时切换害羞形态 */
export const CAT_PET_STREAK_MS = 2500;
/** 专注完成后先亮 cheer（配 flower 形态），再按里程碑决定是否切 party */
export const CAT_CHEER_MS = 1400;
export const CAT_PARTY_MS = 2600;
/** 刚打开 / 休息结束时的 stretch 或 pout 问候形态持续时长 */
export const CAT_GREETING_MS = 2200;
/** 双击 / 菜单开始专注后举着计时牌只提示一会儿，不开始就自动收回 */
export const CAT_TIMER_IDLE_MS = 10000;
/** 无操作 20 秒先藏进纸箱（box），40 秒发呆（daydream），60 秒打盹（sleep / 夜间 blanket） */
export const CAT_IDLE_BOX_MS = 20000;
export const CAT_IDLE_DAYDREAM_MS = 40000;
export const CAT_SLEEP_AFTER_MS = 60000;
/** 专注进行中：每 20 秒一个循环，前 15 秒专注形态，最后 5 秒摇旗 flag 加油 */
export const CAT_FOCUS_FLAG_PERIOD_MS = 20000;
export const CAT_FOCUS_FLAG_FROM_MS = 15000;
/** 专注形态按 20 秒循环轮换：focus → music → read → typing → garden → hero → workout → panic */
export const CAT_FOCUS_FORMS: readonly CatForm[] = [
  'focus',
  'music',
  'read',
  'typing',
  'garden',
  'hero',
  'workout',
  'panic',
];
/** 休息形态按 20 秒循环轮换：tea → eat */
export const CAT_REST_FORMS: readonly CatForm[] = ['tea', 'eat'];
export const CAT_REST_CYCLE_MS = 20000;
/** 超过 3 天没完成过专注（或从未完成）时，开场问候用 pout 轻提示 */
export const CAT_POUT_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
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
  /** 小猫互动音效开关，默认开启；与设置页、长按菜单共用 */
  catSoundEnabled: boolean;
  /** 累计完成的专注次数 */
  focusCount: number;
  /** 最近一次完成专注的时间戳（毫秒）；0 表示从未完成，用于「久未专注」pout 提示 */
  lastFocusAt: number;
  /** 已解锁配饰：达到里程碑阈值后出现 party */
  unlockedAccessories: CatAccessory[];
}

export const DEFAULT_CAT_COMPANION: CatCompanionData = {
  enabled: true,
  edge: 'right',
  yRatio: 1,
  xRatio: 0.5,
  catSoundEnabled: true,
  focusCount: 0,
  lastFocusAt: 0,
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

/** 夜间时段（22:00–06:00）打盹时盖小被子；深色主题也由调用方传 nightMode 触发 */
export function isNightHour(hour: number): boolean {
  return Number.isFinite(hour) && (hour >= 22 || hour < 6);
}

/** 是否久未开启专注（从未完成过，或距上次完成已超过 3 天） */
export function shouldShowPout(
  data: Pick<CatCompanionData, 'focusCount' | 'lastFocusAt'>,
  now = Date.now(),
): boolean {
  if (data.focusCount <= 0) return true;
  if (!Number.isFinite(data.lastFocusAt) || data.lastFocusAt <= 0) return false;
  if (!Number.isFinite(now)) return false;
  return now - data.lastFocusAt >= CAT_POUT_AFTER_MS;
}

/** 专注进行中的形态轮换：每个 20 秒循环前 15 秒按序轮换专注形态，最后 5 秒 flag */
export function focusFormForElapsed(elapsedMs: number): CatForm {
  const elapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  const phase = elapsed % CAT_FOCUS_FLAG_PERIOD_MS;
  if (phase >= CAT_FOCUS_FLAG_FROM_MS) return 'flag';
  const cycle = Math.floor(elapsed / CAT_FOCUS_FLAG_PERIOD_MS);
  return CAT_FOCUS_FORMS[cycle % CAT_FOCUS_FORMS.length];
}

/** 休息计时中的形态轮换：每 20 秒在 tea（热茶）与 eat（吃番茄补给）之间切换 */
export function restFormForElapsed(elapsedMs: number): CatForm {
  const elapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  const cycle = Math.floor(elapsed / CAT_REST_CYCLE_MS);
  return CAT_REST_FORMS[cycle % CAT_REST_FORMS.length];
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
  const lastFocusAt =
    typeof raw.lastFocusAt === 'number' && Number.isFinite(raw.lastFocusAt) && raw.lastFocusAt > 0
      ? Math.floor(raw.lastFocusAt)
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
    lastFocusAt,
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
  // 隐藏时运行时状态停在 idle；从备份恢复为显示后直接回到正常停靠待机，别长期停在底边 idle 图
  if (normalized.enabled && runtimeState === 'idle') applyBaseState(true);
  emit();
}

// ---------------------------------------------------------------------------
// 纯状态机：只描述事件如何切换表情，不做存储副作用
// ---------------------------------------------------------------------------

export type CatEvent =
  | 'drag-start'
  | 'drag-end'
  | 'tap'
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
  | 'idle-timeout'
  | 'wake';

export function nextCatState(current: CatState, event: CatEvent): CatState {
  switch (event) {
    case 'drag-start':
      return 'drag';
    case 'drag-end':
      return current === 'drag' ? 'peek-side' : current;
    case 'tap':
      return 'pet';
    case 'double-tap':
      return 'timer';
    case 'long-press':
      return 'question';
    case 'pet-end':
      return current === 'pet' ? 'peek-side' : current;
    case 'timer-abandon':
      return current === 'timer' ? 'peek-side' : current;
    case 'focus-start':
      return 'focus';
    case 'focus-pause':
      return current === 'focus' || current === 'flag' ? 'timer' : current;
    case 'focus-complete':
      return 'cheer';
    case 'rest-start':
      return 'cheer';
    case 'rest-end':
      return current === 'cheer' ? 'peek-side' : current;
    case 'party-start':
      return 'party';
    case 'party-end':
      return current === 'party' ? 'peek-side' : current;
    case 'menu-close':
      return current === 'question' ? 'peek-side' : current;
    case 'idle-timeout':
      return current === 'peek-side' || current === 'idle' ? 'sleep' : current;
    case 'wake':
      return current === 'sleep' ? 'peek-side' : current;
  }
}

/** 专注进行中：前 15 秒 focus，最后 5 秒 flag，循环往复 */
export function focusCompanionState(elapsedMs: number): 'focus' | 'flag' {
  const elapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  return elapsed % CAT_FOCUS_FLAG_PERIOD_MS >= CAT_FOCUS_FLAG_FROM_MS ? 'flag' : 'focus';
}

// ---------------------------------------------------------------------------
// 运行时状态（不持久化，重启回到停靠待机）与订阅
// ---------------------------------------------------------------------------

let runtimeState: CatState = 'peek-side';
let runtimeForm: CatForm = 'peek-side';
let runtimeSequence = 0;
/** 是否有一轮专注正在计时（用于暂停/互动后回到正确的表情） */
let focusRunning = false;
/** 休息计时进行中（cheer 会持续到休息结束） */
let restRunning = false;
let focusElapsedMs = 0;
let restElapsedMs = 0;
/** 番茄打地鼠进行中 / 结算胜利形态（由 FocusView 联动） */
let gameRunning = false;
let gameVictory = false;
/** 概览里逐行演奏 / 弹响小乐谱进行中：优先展示听歌陪伴形态（由 CompletionHeatmap 联动） */
let melodyRunning = false;
/** 拖动覆盖层：指针未松开前保持 drag 表情，专注/休息只更新底层标志，松手再回到 baseState */
let dragActive = false;
/** localStorage 不可用或写失败时的会话内后备，避免计数与开关每次都回到默认值 */
let memoryFallback: CatCompanionData | null = null;
let usingMemoryFallback = false;

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function setRuntimeState(next: CatState, force = false, form: CatForm = next === 'melody' ? 'music' : next): void {
  // 拖动中专注开始/完成、休息开始/暂停、party 开始等只更新标志，不覆盖被拎起的表情
  if (dragActive && next !== 'drag') return;
  if (!force && runtimeState === next && runtimeForm === form) return;
  runtimeState = next;
  runtimeForm = form;
  runtimeSequence += 1;
  emit();
}

/** 只切换贴图形态（保持底层逻辑状态不变），用于轮换 / 过渡形态 */
function setRuntimeForm(form: CatForm, force = false): void {
  if (dragActive) return;
  if (!force && runtimeForm === form) return;
  runtimeForm = form;
  runtimeSequence += 1;
  emit();
}

function baseSnapshot(): { state: CatState; form: CatForm } {
  // 优先级与鸿蒙一致：小游戏 > 演奏乐谱 > 专注 > 休息；互动结束后回到最靠前的进行中活动
  if (gameRunning) {
    return gameVictory
      ? { state: 'victory', form: 'victory' }
      : { state: 'game', form: 'game' };
  }
  if (melodyRunning) return { state: 'melody', form: 'music' };
  if (focusRunning) {
    return {
      state: focusCompanionState(focusElapsedMs),
      form: focusFormForElapsed(focusElapsedMs),
    };
  }
  if (restRunning) {
    return { state: 'cheer', form: restFormForElapsed(restElapsedMs) };
  }
  return { state: 'peek-side', form: 'peek-side' };
}

function applyBaseState(force = true): void {
  const base = baseSnapshot();
  setRuntimeState(base.state, force, base.form);
}

export function subscribeCatCompanion(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export interface CatRuntime {
  state: CatState;
  /** 当前要显示的贴图形态（基础表情或 18 个新形态之一） */
  form: CatForm;
  /** 每次状态 / 形态切换递增；相同表情被重复触发时也会变，便于重放动画 */
  sequence: number;
}

export interface CatCompanionSnapshot extends CatCompanionData, CatRuntime {}

export function catCompanionSnapshot(): CatCompanionSnapshot {
  return {
    ...readCatCompanion(),
    state: runtimeState,
    form: runtimeForm,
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
  if (enabled) applyBaseState(true);
  else setRuntimeState('idle', true, 'idle');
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

/** 完成一轮专注：本地专注次数 +1、记录完成时间，达到阈值自动解锁 party，并把表情切到 cheer（flower 形态） */
export function recordCatFocusComplete(): CatFocusCompleteResult {
  const previous = readCatCompanion();
  const focusCount = previous.focusCount + 1;
  const unlockedAccessories = Array.from(
    new Set<CatAccessory>([
      ...previous.unlockedAccessories,
      ...accessoriesForFocusCount(focusCount),
    ]),
  );
  const data: CatCompanionData = {
    ...previous,
    focusCount,
    lastFocusAt: Date.now(),
    unlockedAccessories,
  };
  writeCatCompanion(data);
  focusRunning = false;
  restRunning = false;
  gameRunning = false;
  gameVictory = false;
  if (!dragActive) {
    runtimeState = 'cheer';
    runtimeForm = 'flower';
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
  setRuntimeState('pet', true, 'pet');
}

/** 连续单点彩蛋：保持 pet 的回落逻辑，只换成害羞捂脸形态 */
export function catShy(): void {
  setRuntimeState('pet', true, 'shy');
}

export function catPetEnd(): void {
  if (runtimeState === 'pet') applyBaseState(true);
}

/** 双击 / 菜单「开始专注」进入 FocusView 前的计时牌表情；专注/休息/游戏/演奏中不打断 */
export function catArmTimer(): void {
  if (focusRunning || restRunning || gameRunning || melodyRunning) return;
  setRuntimeState('timer', true, 'timer');
}

export function catTimerAbandon(): void {
  if (runtimeState === 'timer') applyBaseState(true);
}

export function catAsk(): void {
  setRuntimeState('question', true, 'question');
}

export function catCloseQuestion(): void {
  if (runtimeState === 'question') applyBaseState(true);
}

/** 刚打开挂件 / 重新显示时的问候形态：久未专注用 pout 轻提示，否则 stretch 伸懒腰 */
export function catGreeting(now = Date.now()): void {
  if (dragActive || focusRunning || restRunning || gameRunning || melodyRunning) return;
  if (runtimeState !== 'peek-side' && runtimeState !== 'idle') return;
  const form: CatForm = shouldShowPout(readCatCompanion(), now) ? 'pout' : 'stretch';
  setRuntimeForm(form, true);
}

export function catGreetingEnd(): void {
  if (runtimeForm !== 'stretch' && runtimeForm !== 'pout') return;
  if (runtimeState !== 'peek-side' && runtimeState !== 'idle') return;
  setRuntimeForm(runtimeState === 'idle' ? 'idle' : 'peek-side', true);
}

/** 无操作过渡：20 秒藏进纸箱（box） */
export function catBox(): void {
  if (dragActive || focusRunning || restRunning || gameRunning || melodyRunning) return;
  if (runtimeState !== 'peek-side' && runtimeState !== 'idle') return;
  setRuntimeForm('box', true);
}

/** 无操作过渡：40 秒托腮发呆（daydream） */
export function catDaydream(): void {
  if (dragActive || focusRunning || restRunning || gameRunning || melodyRunning) return;
  if (runtimeState !== 'peek-side' && runtimeState !== 'idle') return;
  setRuntimeForm('daydream', true);
}

/** 闲置打盹：夜间时段（22:00–06:00）或深色主题（nightMode）盖小被子 blanket，否则普通 sleep */
export function catSleep(hour: number = new Date().getHours(), nightMode = false): void {
  if (
    !focusRunning &&
    !restRunning &&
    !gameRunning &&
    !melodyRunning &&
    (runtimeState === 'peek-side' || runtimeState === 'idle')
  ) {
    const form: CatForm = isNightHour(hour) || nightMode ? 'blanket' : 'sleep';
    setRuntimeState('sleep', true, form);
  }
}

export function catWake(): void {
  if (runtimeState === 'sleep') applyBaseState(true);
}

/** 开始拖动：切到被拎起表情（专注/休息/游戏的底层状态保留，松手后按 baseState 恢复） */
export function catDragStart(): void {
  if (dragActive) return;
  dragActive = true;
  setRuntimeState('drag', true, 'drag');
}

/** 拖动被取消：不写位置，回到拖动前的底层表情 */
export function catDragEnd(): void {
  if (!dragActive && runtimeState !== 'drag') return;
  dragActive = false;
  applyBaseState(true);
}

/** 松手吸附：持久化停靠边与对应比例（bottom 存 xRatio，left/right 存 yRatio），并结束 drag 状态 */
export function catDrop(edge: CatEdge, ratio: number): void {
  const changed = persistCatDock(edge, ratio);
  const wasDragging = dragActive || runtimeState === 'drag';
  dragActive = false;
  if (wasDragging) {
    const base = baseSnapshot();
    runtimeState = base.state;
    runtimeForm = base.form;
    runtimeSequence += 1;
  }
  if (changed || wasDragging) emit();
}

export function catFocusStart(elapsedMs = 0): void {
  focusRunning = true;
  restRunning = false;
  gameRunning = false;
  gameVictory = false;
  focusElapsedMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  // 概览里正在演奏乐谱时保持听歌陪伴，演奏结束再按底层专注状态回落
  if (melodyRunning) return;
  setRuntimeState(
    focusCompanionState(focusElapsedMs),
    true,
    focusFormForElapsed(focusElapsedMs),
  );
}

export function catFocusProgress(elapsedMs: number): void {
  focusElapsedMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  if (!focusRunning) return;
  if (runtimeState !== 'focus' && runtimeState !== 'flag') return;
  const nextState = focusCompanionState(focusElapsedMs);
  const nextForm = focusFormForElapsed(focusElapsedMs);
  if (nextState !== runtimeState || nextForm !== runtimeForm) {
    setRuntimeState(nextState, false, nextForm);
  }
}

export function catFocusPause(): void {
  if (!focusRunning) return;
  focusRunning = false;
  if (melodyRunning) return;
  setRuntimeState('timer', true, 'timer');
}

/**
 * 重置 / 离开专注页 / 跳过休息：结束专注相关表情回到停靠待机（拖动中不打断）。
 * keepCelebration 为 true 时保留正在播放的 cheer / party，让里程碑庆祝定时器自然收尾
 * （底层专注 / 休息标志仍然清掉，庆祝播完后回落到停靠待机而不是继续休息形态）。
 */
export function catFocusStop(keepCelebration = false): void {
  focusRunning = false;
  restRunning = false;
  gameRunning = false;
  gameVictory = false;
  if (keepCelebration && isCatCelebrating()) return;
  if (
    runtimeState === 'focus' ||
    runtimeState === 'flag' ||
    runtimeState === 'timer' ||
    runtimeState === 'cheer' ||
    runtimeState === 'party' ||
    runtimeState === 'pet' ||
    runtimeState === 'question' ||
    runtimeState === 'game' ||
    runtimeState === 'victory'
  ) {
    setRuntimeState('peek-side', true, 'peek-side');
  }
}

/** 是否正处在专注完成后的庆祝表情（送花 / 派对；休息中的热茶 / 吃番茄不算，离开专注页时不打断） */
export function isCatCelebrating(): boolean {
  if (runtimeState === 'party') return true;
  return runtimeState === 'cheer' && runtimeForm !== 'tea' && runtimeForm !== 'eat';
}

/** 离开专注页且计时未运行：收起专注相关表情，但保留 cheer / party 庆祝直到计时器结束 */
export function catFocusLeave(): void {
  focusRunning = false;
  restRunning = false;
  gameRunning = false;
  gameVictory = false;
  if (
    runtimeState === 'focus' ||
    runtimeState === 'flag' ||
    runtimeState === 'timer' ||
    runtimeState === 'pet' ||
    runtimeState === 'question' ||
    runtimeState === 'game' ||
    runtimeState === 'victory'
  ) {
    setRuntimeState('peek-side', true, 'peek-side');
  }
}

export function catRestStart(elapsedMs = 0): void {
  focusRunning = false;
  restRunning = true;
  restElapsedMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  // 小游戏 / 演奏 / 拖动中开始休息只记底层状态，结束后再按休息形态回落（与鸿蒙一致）
  if (gameRunning || melodyRunning || dragActive) return;
  // 开始休息切到热茶 / 吃番茄轮换；若刚完成的送花 / 派对庆祝还在路上，让庆祝播完再回落
  if (runtimeState === 'party') return;
  if (runtimeState === 'cheer' && runtimeForm === 'flower') return;
  const form = restFormForElapsed(restElapsedMs);
  if (runtimeState !== 'cheer') setRuntimeState('cheer', true, form);
  else setRuntimeForm(form, true);
}

/** 休息计时中的形态轮换（tea → eat）；送花庆祝在路上时先不切 */
export function catRestProgress(elapsedMs: number): void {
  restElapsedMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  if (!restRunning) return;
  if (runtimeState !== 'cheer') return;
  if (runtimeForm === 'flower') return;
  const nextForm = restFormForElapsed(restElapsedMs);
  if (nextForm !== runtimeForm) setRuntimeForm(nextForm);
}

export function catRestPause(): void {
  if (!restRunning) return;
  restRunning = false;
  // 刚完成的送花庆祝还在路上时不要被「开始休息马上暂停」提前收掉，交给庆祝计时器收尾
  if (runtimeState === 'cheer' && runtimeForm !== 'flower') applyBaseState(true);
}

export function catRestEnd(): void {
  restRunning = false;
  // 休息结束切回专注时先伸个懒腰（stretch），再由问候计时器收回停靠待机
  if (runtimeState === 'cheer' || runtimeState === 'timer') {
    setRuntimeState('peek-side', true, 'stretch');
  }
}

/** 完成一条日程 / 打卡后的短暂 cheer 反馈（由 App 的定时器收回），专注 / 休息 / 游戏 / 演奏中或正在庆祝时不插播 */
export function catCheerStart(): boolean {
  if (dragActive || focusRunning || restRunning || gameRunning || melodyRunning) return false;
  if (isCatCelebrating()) return false;
  setRuntimeState('cheer', true, 'cheer');
  return true;
}

/**
 * 专注完成或日程完成后的 cheer 到时回落；休息中的热茶 / 吃番茄形态（同为 cheer 态）保持，
 * 休息中刚接上的送花庆祝则在这里回落到热茶 / 吃番茄
 */
export function catCheerEnd(): void {
  if (runtimeState !== 'cheer') return;
  if (runtimeForm === 'tea' || runtimeForm === 'eat') return;
  applyBaseState(true);
}

/** 日程 / 打卡的 cheer 定时器收尾：只结束普通 cheer，专注完成的送花庆祝由 FocusView 的定时器自己收 */
export function catScheduleCheerEnd(): void {
  if (runtimeState !== 'cheer' || runtimeForm !== 'cheer') return;
  applyBaseState(true);
}

export function catPartyStart(): void {
  setRuntimeState('party', true, 'party');
}

export function catPartyEnd(): void {
  if (runtimeState !== 'party') return;
  applyBaseState(true);
}

/** 番茄打地鼠进行中：切到 game 形态（拖动/摸头/菜单结束后仍回到游戏） */
export function catWhackStart(): void {
  gameRunning = true;
  gameVictory = false;
  setRuntimeState('game', true, 'game');
}

/** 番茄打地鼠结算：有得分 / 新纪录时举旗欢呼（victory），否则保持 game 形态 */
export function catWhackResult(victory: boolean): void {
  gameRunning = true;
  gameVictory = Boolean(victory);
  if (gameVictory) setRuntimeState('victory', true, 'victory');
  else setRuntimeState('game', true, 'game');
}

/** 离开番茄打地鼠：收起游戏形态，按底层专注/休息状态回落 */
export function catWhackEnd(): void {
  const wasGame = gameRunning || runtimeState === 'game' || runtimeState === 'victory';
  gameRunning = false;
  gameVictory = false;
  if (!wasGame) return;
  if (dragActive) return;
  if (runtimeState === 'game' || runtimeState === 'victory') applyBaseState(true);
}

/** 概览里逐行演奏 / 真正弹响小乐谱时：小猫戴着耳机听歌陪你（显示 music 形态） */
export function catMelodyStart(): void {
  if (melodyRunning) return;
  melodyRunning = true;
  if (!dragActive) setRuntimeState('melody', true, 'music');
}

export function catMelodyEnd(): void {
  if (!melodyRunning) return;
  melodyRunning = false;
  if (runtimeState === 'melody') applyBaseState(true);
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
