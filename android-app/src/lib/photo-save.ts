import { toISO } from './date.ts';
import { isNativePlatform } from './platform/env.ts';
import { saveNativePhotos } from './platform/native.ts';

export interface PhotoSaveResult {
  /** 真正存成功的张数 */
  saved: number;
  /** 用户在系统弹窗里点了取消 */
  canceled: boolean;
}

function extensionOf(dataUrl: string): string {
  if (dataUrl.indexOf('data:image/png') === 0) return 'png';
  if (dataUrl.indexOf('data:image/webp') === 0) return 'webp';
  return 'jpg';
}

/**
 * 存进相册时的文件名：jinian-20261208-1.jpg
 * 日期取自这条随感 / 记录的日期，序号是它在那一篇里的位置，进了相册也能对回去。
 */
export function photoSaveName(dateMs: number, index: number, dataUrl: string): string {
  const day = toISO(new Date(dateMs)).replace(/-/g, '');
  return `jinian-${day}-${index + 1}.${extensionOf(dataUrl)}`;
}

function downloadOne(name: string, dataUrl: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/**
 * 把一张照片存到本机：
 * - App 里走原生「保存到相册」（系统弹一次确认框）；
 * - 网页端退化成下载这一个文件。
 */
export async function saveOnePhoto(dataUrl: string, name: string): Promise<PhotoSaveResult> {
  if (typeof dataUrl !== 'string' || dataUrl.indexOf('data:image') !== 0) {
    throw new Error('这张照片读不出来了，重新选一张吧');
  }
  if (isNativePlatform()) {
    return saveNativePhotos([{ name, dataUrl }]);
  }
  downloadOne(name, dataUrl);
  return { saved: 1, canceled: false };
}