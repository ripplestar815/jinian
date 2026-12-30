import { getMeta, setMeta } from './db';
import { newId } from './id';
import {
  MAX_CUSTOM_STICKERS,
  MAX_PLACED_STICKERS,
  STICKER_LIBRARY_KEY,
  STICKER_PLACED_KEY,
  STICKER_UPDATED_EVENT,
  defaultLibraryState,
  sanitizeLibraryState,
  sanitizePlacedStickers,
  sanitizeStickerBackup,
} from './stickers';
import type {
  CustomStickerDef,
  PlacedSticker,
  StickerBackupState,
  StickerLibraryState,
} from './stickers';

function notifyStickersUpdated(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(STICKER_UPDATED_EVENT));
}

export async function loadStickerLibrary(): Promise<StickerLibraryState> {
  try {
    const raw = await getMeta<unknown>(STICKER_LIBRARY_KEY);
    return sanitizeLibraryState(raw);
  } catch {
    return defaultLibraryState();
  }
}

export async function saveStickerLibrary(state: StickerLibraryState, notify = true): Promise<void> {
  const clean = sanitizeLibraryState(state);
  await setMeta(STICKER_LIBRARY_KEY, clean);
  if (notify) notifyStickersUpdated();
}

export async function loadPlacedStickers(): Promise<PlacedSticker[]> {
  try {
    const raw = await getMeta<unknown>(STICKER_PLACED_KEY);
    return sanitizePlacedStickers(raw);
  } catch {
    return [];
  }
}

export async function savePlacedStickers(placed: PlacedSticker[], notify = true): Promise<void> {
  const clean = sanitizePlacedStickers(placed);
  await setMeta(STICKER_PLACED_KEY, clean);
  if (notify) notifyStickersUpdated();
}

export function newImageStickerId(): string {
  return `st-image-${newId()}`;
}

export function newPlacedStickerId(): string {
  return `sp-${newId()}`;
}

export function upsertCustomSticker(
  library: StickerLibraryState,
  sticker: CustomStickerDef,
): StickerLibraryState {
  const exists = library.custom.some((item) => item.id === sticker.id);
  if (!exists && library.custom.length >= MAX_CUSTOM_STICKERS) {
    throw new Error(`贴纸库最多保存 ${MAX_CUSTOM_STICKERS} 张自定义贴纸`);
  }
  const custom = exists
    ? library.custom.map((item) => (item.id === sticker.id ? sticker : item))
    : [...library.custom, sticker];
  return { ...library, custom };
}

export async function deleteCustomStickerFromStore(
  library: StickerLibraryState,
  placed: PlacedSticker[],
  stickerId: string,
): Promise<{ library: StickerLibraryState; placed: PlacedSticker[] }> {
  const nextLibrary: StickerLibraryState = {
    ...library,
    custom: library.custom.filter((item) => item.id !== stickerId),
  };
  const nextPlaced = placed.filter((item) => item.stickerId !== stickerId);
  await setMeta(STICKER_LIBRARY_KEY, sanitizeLibraryState(nextLibrary));
  await setMeta(STICKER_PLACED_KEY, sanitizePlacedStickers(nextPlaced));
  notifyStickersUpdated();
  return { library: nextLibrary, placed: nextPlaced };
}

export async function readStickerBackupState(): Promise<StickerBackupState> {
  const [library, placed] = await Promise.all([loadStickerLibrary(), loadPlacedStickers()]);
  return { library, placed };
}

/** 恢复备份里的贴纸库与摆放：自定义按 id 合并（同一张取更新时间较新的），摆放采用备份快照 */
export async function restoreStickerBackupState(value: unknown): Promise<boolean> {
  const backup = sanitizeStickerBackup(value);
  if (!backup) return false;
  const local = await loadStickerLibrary();
  const merged = new Map(local.custom.map((item) => [item.id, item]));
  for (const item of backup.library.custom) {
    const old = merged.get(item.id);
    if (!old || item.updatedAt >= old.updatedAt) merged.set(item.id, item);
  }
  const custom = Array.from(merged.values())
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-MAX_CUSTOM_STICKERS);
  const library: StickerLibraryState = {
    custom,
    hiddenPacks: backup.library.hiddenPacks,
  };
  const placed = backup.placed.slice(0, MAX_PLACED_STICKERS);
  await setMeta(STICKER_LIBRARY_KEY, sanitizeLibraryState(library));
  await setMeta(STICKER_PLACED_KEY, sanitizePlacedStickers(placed));
  notifyStickersUpdated();
  return true;
}
