import type { CSSProperties } from 'react';

/** 贴纸库与贴纸摆放的纯数据定义，不碰 IndexedDB / 浏览器存储 */
export type StickerBuiltinPack = 'doodle';

export interface BuiltinStickerDef {
  id: string;
  kind: 'builtin';
  name: string;
  pack: StickerBuiltinPack;
  builtinId: string;
}

export interface CustomImageSticker {
  id: string;
  kind: 'image';
  name: string;
  /** 带透明通道的 PNG data URL（已在本机抠图并加暖白贴纸边） */
  src: string;
  width: number;
  height: number;
  createdAt: number;
  updatedAt: number;
}

export type CustomStickerDef = CustomImageSticker;
export type StickerDef = BuiltinStickerDef | CustomImageSticker;

export interface StickerLibraryState {
  custom: CustomImageSticker[];
  hiddenPacks: StickerBuiltinPack[];
}

export interface PlacedSticker {
  id: string;
  stickerId: string;
  /** 锚点元素：page / header / search / tile:ID / block:ID */
  anchor: string;
  /** 相对锚点宽高的归一化偏移 */
  rx: number;
  ry: number;
  /** 锚点失效时的兜底：相对随感页宽高的归一化位置 */
  fx: number;
  fy: number;
  scale: number;
  rotation: number;
  z: number;
}

export interface StickerBackupState {
  library: StickerLibraryState;
  placed: PlacedSticker[];
}

export const STICKER_LIBRARY_KEY = 'momentStickers.library';
export const STICKER_PLACED_KEY = 'momentStickers.placed';
export const STICKER_UPDATED_EVENT = 'quick-do:stickers-updated';
export const MAX_CUSTOM_STICKERS = 80;
export const MAX_PLACED_STICKERS = 120;

export const STICKER_PACK_OPTIONS: Array<{ value: StickerBuiltinPack; label: string; note: string }> = [
  { value: 'doodle', label: '手绘小物', note: '星星、爱心、叶子、云朵、小花…' },
];

export const BUILTIN_STICKERS: BuiltinStickerDef[] = [
  { id: 'builtin:doodle-star', kind: 'builtin', pack: 'doodle', builtinId: 'star', name: '小星星' },
  { id: 'builtin:doodle-heart', kind: 'builtin', pack: 'doodle', builtinId: 'heart', name: '红心' },
  { id: 'builtin:doodle-leaf', kind: 'builtin', pack: 'doodle', builtinId: 'leaf', name: '叶子' },
  { id: 'builtin:doodle-flower', kind: 'builtin', pack: 'doodle', builtinId: 'flower', name: '小花' },
  { id: 'builtin:doodle-sun', kind: 'builtin', pack: 'doodle', builtinId: 'sun', name: '小太阳' },
  { id: 'builtin:doodle-cloud', kind: 'builtin', pack: 'doodle', builtinId: 'cloud', name: '云朵' },
  { id: 'builtin:doodle-moon', kind: 'builtin', pack: 'doodle', builtinId: 'moon', name: '月牙' },
  { id: 'builtin:doodle-clover', kind: 'builtin', pack: 'doodle', builtinId: 'clover', name: '小幸运草' },
  { id: 'builtin:doodle-sparkle', kind: 'builtin', pack: 'doodle', builtinId: 'sparkle', name: '闪光' },
  { id: 'builtin:doodle-berry', kind: 'builtin', pack: 'doodle', builtinId: 'berry', name: '小果子' },
];

export const BUILTIN_BY_ID = new Map(BUILTIN_STICKERS.map((item) => [item.id, item]));

export function defaultLibraryState(): StickerLibraryState {
  return { custom: [], hiddenPacks: [] };
}

export function isStickerPack(value: unknown): value is StickerBuiltinPack {
  return value === 'doodle';
}

export function isImageStickerSrc(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 4_000_000 &&
    /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(value)
  );
}

export function stickerBaseSize(def: StickerDef): { width: number; height: number } {
  if (def.kind === 'builtin') return { width: 86, height: 86 };
  const maxEdge = 128;
  const width = Math.max(1, def.width);
  const height = Math.max(1, def.height);
  const ratio = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(28, Math.round(width * ratio)),
    height: Math.max(28, Math.round(height * ratio)),
  };
}

export function builtinPackOf(def: StickerDef): StickerBuiltinPack | null {
  return def.kind === 'builtin' ? def.pack : null;
}

