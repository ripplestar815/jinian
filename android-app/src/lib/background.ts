import { useCallback, useEffect, useState } from 'react';

const IMAGE_KEY = 'quick-do-bg-image';
const TUNING_KEY = 'quick-do-bg-settings';

export const DEFAULT_BG_BLUR = 12;
export const DEFAULT_BG_VEIL = 58;
export const MAX_BG_BLUR = 24;
export const MAX_BG_VEIL = 80;

export interface BackgroundSettings {
  image: string | null;
  /** 虚化半径 px */
  blur: number;
  /** 纸色遮罩百分比，越大文字越清楚 */
  veil: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function readBackground(): BackgroundSettings {
  let image: string | null = null;
  try {
    image = localStorage.getItem(IMAGE_KEY);
  } catch {
    image = null;
  }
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
  return { image, blur, veil };
}

export function applyBackground(settings: BackgroundSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (!settings.image) {
    delete root.dataset.bg;
    root.style.removeProperty('--custom-bg-image');
    root.style.removeProperty('--custom-bg-blur');
    root.style.removeProperty('--custom-bg-veil');
    return;
  }
  root.dataset.bg = 'custom';
  root.style.setProperty('--custom-bg-image', `url("${settings.image}")`);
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
  try {
    if (image) localStorage.setItem(IMAGE_KEY, image);
    else localStorage.removeItem(IMAGE_KEY);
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
    setSettings((current) => {
      const next = { ...current, image };
      applyBackground(next);
      return next;
    });
  }, []);

  const removeImage = useCallback(() => {
    writeImage(null);
    setSettings((current) => {
      const next = { ...current, image: null };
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

  return { ...settings, chooseImage, removeImage, setBlur, setVeil };
}