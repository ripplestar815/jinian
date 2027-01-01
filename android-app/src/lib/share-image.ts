import { isNativePlatform } from './platform/env.ts';
import { saveOnePhoto } from './photo-save.ts';
import { shareNativeImage, supportsNativeImageShare } from './platform/native.ts';

export interface ShareImageResult {
  /** 真正调起了系统分享面板或网页分享面板 */
  shared: boolean;
  /** 环境不支持直接分享，已退化为保存/下载图片，由用户手动分享 */
  fellBackToSave: boolean;
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    const mime = dataUrl.slice(5, dataUrl.indexOf(';')).trim() || 'image/jpeg';
    const bin = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

/**
 * 分享一张图片：
 * - 鸿蒙 App：走原生 systemShare 系统分享面板（零权限，只传临时文件 uri）；
 * - 网页且浏览器支持文件分享：用 Web Share API；
 * - 都不支持：自动保存到相册/下载，提示用户去相册分享，不让流程卡死。
 */
export async function shareImageSmart(dataUrl: string, name: string): Promise<ShareImageResult> {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    throw new Error('图片还没准备好，请稍后再试');
  }
  if (isNativePlatform()) {
    if (!/^data:image\/(png|jpeg);/i.test(dataUrl)) {
      throw new Error('仅支持直接分享 PNG / JPEG 图片，请先保存图片');
    }
    if (!supportsNativeImageShare()) {
      throw new Error('当前原生版本还不支持直接分享，请先保存图片');
    }
    const shared = await shareNativeImage({ name, dataUrl });
    return { shared, fellBackToSave: false };
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const blob = dataUrlToBlob(dataUrl);
    if (blob && typeof File !== 'undefined') {
      const file = new File([blob], name, { type: blob.type || 'image/jpeg' });
      if (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: '记念 · 照片墙' });
          return { shared: true, fellBackToSave: false };
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            return { shared: false, fellBackToSave: false };
          }
          // 其他错误继续走保存兜底
        }
      }
    }
  }

  const { saved } = await saveOnePhoto(dataUrl, name);
  if (saved <= 0) throw new Error('图片保存失败，暂时无法分享');
  return { shared: false, fellBackToSave: true };
}
