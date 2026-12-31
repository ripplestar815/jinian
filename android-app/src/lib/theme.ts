import { useCallback, useEffect, useState } from 'react';
import { setNativeThemeMode } from './platform/native.ts';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'quick-do-theme';
const THEME_COLOR: Record<ThemeMode, string> = {
  light: '#fbf6ea',
  dark: '#23211f',
};

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function readStoredPreference(): ThemePreference | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'light' || value === 'dark' || value === 'system' ? value : null;
  } catch {
    return null;
  }
}

export function readPreference(): ThemePreference {
  return readStoredPreference() ?? 'system';
}

function systemMode(): ThemeMode {
  return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
}

export function resolveMode(preference: ThemePreference): ThemeMode {
  return preference === 'system' ? systemMode() : preference;
}

/** 首次访问跟随系统，手动选过之后以用户的选择为准 */
export function initialTheme(): ThemeMode {
  return resolveMode(readPreference());
}

export function applyTheme(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = mode;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = THEME_COLOR[mode];
  // 原生壳（鸿蒙 / 安卓）：状态栏与导航栏图标亮暗跟着纸 / 黑板走，避免浅色背景下看不清
  setNativeThemeMode(mode);
}

export function setThemePreference(preference: ThemePreference): void {
  try {
    localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    /* 隐私模式下写不进去也不影响使用 */
  }
  applyTheme(resolveMode(preference));
  emit();
}

export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => readPreference());
  const [system, setSystem] = useState<ThemeMode>(() => systemMode());

  // 系统主题变化（只在「跟随系统」时影响实际显示）
  // 应用切到后台时 WebView 可能收不到 change 事件，回前台补读一次，保证界面与卡片快照不过期
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSystem(mq.matches ? 'dark' : 'light');
    const onVisible = () => {
      if (document.visibilityState === 'visible') onChange();
    };
    mq.addEventListener('change', onChange);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      mq.removeEventListener('change', onChange);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // 多个页头 / 设置页可能同时挂着开关，用订阅保持同步
  useEffect(() => {
    const sync = () => setPreferenceState(readPreference());
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const mode: ThemeMode = preference === 'system' ? system : preference;

  useEffect(() => {
    applyTheme(mode);
  }, [mode]);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    setThemePreference(next);
  }, []);

  const toggle = useCallback(() => {
    setPreference(mode === 'dark' ? 'light' : 'dark');
  }, [mode, setPreference]);

  return { preference, mode, setPreference, toggle };
}