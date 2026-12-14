import type {
  DynamicWallpaperMedia,
  DynamicWallpaperSet,
  DynamicWallpaperSlot,
} from './platform/native.ts';
import {
  clearNativeMovingPhoto,
  loadNativeMovingPhotos,
  supportsNativeMovingPhoto,
} from './platform/native.ts';

/**
 * 动态照片壁纸（实验）：原生把动态照片里的短视频导出到沙箱，
 * 这里取成 blob 后铺成 .app 最底层的静音循环视频。
 *
 * 横竖屏各一个槽位，跟随 data-bg-view 切换；找不到视频、解码失败
 * 或用户开了「减少动态效果」时，退回静态壁纸，不阻塞应用其它部分。
 */

const LAYER_CLASS = 'dynamic-bg-layer';
const LOAD_TIMEOUT = 15_000;
const STATE_EVENT = 'quick-do:dynamic-bg';
const TUNING_KEY = 'quick-do-dynamic-bg-settings';
const SLOTS: Array<DynamicWallpaperSlot> = ['tall', 'wide'];

export const DEFAULT_DYNAMIC_BLUR = 0;
export const DEFAULT_DYNAMIC_VEIL = 58;
/** 视频虚化很吃 GPU，上限比静态图低 */
export const MAX_DYNAMIC_BLUR = 12;
export const MAX_DYNAMIC_VEIL = 80;

export interface DynamicTuning {
  blur: number;
  veil: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function readDynamicTuning(): DynamicTuning {
  let blur = DEFAULT_DYNAMIC_BLUR;
  let veil = DEFAULT_DYNAMIC_VEIL;
  try {
    const raw = localStorage.getItem(TUNING_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { blur?: unknown; veil?: unknown };
      if (typeof parsed.blur === 'number' && Number.isFinite(parsed.blur)) {
        blur = clamp(Math.round(parsed.blur), 0, MAX_DYNAMIC_BLUR);
      }
      if (typeof parsed.veil === 'number' && Number.isFinite(parsed.veil)) {
        veil = clamp(Math.round(parsed.veil), 0, MAX_DYNAMIC_VEIL);
      }
    }
  } catch {
    /* 用默认值 */
  }
  return { blur, veil };
}

export function writeDynamicTuning(tuning: DynamicTuning): void {
  try {
    localStorage.setItem(TUNING_KEY, JSON.stringify(tuning));
  } catch {
    /* 隐私模式下写不进去也不影响当前使用 */
  }
}

/** 动态壁纸独立使用这两个变量，静态图的虚化/遮罩不再影响它 */
export function applyDynamicTuning(tuning: DynamicTuning): void {
  const root = document.documentElement;
  root.style.setProperty('--dynamic-bg-blur', `${tuning.blur}px`);
  root.style.setProperty('--dynamic-bg-veil', String(tuning.veil / 100));
}

let objectUrls: Record<DynamicWallpaperSlot, string | null> = { tall: null, wide: null };
let watchersBound = false;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function isDynamicWallpaperActive(): boolean {
  return document.documentElement.dataset.dynamicBg === 'on';
}

export function supportsDynamicWallpaper(): boolean {
  return supportsNativeMovingPhoto();
}

function activeSlot(): DynamicWallpaperSlot {
  return document.documentElement.dataset.bgView === 'wide' ? 'wide' : 'tall';
}

function ensureLayer(): Record<DynamicWallpaperSlot, HTMLVideoElement> {
  const app = document.querySelector('.app');
  if (!app) throw new Error('页面还没准备好');

  let layer = app.querySelector<HTMLDivElement>(`.${LAYER_CLASS}`);
  if (!layer) {
    layer = document.createElement('div');
    layer.className = LAYER_CLASS;
    layer.setAttribute('aria-hidden', 'true');
    app.prepend(layer);
  }

  const videos = {} as Record<DynamicWallpaperSlot, HTMLVideoElement>;
  for (const slot of SLOTS) {
    let video = layer.querySelector<HTMLVideoElement>(`video[data-slot="${slot}"]`);
    if (!video) {
      video = document.createElement('video');
      video.dataset.slot = slot;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('aria-hidden', 'true');
      layer.appendChild(video);
    }
    videos[slot] = video;
  }
  return videos;
}

/** 先把视频整段取成 blob：Capacitor 的本地服务不保证支持 Range，循环播放容易卡住 */
async function toBlobUrl(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), LOAD_TIMEOUT);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`视频读取失败（${response.status}）`);
    const blob = await response.blob();
    if (blob.size === 0) throw new Error('视频是空的');
    return URL.createObjectURL(blob);
  } finally {
    window.clearTimeout(timer);
  }
}

