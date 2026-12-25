import type { Moment } from '../types.ts';

/**
 * 一篇随感最多几张照片。
 * 照片以 base64 存 IndexedDB，同时会进导出备份，9 张（约 1.5 MB 原始）是体验与体积的折中。
 */
export const MAX_MOMENT_PHOTOS = 9;

/**
 * 取一篇随感的全部照片。
 * 新数据看 photos；V1.3 及更早的数据（以及旧备份）只有单张 photo，回落到它。
 */
export function momentPhotos(moment: Moment): string[] {
  const list = Array.isArray(moment.photos)
    ? moment.photos.filter((photo): photo is string => typeof photo === 'string' && photo.length > 0)
    : [];
  if (list.length > 0) return list;
  return typeof moment.photo === 'string' && moment.photo.length > 0 ? [moment.photo] : [];
}

/** 封面：优先用用户裁剪的自定义封面，其次第一张照片 */
export function coverPhoto(moment: Moment): string {
  if (typeof moment.cover === 'string' && moment.cover.length > 0) {
    return moment.cover;
  }
  const list = momentPhotos(moment);
  return list.length > 0 ? list[0] : '';
}
