/**
 * 随感照片增删后，把贴纸瓦片锚点与照片摆位锚点按新下标重映射（纯数据，不碰 DOM / IndexedDB）。
 *
 * - 保留的照片按原顺序在新列表里匹配（重复图片按出现次数一一对应），旧下标映射到新下标；
 * - 被删除照片的贴纸锚点改成 `tile:<随感id>#removed` 占位：渲染/导出按同随感仍在的瓦片回退，
 *   不会因下标前移误贴到另一张照片，也不会因锚点消失掉回页面比例漂到别的日期木板；
 * - 被删除照片的摆位记录直接移除；保留照片的摆位改到新下标；文字瓦片 `#text` 与其他锚点原样保留。
 */
import type { PhotoLayoutEntry } from './photo-layout';
import type { PlacedSticker } from './stickers';

export interface MomentPhotoIndexRemap {
  /** 保留的旧照片下标 -> 新下标 */
  kept: Map<number, number>;
  /** 被删除的旧照片下标 */
  removed: Set<number>;
}

export function mapMomentPhotoIndices(
  oldPhotos: readonly string[],
  newPhotos: readonly string[],
): MomentPhotoIndexRemap {
  const kept = new Map<number, number>();
  const removed = new Set<number>();
  const used = new Array<boolean>(newPhotos.length).fill(false);
  for (let i = 0; i < oldPhotos.length; i += 1) {
    const value = oldPhotos[i];
    let found = -1;
    for (let j = 0; j < newPhotos.length; j += 1) {
      if (!used[j] && newPhotos[j] === value) {
        found = j;
        break;
      }
    }
    if (found >= 0) {
      used[found] = true;
      kept.set(i, found);
    } else {
      removed.add(i);
    }
  }
  return { kept, removed };
}

export function momentPhotosChanged(
  oldPhotos: readonly string[],
  newPhotos: readonly string[],
): boolean {
  if (oldPhotos.length !== newPhotos.length) return true;
  for (let i = 0; i < oldPhotos.length; i += 1) {
    if (oldPhotos[i] !== newPhotos[i]) return true;
  }
  return false;
}

export function remapPhotoLayoutEntries(
  entries: readonly PhotoLayoutEntry[],
  momentId: string,
  remap: MomentPhotoIndexRemap,
): { entries: PhotoLayoutEntry[]; changed: boolean } {
  const prefix = `${momentId}#p`;
  let changed = false;
  const next: PhotoLayoutEntry[] = [];
  for (const entry of entries) {
    if (!entry.id.startsWith(prefix)) {
      next.push(entry);
      continue;
    }
    const index = Number(entry.id.slice(prefix.length));
    if (!Number.isInteger(index) || index < 0) {
      next.push(entry);
      continue;
    }
    if (remap.removed.has(index)) {
      changed = true;
      continue;
    }
    const nextIndex = remap.kept.get(index);
    if (nextIndex === undefined || nextIndex === index) {
      next.push(entry);
    } else {
      changed = true;
      next.push({ ...entry, id: `${momentId}#p${nextIndex}` });
    }
  }
  return { entries: changed ? next : [...entries], changed };
}

export function remapPlacedStickerAnchors(
  stickers: readonly PlacedSticker[],
  momentId: string,
  remap: MomentPhotoIndexRemap,
): { stickers: PlacedSticker[]; changed: boolean } {
  const prefix = `tile:${momentId}#p`;
  let changed = false;
  const next = stickers.map((item) => {
    if (!item.anchor.startsWith(prefix)) return item;
    const index = Number(item.anchor.slice(prefix.length));
    if (!Number.isInteger(index) || index < 0) return item;
    if (remap.removed.has(index)) {
      changed = true;
      return { ...item, anchor: `tile:${momentId}#removed` };
    }
    const nextIndex = remap.kept.get(index);
    if (nextIndex === undefined || nextIndex === index) return item;
    changed = true;
    return { ...item, anchor: `tile:${momentId}#p${nextIndex}` };
  });
  return { stickers: changed ? next : [...stickers], changed };
}
