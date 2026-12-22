const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.82;

/** 记录里一条可能带好几张，压得再小一点，时间线滚动和备份都轻松些 */
export const RECORD_PHOTO_OPTIONS = { maxEdge: 1280, quality: 0.78 };

export interface PhotoOptions {
  maxEdge?: number;
  quality?: number;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('这张照片无法读取，换一张试试'));
    image.src = url;
  });
}

/**
 * 相册里的手机照片动辄几 MB，直接进 IndexedDB 又大又慢。
 * 统一缩到长边 maxEdge、JPEG quality 再存，手机上查看已经足够清晰。
 */
export async function fileToPhoto(file: File, options: PhotoOptions = {}): Promise<string> {
  const maxEdge = options.maxEdge ?? MAX_EDGE;
  const quality = options.quality ?? JPEG_QUALITY;
  // 原生选择器交回来的 File 有时没有 type（鸿蒙 ArkWeb 由原生 handleFileList 提供路径时
  // 就是空字符串），此时不要拦，交给下面的 Image 解码去判断，否则相册选图会被误判成
  // 「请选择图片文件」。
  const declared = file.type.toLowerCase();
  if (declared !== '' && !declared.startsWith('image/')) {
    throw new Error('请选择图片文件');
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) throw new Error('这张照片无法读取，换一张试试');

    const scale = Math.min(1, maxEdge / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('当前浏览器无法处理照片');

    // 有些 PNG 带透明通道，转 JPEG 前铺一层纸色，避免出现黑底
    ctx.fillStyle = '#fffdf6';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}
