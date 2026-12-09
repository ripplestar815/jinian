import { useCallback, useEffect, useState } from 'react';

export const FONT_SCALE_MIN = 0.85;
export const FONT_SCALE_MAX = 1.5;
export const FONT_SCALE_STEP = 0.05;
export const FONT_SCALE_DEFAULT = 1;

const STORAGE_KEY = 'quick-do-font-scale';
const listeners = new Set<() => void>();

/** 旧三档字符串的兼容映射 */
const LEGACY: Record<string, number> = { normal: 1, large: 1.15, xlarge: 1.3 };

/** 限制到 0.85–1.50 并按 0.05 步进（避免出现 1.0500000000000003 这类浮点尾巴） */
export function clampFontScale(value: number): number {
  if (!Number.isFinite(value)) return FONT_SCALE_DEFAULT;
  const stepped = Math.round(value / FONT_SCALE_STEP) * FONT_SCALE_STEP;
  return Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, Math.round(stepped * 100) / 100));
}

export function readFontScale(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return FONT_SCALE_DEFAULT;
    if (raw in LEGACY) return LEGACY[raw];
    const value = Number.parseFloat(raw);
    return Number.isFinite(value) ? clampFontScale(value) : FONT_SCALE_DEFAULT;
  } catch {
    return FONT_SCALE_DEFAULT;
  }
}

/** 首屏内联脚本与运行时共用：直接写 --fs-zoom，让全站 calc() 文字即时缩放 */
export function applyFontScale(scale: number): void {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty('--fs-zoom', String(scale));
}

export function setFontScale(scale: number): void {
  const next = clampFontScale(scale);
  try {
    localStorage.setItem(STORAGE_KEY, String(next));
  } catch {
    /* 隐私模式写不进去也不影响本次生效 */
  }
  applyFontScale(next);
  for (const listener of listeners) listener();
}

/** 设置页的字号滑块；多个入口同时挂着时用订阅保持同步 */
export function useFontScale() {
  const [scale, setScaleState] = useState<number>(() => readFontScale());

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

  const setScale = useCallback((next: number) => {
    setScaleState(clampFontScale(next));
    setFontScale(next);
  }, []);

  return { scale, setScale };
}
