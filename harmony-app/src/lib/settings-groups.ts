/**
 * 设置页标签切换分组：单选标签（默认停在「提醒与备份」）、记忆上次选中的标签，
 * 并支持外部深链（备份提醒通知、随感页「管理贴纸」）先切到目标标签再滚动定位。
 * 纯逻辑函数不碰 DOM，方便在 Node 里直接单测。
 */

export type SettingsGroupKey = 'remind' | 'personal' | 'stickers' | 'fun';

export interface SettingsTabMeta {
  key: SettingsGroupKey;
  label: string;
}

export const SETTINGS_TABS: readonly SettingsTabMeta[] = [
  { key: 'remind', label: '提醒与备份' },
  { key: 'personal', label: '个性化与背景' },
  { key: 'stickers', label: '贴纸工坊' },
  { key: 'fun', label: '休闲小彩蛋' },
];

export const SETTINGS_GROUP_KEYS: readonly SettingsGroupKey[] = SETTINGS_TABS.map(
  (tab) => tab.key,
);

export const DEFAULT_SETTINGS_TAB: SettingsGroupKey = 'remind';

export const SETTINGS_TAB_STORAGE_KEY = 'quick-do:settings-active-tab';
export const SETTINGS_TAB_JUMP_SESSION_KEY = 'quick-do:settings-tab-jump';
export const SETTINGS_TAB_JUMP_EVENT = 'quick-do:settings-tab-jump';

export interface SettingsTabJump {
  group: SettingsGroupKey;
  /** 要滚动到的元素 id；为空字符串表示只切标签并回到顶部 */
  targetId: string;
  /** 外部挂载场景下给动画留的额外等待时间（毫秒） */
  delayMs: number;
}

export function isSettingsGroupKey(value: unknown): value is SettingsGroupKey {
  return typeof value === 'string' && (SETTINGS_GROUP_KEYS as readonly string[]).includes(value);
}

/** 校验已保存的标签 key，非法或从未保存时回落到默认标签 */
export function sanitizeSettingsTab(
  value: unknown,
  fallback: SettingsGroupKey = DEFAULT_SETTINGS_TAB,
): SettingsGroupKey {
  return isSettingsGroupKey(value) ? value : fallback;
}

/**
 * 计算初次进入设置时的选中标签：
 * 外部跳转指定了合法分组时优先跳过去，否则用用户上次选中的标签，再否则用默认标签。
 */
export function resolveInitialSettingsTab(
  saved: unknown,
  jumpGroup?: unknown,
): SettingsGroupKey {
  if (isSettingsGroupKey(jumpGroup)) return jumpGroup;
  return sanitizeSettingsTab(saved);
}

/** 键盘左右方向键循环切换标签 */
export function nextSettingsTabKey(
  current: SettingsGroupKey,
  direction: 1 | -1,
): SettingsGroupKey {
  const index = SETTINGS_GROUP_KEYS.indexOf(current);
  const safeIndex = index >= 0 ? index : 0;
  const count = SETTINGS_GROUP_KEYS.length;
  return SETTINGS_GROUP_KEYS[(safeIndex + direction + count) % count];
}

/** 解析深链参数（支持 sessionStorage 的 JSON 字符串或 CustomEvent 的 detail 对象） */
export function parseSettingsTabJump(value: unknown): SettingsTabJump | null {
  try {
    const raw: unknown = typeof value === 'string' ? JSON.parse(value) : value;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    if (!isSettingsGroupKey(record.group)) return null;
    const targetId =
      typeof record.targetId === 'string' ? record.targetId.trim() : '';
    const rawDelay = typeof record.delayMs === 'number' ? record.delayMs : 160;
    const delayMs =
      Number.isFinite(rawDelay) && rawDelay >= 0
        ? Math.min(rawDelay, 2000)
        : 160;
    return { group: record.group, targetId, delayMs };
  } catch {
    return null;
  }
}

function browserStorage(kind: 'local' | 'session'): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readSavedSettingsTab(): string | null {
  try {
    return browserStorage('local')?.getItem(SETTINGS_TAB_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeSavedSettingsTab(tab: SettingsGroupKey): void {
  try {
    browserStorage('local')?.setItem(SETTINGS_TAB_STORAGE_KEY, tab);
  } catch {
    // 隐私模式或存储满时忽略，仅本次会话内生效
  }
}

/**
 * 读取待处理的跳转标记（只读不删：避免 React StrictMode 二次初始化把标记提前吃掉）。
 * 由 SettingsView 应用后或卸载时调用 clearPendingSettingsTabJump 清理。
 */
export function readPendingSettingsTabJump(): SettingsTabJump | null {
  try {
    const raw = browserStorage('session')?.getItem(SETTINGS_TAB_JUMP_SESSION_KEY);
    return raw ? parseSettingsTabJump(raw) : null;
  } catch {
    return null;
  }
}

export function clearPendingSettingsTabJump(): void {
  try {
    browserStorage('session')?.removeItem(SETTINGS_TAB_JUMP_SESSION_KEY);
  } catch {
    // 忽略存储异常
  }
}

/**
 * 外部触发切到指定设置标签并滚动到目标元素：
 * 同时写一次性 sessionStorage 跳转参数（覆盖 SettingsView 尚未挂载的场景）
 * 与派发 window 事件（覆盖 SettingsView 已经挂载的场景）。
 * 具体滚动由 SettingsView 在目标标签面板渲染完成后执行，避免标签还没切过去就去滚元素。
 */
export function openSettingsGroupAndScroll(
  group: SettingsGroupKey,
  targetId: string,
  delayMs = 160,
): void {
  if (typeof window === 'undefined' || !isSettingsGroupKey(group)) return;
  const payload: SettingsTabJump = { group, targetId, delayMs };
  try {
    browserStorage('session')?.setItem(
      SETTINGS_TAB_JUMP_SESSION_KEY,
      JSON.stringify(payload),
    );
  } catch {
    // 忽略存储异常，下面的实时事件仍然可用
  }
  window.dispatchEvent(
    new CustomEvent(SETTINGS_TAB_JUMP_EVENT, { detail: payload }),
  );
}