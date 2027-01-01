import { STORE_META, getMeta, runTx } from './db';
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

/** 摆位与 boardV2 标记放进同一个读写事务，避免只写成功一半后下次启动重复迁移 */
async function writePhotoLayoutMeta(entries: PhotoLayoutEntry[]): Promise<void> {
  await runTx([STORE_META], (tx) => {
    const store = tx.objectStore(STORE_META);
    store.put({ key: PHOTO_LAYOUT_KEY, value: entries });
    store.put({ key: PHOTO_LAYOUT_BOARD_V2_KEY, value: 1 });
  });
}

export async function loadPhotoLayouts(): Promise<PhotoLayoutEntry[]> {
  try {
    const raw = await getMeta<unknown>(PHOTO_LAYOUT_KEY);
    const clean = sanitizePhotoLayouts(raw);
    let versionFlag: unknown;
    try {
      versionFlag = await getMeta<unknown>(PHOTO_LAYOUT_BOARD_V2_KEY);
    } catch {
      // 版本标记瞬时读失败不能当作旧版，否则会把已迁移的 V2 偏移全部清零
      return clean;
    }
    if (shouldMigrateBoardOffsets(versionFlag)) {
      // 一次性迁移：清零旧整墙坐标系下的 x/y 偏移，保留遮挡层级 order，落库标记不再重复执行
      const migrated = migrateLegacyBoardOffsets(clean);
      await writePhotoLayoutMeta(migrated);
      return migrated;
    }
    return clean;
  } catch {
    return [];
  }
}

export async function savePhotoLayouts(entries: PhotoLayoutEntry[], notify = true): Promise<void> {
  const clean = sanitizePhotoLayouts(entries);
  await writePhotoLayoutMeta(clean);
  if (notify) notifyPhotoLayoutUpdated();
}

export async function readPhotoLayoutBackup(): Promise<PhotoLayoutEntry[]> {
  return loadPhotoLayouts();
}

export async function restorePhotoLayoutBackup(value: unknown, isBoardV2 = false): Promise<void> {
  const clean = prepareRestoredPhotoLayouts(value, isBoardV2);
  await writePhotoLayoutMeta(clean);
  notifyPhotoLayoutUpdated();
}
