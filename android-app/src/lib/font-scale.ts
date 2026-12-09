import { useCallback, useEffect, useState } from 'react';

export type FontScale = 'normal' | 'large' | 'xlarge';

const STORAGE_KEY = 'quick-do-font-scale';
const listeners = new Set<() => void>();

export function readFontScale(): FontScale {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'large' || value === 'xlarge' ? value : 'normal';
  } catch {
    return 'normal';
  }
}

/** 首屏内联脚本与运行时共用：把档位挂到 <html data-font-scale> */
export function applyFontScale(scale: FontScale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.fontScale = scale;
}

export function setFontScale(scale: FontScale): void {
  try {
    localStorage.setItem(STORAGE_KEY, scale);
  } catch {
    /* 隐私模式写不进去也不影响本次生效 */
  }
  applyFontScale(scale);
  for (const listener of listeners) listener();
}

/** 设置页的字体档位开关；多个入口同时挂着时用订阅保持同步 */
export function useFontScale() {
  const [scale, setScaleState] = useState<FontScale>(() => readFontScale());

  useEffect(() => {
    const sync = () => setScaleState(readFontScale());
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  useEffect(() => {
    applyFontScale(scale);
  }, [scale]);

  const setScale = useCallback((next: FontScale) => {
    setScaleState(next);
    setFontScale(next);
  }, []);

  return { scale, setScale };
}