import { getMeta, setMeta } from './db';
import {
  PHOTO_LAYOUT_BOARD_V2_KEY,
  PHOTO_LAYOUT_KEY,
  PHOTO_LAYOUT_UPDATED_EVENT,
  migrateLegacyBoardOffsets,
  prepareRestoredPhotoLayouts,
  sanitizePhotoLayouts,
  shouldMigrateBoardOffsets,
} from './photo-layout';
import type { PhotoLayoutEntry } from './photo-layout';

function notifyPhotoLayoutUpdated(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(PHOTO_LAYOUT_UPDATED_EVENT));
}

export async function loadPhotoLayouts(): Promise<PhotoLayoutEntry[]> {
  try {
    const raw = await getMeta<unknown>(PHOTO_LAYOUT_KEY);
    const clean = sanitizePhotoLayouts(raw);
    let versionFlag: unknown = null;
    try {
      versionFlag = await getMeta<unknown>(PHOTO_LAYOUT_BOARD_V2_KEY);
    } catch {
      versionFlag = null;
    }
    if (shouldMigrateBoardOffsets(versionFlag)) {
      // 一次性迁移：清零旧整墙坐标系下的 x/y 偏移，保留遮挡层级 order，落库标记不再重复执行
      const migrated = migrateLegacyBoardOffsets(clean);
      await setMeta(PHOTO_LAYOUT_KEY, migrated);
      await setMeta(PHOTO_LAYOUT_BOARD_V2_KEY, 1);
      return migrated;
    }
    return clean;
  } catch {
    return [];
  }
}

export async function savePhotoLayouts(entries: PhotoLayoutEntry[], notify = true): Promise<void> {
  const clean = sanitizePhotoLayouts(entries);
  await setMeta(PHOTO_LAYOUT_KEY, clean);
  await setMeta(PHOTO_LAYOUT_BOARD_V2_KEY, 1);
  if (notify) notifyPhotoLayoutUpdated();
}

export async function readPhotoLayoutBackup(): Promise<PhotoLayoutEntry[]> {
  return loadPhotoLayouts();
}

export async function restorePhotoLayoutBackup(value: unknown, isBoardV2 = false): Promise<void> {
  const clean = prepareRestoredPhotoLayouts(value, isBoardV2);
  await setMeta(PHOTO_LAYOUT_KEY, clean);
  await setMeta(PHOTO_LAYOUT_BOARD_V2_KEY, 1);
  notifyPhotoLayoutUpdated();
}
