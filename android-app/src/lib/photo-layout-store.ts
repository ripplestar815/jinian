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

/** 摆位与 V2 版本标记放进同一事务写入，避免中途失败留下「新坐标 + 旧标记」或反之 */
async function writePhotoLayouts(entries: PhotoLayoutEntry[]): Promise<void> {
  const clean = sanitizePhotoLayouts(entries);
  await runTx([STORE_META], (tx) => {
    const store = tx.objectStore(STORE_META);
    store.put({ key: PHOTO_LAYOUT_KEY, value: clean });
    store.put({ key: PHOTO_LAYOUT_BOARD_V2_KEY, value: 1 });
  });
}

export async function loadPhotoLayouts(): Promise<PhotoLayoutEntry[]> {
  try {
    const raw = await getMeta<unknown>(PHOTO_LAYOUT_KEY);
    const clean = sanitizePhotoLayouts(raw);
    let versionFlag: unknown = null;
    try {
      versionFlag = await getMeta<unknown>(PHOTO_LAYOUT_BOARD_V2_KEY);
    } catch {
      // 读版本标记瞬时失败：按「不迁移」处理，避免把已是 V2 的偏移误当旧版清空
      return clean;
    }
    if (shouldMigrateBoardOffsets(versionFlag)) {
      // 一次性迁移：清零旧整墙坐标系下的 x/y 偏移，保留遮挡层级 order，落库标记不再重复执行
      const migrated = migrateLegacyBoardOffsets(clean);
      try {
        await writePhotoLayouts(migrated);
      } catch {
        // 落库失败也先按迁移后的结果显示；本机旧数据未动，下次启动事务会整体重试
      }
      return migrated;
    }
    return clean;
  } catch {
    return [];
  }
}

export async function savePhotoLayouts(entries: PhotoLayoutEntry[], notify = true): Promise<void> {
  await writePhotoLayouts(entries);
  if (notify) notifyPhotoLayoutUpdated();
}

export async function readPhotoLayoutBackup(): Promise<PhotoLayoutEntry[]> {
  return loadPhotoLayouts();
}

export async function restorePhotoLayoutBackup(value: unknown, isBoardV2 = false): Promise<void> {
  const clean = prepareRestoredPhotoLayouts(value, isBoardV2);
  await writePhotoLayouts(clean);
  notifyPhotoLayoutUpdated();
}