function waitForVideo(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onError);
      action();
    };
    const onReady = () => finish(resolve);
    const onError = () => finish(() => reject(new Error('视频无法播放')));
    const timer = window.setTimeout(
      () => finish(() => reject(new Error('视频加载超时'))),
      LOAD_TIMEOUT,
    );
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('error', onError);
  });
}

/** 只播当前方向的那条，避免两条视频同时解码耗电 */
function syncPlayback(): void {
  const layer = document.querySelector<HTMLDivElement>(`.${LAYER_CLASS}`);
  const videos = layer?.querySelectorAll<HTMLVideoElement>('video');
  if (!layer || !videos) return;
  // 没有横屏素材时始终用竖屏那条兜底
  const want = layer.dataset.hasWide === 'true' ? activeSlot() : 'tall';
  const quiet = document.hidden || prefersReducedMotion();
  videos.forEach((video) => {
    const shouldPlay = !quiet && video.dataset.slot === want;
    if (shouldPlay) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  });
}

function bindWatchers(): void {
  if (watchersBound) return;
  watchersBound = true;
  document.addEventListener('visibilitychange', syncPlayback);
  new MutationObserver(syncPlayback).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-bg-view'],
  });
}

function notifyState(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(STATE_EVENT));
  }
}

export async function applyDynamicWallpaper(set: DynamicWallpaperSet): Promise<void> {
  if (!set.tall && !set.wide) throw new Error('没有可用的动态照片');

  const videos = ensureLayer();
  const layer = document.querySelector<HTMLDivElement>(`.${LAYER_CLASS}`);
  if (!layer) throw new Error('页面还没准备好');
  layer.dataset.hasWide = set.wide ? 'true' : 'false';
  applyDynamicTuning(readDynamicTuning());

  const targets: Array<{ slot: DynamicWallpaperSlot; media: DynamicWallpaperMedia }> = [];
  if (set.tall) targets.push({ slot: 'tall', media: set.tall });
  // 只选了一张时，另一个方向用同一张兜底，和静态壁纸的规则一致
  else if (set.wide) targets.push({ slot: 'tall', media: set.wide });
  if (set.wide) targets.push({ slot: 'wide', media: set.wide });

  const created: Array<string> = [];
  const next: Record<DynamicWallpaperSlot, string | null> = { tall: null, wide: null };

  try {
    for (const target of targets) {
      const blobUrl = await toBlobUrl(target.media.videoUrl);
      created.push(blobUrl);
      next[target.slot] = blobUrl;

      const video = videos[target.slot];
      if (target.media.coverUrl) video.poster = target.media.coverUrl;
      video.src = blobUrl;
      video.load();
      await waitForVideo(video);
    }
  } catch (error) {
    for (const url of created) URL.revokeObjectURL(url);
    dropLayer();
    throw error;
  }

  for (const slot of SLOTS) {
    const old = objectUrls[slot];
    if (old && old !== next[slot]) URL.revokeObjectURL(old);
    objectUrls[slot] = next[slot];
    if (!next[slot]) {
      videos[slot].pause();
      videos[slot].removeAttribute('src');
      videos[slot].load();
    }
  }

  document.documentElement.dataset.dynamicBg = 'on';
  notifyState();
  bindWatchers();
  syncPlayback();
}

function dropLayer(): void {
  const layer = document.querySelector<HTMLDivElement>(`.${LAYER_CLASS}`);
  layer?.querySelectorAll<HTMLVideoElement>('video').forEach((video) => {
    video.pause();
    video.removeAttribute('src');
    video.load();
  });
  layer?.remove();
  for (const slot of SLOTS) {
    if (objectUrls[slot]) {
      URL.revokeObjectURL(objectUrls[slot] as string);
      objectUrls[slot] = null;
    }
  }
  delete document.documentElement.dataset.dynamicBg;
  notifyState();
}

/** 关闭动态壁纸；deleteStored 为 true 时同时删掉原生沙箱里的视频 */
export async function removeDynamicWallpaper(deleteStored: boolean): Promise<void> {
  dropLayer();
  if (deleteStored) {
    await clearNativeMovingPhoto();
  }
}

/** 启动时恢复上次选的动态壁纸；失败就安静地回到静态壁纸 */
export async function restoreDynamicWallpaper(): Promise<boolean> {
  if (!supportsNativeMovingPhoto()) return false;
  const set = await loadNativeMovingPhotos();
  if (!set) return false;
  try {
    await applyDynamicWallpaper(set);
    return true;
  } catch {
    dropLayer();
    return false;
  }
}
