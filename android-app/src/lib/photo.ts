const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.82;

/** 记录里一条可能带好几张，压得再小一点，时间线滚动和备份都轻松些 */
export const RECORD_PHOTO_OPTIONS = { maxEdge: 1280, quality: 0.78 };

/** 画布底色 #fffdf6：丢绘时画布上会只剩这个颜色 */
const PAPER_RGBA: readonly [number, number, number, number] = [255, 253, 246, 255];
/** 检测到丢绘后等多久再重画 */
const BLANK_RETRY_DELAY = 80;
/** 最多重画几次 */
const MAX_BLANK_RETRIES = 2;

export interface PhotoOptions {
  maxEdge?: number;
  quality?: number;
}

/**
 * 等图片真正解码完成再交出去。
 * Android WebView 上 onload 可能只代表元数据就绪，底层位图纹理还没准备好，
 * 这时立刻 drawImage 偶发只画出底色。decode() 让它同步就绪；旧内核没有
 * decode 或 decode 抛错时，用空 catch 兜底后照常继续。
 */
function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const decoded = typeof image.decode === 'function' ? image.decode() : Promise.resolve();
      void decoded.catch(() => {}).then(() => resolve(image));
    };
    image.onerror = () => reject(new Error('这张照片无法读取，换一张试试'));
    image.src = url;
  });
}

/**
 * 只读原图尺寸，不做完整解码；拿到尺寸后立刻清空 src 让浏览器回收。
 * 后续优先用 createImageBitmap 按压缩后尺寸直接解码，避免全尺寸位图驻留。
 */
function readImageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      image.src = '';
      resolve({ width, height });
    };
    image.onerror = () => reject(new Error('这张照片无法读取，换一张试试'));
    image.src = url;
  });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 采样画布中心与四角共 5 个像素，若 RGBA 全部等于底色 #fffdf6，
 * 说明 WebView 这一帧把绘制丢了（只剩铺的底色）。
 */
function isBlankCanvas(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  const points: Array<[number, number]> = [
    [Math.floor(width / 2), Math.floor(height / 2)],
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  return points.every(([x, y]) => {
    const data = ctx.getImageData(x, y, 1, 1).data;
    return (
      data[0] === PAPER_RGBA[0] &&
      data[1] === PAPER_RGBA[1] &&
      data[2] === PAPER_RGBA[2] &&
      data[3] === PAPER_RGBA[3]
    );
  });
}

/**
 * 相册里的手机照片动辄几 MB，直接进 IndexedDB 又大又慢。
 * 统一缩到长边 maxEdge、JPEG quality 再存，手机上查看已经足够清晰。
 */
export async function fileToPhoto(file: File, options: PhotoOptions = {}): Promise<string> {
  const maxEdge = options.maxEdge ?? MAX_EDGE;
  const quality = options.quality ?? JPEG_QUALITY;
  // 原生选择器交回来的 File 有时没有 type（原生 handleFileList 提供路径时
  // 就是空字符串），此时不要拦，交给下面的解码去判断，否则相册选图会被误判成
  // 「请选择图片文件」。
  const declared = file.type.toLowerCase();
  if (declared !== '' && !declared.startsWith('image/')) {
    throw new Error('请选择图片文件');
  }
  const url = URL.createObjectURL(file);
  let bitmap: ImageBitmap | null = null;
  try {
    const { width, height } = await readImageSize(url);
    if (!width || !height) throw new Error('这张照片无法读取，换一张试试');

    const scale = Math.min(1, maxEdge / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    // 下面要用 getImageData 采样像素，声明频繁读取，避免 GPU 回读警告/丢帧。
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('当前浏览器无法处理照片');

    // 优先按压缩后的尺寸直接解码，大幅降低多选连拍大图时的内存峰值。
    // 当前流程不做 EXIF 额外处理（createImageBitmap 默认按 EXIF 方向解码），
    // 所以可以直接交给它；不支持 options 或解码失败就回退到 Image + decode()。
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, {
          resizeWidth: targetW,
          resizeHeight: targetH,
          resizeQuality: 'high',
        });
      } catch {
        bitmap = null;
      }
    }
    const source: CanvasImageSource = bitmap ?? (await loadImage(url));

    const paint = () => {
      // 有些 PNG 带透明通道，转 JPEG 前铺一层纸色，避免出现黑底
      ctx.fillStyle = '#fffdf6';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    };

    paint();
    // WebView 偶发单帧丢绘：中心 + 四角全是底色就等一会儿重画，最多 2 次。
    for (
      let attempt = 0;
      attempt < MAX_BLANK_RETRIES && isBlankCanvas(ctx, canvas.width, canvas.height);
      attempt += 1
    ) {
      await sleep(BLANK_RETRY_DELAY);
      paint();
    }

    // 绘制完成后立即释放位图缓冲，然后取结果。
    if (bitmap) {
      bitmap.close();
      bitmap = null;
    }
    const result = canvas.toDataURL('image/jpeg', quality);
    // 显式释放 WebView 离屏画布显存，避免连续处理多张照片时纹理池耗尽。
    canvas.width = 0;
    canvas.height = 0;
    return result;
  } finally {
    if (bitmap) bitmap.close();
    URL.revokeObjectURL(url);
  }
}
