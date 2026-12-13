import { useCallback, useEffect, useState } from 'react';

const IMAGE_KEY = 'quick-do-bg-image';
/** 平板横屏用的宽幅图；手机只存上面那张 */
const WIDE_KEY = 'quick-do-bg-wide';
const TUNING_KEY = 'quick-do-bg-settings';

export const DEFAULT_BG_BLUR = 12;
export const DEFAULT_BG_VEIL = 58;
export const MAX_BG_BLUR = 24;
export const MAX_BG_VEIL = 80;

export interface BackgroundSettings {
  /** 竖屏（也是手机唯一的）背景图 */
  image: string | null;
  /** 平板横屏背景图；没有就退回 image */
  wide: string | null;
  /** 虚化半径 px */
  blur: number;
  /** 纸色遮罩百分比，越大文字越清楚 */
  veil: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function readBackground(): BackgroundSettings {
  const image = readStoredImage(IMAGE_KEY);
  const wide = readStoredImage(WIDE_KEY);
  let blur = DEFAULT_BG_BLUR;
  let veil = DEFAULT_BG_VEIL;
  try {
    const raw = localStorage.getItem(TUNING_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { blur?: unknown; veil?: unknown };
      if (typeof parsed.blur === 'number' && Number.isFinite(parsed.blur)) {
        blur = clamp(Math.round(parsed.blur), 0, MAX_BG_BLUR);
      }
      if (typeof parsed.veil === 'number' && Number.isFinite(parsed.veil)) {
        veil = clamp(Math.round(parsed.veil), 0, MAX_BG_VEIL);
      }
    }
  } catch {
    /* 用默认值 */
  }
  return { image, wide, blur, veil };
}

function readStoredImage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function applyBackground(settings: BackgroundSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const tall = settings.image ?? settings.wide;
  const wide = settings.wide ?? settings.image;
  if (!tall && !wide) {
    delete root.dataset.bg;
    root.style.removeProperty('--custom-bg-tall');
    root.style.removeProperty('--custom-bg-wide');
    root.style.removeProperty('--custom-bg-blur');
    root.style.removeProperty('--custom-bg-veil');
    return;
  }
  root.dataset.bg = 'custom';
  if (tall) root.style.setProperty('--custom-bg-tall', `url("${tall}")`);
  if (wide) root.style.setProperty('--custom-bg-wide', `url("${wide}")`);
  root.style.setProperty('--custom-bg-blur', `${settings.blur}px`);
  root.style.setProperty('--custom-bg-veil', String(settings.veil / 100));
}

function writeTuning(blur: number, veil: number): void {
  try {
    localStorage.setItem(TUNING_KEY, JSON.stringify({ blur, veil }));
  } catch {
    /* 隐私模式下写不进去也不影响当前使用 */
  }
}

function writeImage(image: string | null): void {
  writeStoredImage(IMAGE_KEY, image);
}

function writeWide(wide: string | null): void {
  writeStoredImage(WIDE_KEY, wide);
}

function writeStoredImage(key: string, image: string | null): void {
  try {
    if (image) localStorage.setItem(key, image);
    else localStorage.removeItem(key);
  } catch {
    throw new Error('背景图太大，浏览器放不下，换一张小一点的试试');
  }
}

export function useBackground() {
  const [settings, setSettings] = useState<BackgroundSettings>(() => readBackground());

  useEffect(() => {
    applyBackground(settings);
  }, [settings]);

  const chooseImage = useCallback((image: string) => {
    writeImage(image);
    // 手机的单图模式不保留旧的横屏图，避免旋转时串图
    writeWide(null);
    setSettings((current) => {
      const next = { ...current, image, wide: null };
      applyBackground(next);
      return next;
    });
  }, []);

  /** 平板：只换竖屏那张，横屏那张保留 */
  const chooseTall = useCallback((tall: string) => {
    writeImage(tall);
    setSettings((current) => {
      const next = { ...current, image: tall };
      applyBackground(next);
      return next;
    });
  }, []);

  /** 平板：只换横屏那张，竖屏那张保留 */
  const chooseWide = useCallback((wide: string) => {
    writeWide(wide);
    setSettings((current) => {
      const next = { ...current, wide };
      applyBackground(next);
      return next;
    });
  }, []);

  const removeImage = useCallback(() => {
    writeImage(null);
    writeWide(null);
    setSettings((current) => {
      const next = { ...current, image: null, wide: null };
      applyBackground(next);
      return next;
    });
  }, []);

  const setBlur = useCallback((blur: number) => {
    setSettings((current) => {
      const value = clamp(Math.round(blur), 0, MAX_BG_BLUR);
      writeTuning(value, current.veil);
      const next = { ...current, blur: value };
      applyBackground(next);
      return next;
    });
  }, []);

  const setVeil = useCallback((veil: number) => {
    setSettings((current) => {
      const value = clamp(Math.round(veil), 0, MAX_BG_VEIL);
      writeTuning(current.blur, value);
      const next = { ...current, veil: value };
      applyBackground(next);
      return next;
    });
  }, []);

  return { ...settings, chooseImage, chooseTall, chooseWide, removeImage, setBlur, setVeil };
}