/** 找到可渲染的贴纸定义：内置的优先从静态表取，自定义的从库里取 */
export function resolveSticker(defId: string, library: StickerLibraryState): StickerDef | null {
  const builtin = BUILTIN_BY_ID.get(defId);
  if (builtin) return builtin;
  return library.custom.find((item) => item.id === defId) ?? null;
}

export function stickerVisibleInPicker(def: StickerDef, library: StickerLibraryState): boolean {
  if (def.kind === 'builtin') return !library.hiddenPacks.includes(def.pack);
  return true;
}

export function sanitizeLibraryState(value: unknown): StickerLibraryState {
  if (typeof value !== 'object' || value === null) return defaultLibraryState();
  const raw = value as Partial<StickerLibraryState>;
  const hiddenPacks: StickerBuiltinPack[] = [];
  if (Array.isArray(raw.hiddenPacks)) {
    for (const pack of raw.hiddenPacks) {
      if (isStickerPack(pack) && !hiddenPacks.includes(pack)) hiddenPacks.push(pack);
    }
  }
  const custom: CustomImageSticker[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw.custom)) {
    for (const item of raw.custom) {
      if (typeof item !== 'object' || item === null) continue;
      const row = item as Partial<CustomImageSticker> & { kind?: unknown };
      if (row.kind !== 'image') continue;
      if (typeof row.id !== 'string' || row.id.length === 0 || row.id.length > 120) continue;
      if (seen.has(row.id) || BUILTIN_BY_ID.has(row.id)) continue;
      if (!isImageStickerSrc(row.src)) continue;
      const createdAt = typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) ? row.createdAt : Date.now();
      const updatedAt = typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? row.updatedAt : createdAt;
      const name = typeof row.name === 'string' ? row.name.trim().slice(0, 24) : '';
      const width = typeof row.width === 'number' && Number.isFinite(row.width) ? Math.max(1, Math.round(row.width)) : 256;
      const height = typeof row.height === 'number' && Number.isFinite(row.height) ? Math.max(1, Math.round(row.height)) : 256;
      seen.add(row.id);
      custom.push({
        id: row.id,
        kind: 'image',
        name: name || '照片贴纸',
        src: row.src,
        width,
        height,
        createdAt,
        updatedAt,
      });
      if (custom.length >= MAX_CUSTOM_STICKERS) break;
    }
  }
  return { custom, hiddenPacks };
}

export function sanitizePlacedStickers(value: unknown): PlacedSticker[] {
  if (!Array.isArray(value)) return [];
  const out: PlacedSticker[] = [];
  const seen = new Set<string>();
  const clampNum = (input: unknown, min: number, max: number, fallback: number): number =>
    typeof input === 'number' && Number.isFinite(input) ? Math.min(max, Math.max(min, input)) : fallback;
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const row = item as Partial<PlacedSticker>;
    if (typeof row.id !== 'string' || row.id.length === 0 || row.id.length > 120) continue;
    if (seen.has(row.id)) continue;
    if (typeof row.stickerId !== 'string' || row.stickerId.length === 0 || row.stickerId.length > 120) continue;
    const anchor = typeof row.anchor === 'string' && row.anchor.length > 0 ? row.anchor.slice(0, 180) : 'page';
    seen.add(row.id);
    out.push({
      id: row.id,
      stickerId: row.stickerId,
      anchor,
      rx: clampNum(row.rx, -20, 20, 0.5),
      ry: clampNum(row.ry, -20, 20, 0.5),
      fx: clampNum(row.fx, 0, 1, 0.5),
      fy: clampNum(row.fy, 0, 1, 0.5),
      scale: clampNum(row.scale, 0.3, 3.5, 1),
      rotation: clampNum(row.rotation, -360, 360, 0),
      z: clampNum(row.z, 0, 100000, 1),
    });
    if (out.length >= MAX_PLACED_STICKERS) break;
  }
  return out;
}

export function sanitizeStickerBackup(value: unknown): StickerBackupState | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const raw = value as Partial<StickerBackupState>;
  if (raw.library === undefined && raw.placed === undefined) return undefined;
  return {
    library: sanitizeLibraryState(raw.library),
    placed: sanitizePlacedStickers(raw.placed),
  };
}

/** 生成贴纸容器的 CSS 变量，渲染组件和测量共用同一套尺寸 */
export function stickerStyleVars(
  width: number,
  height: number,
  scale: number,
  rotation: number,
): CSSProperties {
  return {
    '--sticker-w': `${width}px`,
    '--sticker-h': `${height}px`,
    '--sticker-scale': String(scale),
    '--sticker-rot': `${rotation}deg`,
  } as CSSProperties;
}
