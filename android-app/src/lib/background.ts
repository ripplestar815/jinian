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

const listeners = new Set<() => void>();

export function subscribeBackground(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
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

/** 从备份恢复：写入竖屏/横屏图与虚化、遮罩，立即应用并通知设置页同步；写入途中配额不足则回滚原有背景 */
export function restoreBackground(settings: BackgroundSettings): void {
  const previous = readBackground();
  try {
    writeImage(settings.image);
    writeWide(settings.wide);
  } catch (e) {
    try {
      writeImage(previous.image);
      writeWide(previous.wide);
    } catch {
      /* 回滚也放不下时至少别抛二次错误 */
    }
    throw e;
  }
  writeTuning(
    clamp(Math.round(settings.blur), 0, MAX_BG_BLUR),
    clamp(Math.round(settings.veil), 0, MAX_BG_VEIL),
  );
  applyBackground(readBackground());
  for (const listener of listeners) listener();
}

export function useBackground() {
  const [settings, setSettings] = useState<BackgroundSettings>(() => readBackground());

  useEffect(() => {
    applyBackground(settings);
  }, [settings]);

  useEffect(() => {
    const sync = () => setSettings(readBackground());
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const chooseImage = useCallback((image: string) => {
    writeImage(image);
    // 手机的单图模式不保留旧的横屏图，避免旋转时串图
    writeWide(null);
    setSettings((current) => {
      const next = { ...current, image, wide: null };
      return next;
    });
  }, []);

  /** 平板：只换竖屏那张，横屏那张保留 */
  const chooseTall = useCallback((tall: string) => {
    writeImage(tall);
    setSettings((current) => {
      const next = { ...current, image: tall };
      return next;
    });
  }, []);

  /** 平板：只换横屏那张，竖屏那张保留 */
  const chooseWide = useCallback((wide: string) => {
    writeWide(wide);
    setSettings((current) => {
      const next = { ...current, wide };
      return next;
    });
  }, []);

  const removeImage = useCallback(() => {
    writeImage(null);
    writeWide(null);
    setSettings((current) => {
      const next = { ...current, image: null, wide: null };
      return next;
    });
  }, []);

  const setBlur = useCallback((blur: number) => {
    setSettings((current) => {
      const value = clamp(Math.round(blur), 0, MAX_BG_BLUR);
      writeTuning(value, current.veil);
      const next = { ...current, blur: value };
      return next;
    });
  }, []);

  const setVeil = useCallback((veil: number) => {
    setSettings((current) => {
      const value = clamp(Math.round(veil), 0, MAX_BG_VEIL);
      writeTuning(current.blur, value);
      const next = { ...current, veil: value };
      return next;
    });
  }, []);

  return { ...settings, chooseImage, chooseTall, chooseWide, removeImage, setBlur, setVeil };
}
