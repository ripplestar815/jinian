/**
 * 背景图裁剪：把「用户选中的那一块」直接烧进图片里，而不是交给 CSS 的
 * `background-size: cover` 自动居中裁。
 *
 * 这里只放纯几何计算和 canvas 渲染，界面在 components/BackgroundCropper.tsx，
 * 这样裁剪范围、边界夹紧这些容易出错的地方可以单测（tests/bg-crop.test.ts）。
 *
 * 坐标约定：
 * - 预览框（frame）的尺寸用 CSS px；图片按 cover 铺满预览框，再乘 zoom。
 * - offset 是相对「居中」的位移，向右/下为正，单位 CSS px，会被边界夹紧。
 * - sourceX/Y/Width/Height 是换算回原图的裁剪矩形（原图像素）。
 */

export const MIN_CROP_ZOOM = 1;
export const MAX_CROP_ZOOM = 4;

/** 输出图片长边上限：刚够一屏物理像素，再大 localStorage 放不下 */
export const MAX_OUTPUT_EDGE = 2560;
/** 输出图片长边下限：小图别被放大得糊成一片 */
export const MIN_OUTPUT_EDGE = 1200;

export interface CropGeometry {
  /** 图片在预览框里的绘制尺寸（CSS px） */
  drawWidth: number;
  drawHeight: number;
  /** 夹紧后的偏移 */
  offsetX: number;
  offsetY: number;
  /** 可移动范围（到边缘为止） */
  maxOffsetX: number;
  maxOffsetY: number;
  /** 对应原图的裁剪矩形 */
  sourceX: number;
  sourceY: number;
  sourceWidth: number;
  sourceHeight: number;
}

export interface CropInput {
  imageWidth: number;
  imageHeight: number;
  frameWidth: number;
  frameHeight: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
}

export function clampCropZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_CROP_ZOOM;
  return Math.min(MAX_CROP_ZOOM, Math.max(MIN_CROP_ZOOM, zoom));
}

/**
 * 由应用区域宽高得到横屏、竖屏两个取景框的宽高比。
 * 用长边/短边而不是写死 16:10，平板、分屏、自由窗口都能通用。
 */
export function displayAspects(width: number, height: number): { wide: number; tall: number } {
  const w = Number.isFinite(width) && width > 0 ? width : 1;
  const h = Number.isFinite(height) && height > 0 ? height : 1;
  const long = Math.max(w, h);
  const short = Math.min(w, h);
  return { wide: long / short, tall: short / long };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 预览用：算出图片怎么摆、还能拖多远 */
export function cropGeometry(input: CropInput): CropGeometry {
  const { imageWidth, imageHeight, frameWidth, frameHeight } = input;
  const zoom = clampCropZoom(input.zoom);

  // 非法尺寸时退化成一个能渲染的空矩形，避免 NaN 传到 canvas
  if (
    !Number.isFinite(imageWidth) ||
    !Number.isFinite(imageHeight) ||
    !Number.isFinite(frameWidth) ||
    !Number.isFinite(frameHeight) ||
    imageWidth <= 0 ||
    imageHeight <= 0 ||
    frameWidth <= 0 ||
    frameHeight <= 0
  ) {
    return {
      drawWidth: 0,
      drawHeight: 0,
      offsetX: 0,
      offsetY: 0,
      maxOffsetX: 0,
      maxOffsetY: 0,
      sourceX: 0,
      sourceY: 0,
      sourceWidth: 0,
      sourceHeight: 0,
    };
  }

  // cover：短边也能铺满预览框
  const cover = Math.max(frameWidth / imageWidth, frameHeight / imageHeight);
  const scale = cover * zoom;
  const drawWidth = imageWidth * scale;
  const drawHeight = imageHeight * scale;

  const maxOffsetX = Math.max(0, (drawWidth - frameWidth) / 2);
  const maxOffsetY = Math.max(0, (drawHeight - frameHeight) / 2);
  const offsetX = clamp(input.offsetX, -maxOffsetX, maxOffsetX);
  const offsetY = clamp(input.offsetY, -maxOffsetY, maxOffsetY);

  // 绘制左上角（相对预览框左上角）
  const left = (frameWidth - drawWidth) / 2 + offsetX;
  const top = (frameHeight - drawHeight) / 2 + offsetY;

  const sourceX = clamp(-left / scale, 0, imageWidth);
  const sourceY = clamp(-top / scale, 0, imageHeight);
  const sourceWidth = Math.min(frameWidth / scale, imageWidth - sourceX);
  const sourceHeight = Math.min(frameHeight / scale, imageHeight - sourceY);

  return {
    drawWidth,
    drawHeight,
    offsetX,
    offsetY,
    maxOffsetX,
    maxOffsetY,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
  };
}

/**
 * 输出图片的长边：按屏幕物理像素（预览框长边 × dpr），
 * 下限 1200、上限 2560，避免又小又糊或撑爆 localStorage。
 */
export function outputEdge(frameWidth: number, frameHeight: number, dpr: number): number {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const physical = Math.max(frameWidth, frameHeight) * ratio;
  if (!Number.isFinite(physical) || physical <= 0) return MIN_OUTPUT_EDGE;
  return clamp(Math.round(physical), MIN_OUTPUT_EDGE, MAX_OUTPUT_EDGE);
}

/** 输出画布尺寸（保持预览框的宽高比） */
export function outputSize(
  frameWidth: number,
  frameHeight: number,
  edge: number,
): { width: number; height: number } {
  if (frameWidth <= 0 || frameHeight <= 0 || edge <= 0) return { width: 0, height: 0 };
  const scale = edge / Math.max(frameWidth, frameHeight);
  return {
    width: Math.max(1, Math.round(frameWidth * scale)),
    height: Math.max(1, Math.round(frameHeight * scale)),
  };
}

/** 把裁剪结果画到 canvas，返回 JPEG data URL */
export function renderCrop(
  image: HTMLImageElement,
  input: CropInput,
  edge: number,
  quality = 0.92,
): string {
  const geometry = cropGeometry(input);
  const size = outputSize(input.frameWidth, input.frameHeight, edge);
  if (size.width === 0 || size.height === 0) throw new Error('裁剪区域无效');

  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前环境无法处理图片');

  // 有些 PNG 带透明通道，铺一层纸色避免黑底
  ctx.fillStyle = '#fffdf6';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    image,
    geometry.sourceX,
    geometry.sourceY,
    geometry.sourceWidth,
    geometry.sourceHeight,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * 保留完整画面的压缩副本（长边不超过 maxEdge），用于保存后重新调整封面显示区域。
 * 画布重编码会顺带去掉 EXIF 等元数据。
 */
export function renderSourceImage(
  image: HTMLImageElement,
  maxEdge: number,
  quality = 0.85,
): string {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('图片尺寸无效');
  }
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const outWidth = Math.max(1, Math.round(width * scale));
  const outHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前环境无法处理图片');
  ctx.fillStyle = '#fffdf6';
  ctx.fillRect(0, 0, outWidth, outHeight);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, outWidth, outHeight);
  return canvas.toDataURL('image/jpeg', quality);
}
