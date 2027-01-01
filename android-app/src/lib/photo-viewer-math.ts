/** 大图查看器的缩放 / 平移边界与翻页计算（纯函数，不依赖 DOM） */

export interface Offset {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface ViewerTransform {
  scale: number;
  offset: Offset;
}

export const PHOTO_VIEWER_MIN_SCALE = 1;
export const PHOTO_VIEWER_MAX_SCALE = 4;
export const PHOTO_VIEWER_DOUBLE_TAP_SCALE = 2.5;
export const PHOTO_SWIPE_MIN_PX = 56;

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return PHOTO_VIEWER_MIN_SCALE;
  return Math.min(PHOTO_VIEWER_MAX_SCALE, Math.max(PHOTO_VIEWER_MIN_SCALE, scale));
}

export function clampPan(offset: Offset, size: Size, scale: number): Offset {
  if (scale <= 1.001 || size.width <= 0 || size.height <= 0) return { x: 0, y: 0 };
  const maxX = (size.width * (scale - 1)) / 2;
  const maxY = (size.height * (scale - 1)) / 2;
  const clamp = (v: number, limit: number) =>
    Math.min(limit, Math.max(-limit, Number.isFinite(v) ? v : 0));
  return { x: clamp(offset.x, maxX), y: clamp(offset.y, maxY) };
}

export function pinchScale(startScale: number, startDistance: number, distance: number): number {
  if (startDistance <= 1 || distance <= 0) return clampScale(startScale);
  return clampScale(startScale * (distance / startDistance));
}

/** 以视口内某个点（相对中心）为锚缩放，避免放大时跑到别处 */
export function zoomTowardPoint(
  start: ViewerTransform,
  nextScaleInput: number,
  pointRelativeCenter: Offset,
  size: Size,
): ViewerTransform {
  const nextScale = clampScale(nextScaleInput);
  if (nextScale <= 1.001) return { scale: 1, offset: { x: 0, y: 0 } };
  const ratio = nextScale / Math.max(PHOTO_VIEWER_MIN_SCALE, start.scale);
  const nextOffset = {
    x: pointRelativeCenter.x - (pointRelativeCenter.x - start.offset.x) * ratio,
    y: pointRelativeCenter.y - (pointRelativeCenter.y - start.offset.y) * ratio,
  };
  return { scale: nextScale, offset: clampPan(nextOffset, size, nextScale) };
}

export function doubleTapTransform(
  current: ViewerTransform,
  pointRelativeCenter: Offset,
  size: Size,
): ViewerTransform {
  if (current.scale > 1.05) return { scale: 1, offset: { x: 0, y: 0 } };
  return zoomTowardPoint(current, PHOTO_VIEWER_DOUBLE_TAP_SCALE, pointRelativeCenter, size);
}

/** 到头停住不循环，返回夹在 0..count-1 内的下标 */
export function stepPhotoIndex(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, Math.round(index + delta)));
}

/** 1 = 下一张（左滑），-1 = 上一张（右滑），0 = 不翻页 */
export function shouldSwipePhoto(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < PHOTO_SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.4) return 0;
  return dx < 0 ? 1 : -1;
}

/* ---------- 横向滑轨切图：1:1 跟手、方向锁、快甩阈值与到头橡皮筋 ---------- */

export const VIEWER_FLICK_VELOCITY = 0.42; // px / ms，超过视为快甩
export const VIEWER_EDGE_RESISTANCE = 0.28; // 首尾两端橡皮筋阻尼
export const VIEWER_AXIS_LOCK_SLOP_PX = 8; // 超过该位移才判定横滑或竖滑方向

/** 滑过该距离（即使速度不快）松手也切图 */
export function viewerSwipeThreshold(width: number): number {
  const w = Number.isFinite(width) && width > 0 ? width : 360;
  return Math.min(110, Math.max(44, w * 0.18));
}

/**
 * 横向跟手位移（px）：中间过程 1:1，只有第一张继续右拖或最后一张继续左拖时给橡皮筋阻尼。
 */
export function applySwipeResistance(dx: number, index: number, count: number, width: number): number {
  if (count <= 1 || !Number.isFinite(dx)) return 0;
  const w = width > 0 ? width : 360;
  const atEdge = (index <= 0 && dx > 0) || (index >= count - 1 && dx < 0);
  const raw = atEdge ? dx * VIEWER_EDGE_RESISTANCE : dx;
  const limit = w * (atEdge ? 0.16 : 1.2);
  return Math.min(limit, Math.max(-limit, raw));
}

/**
 * 方向锁判定：手指位移超过容差后决定这次单指手势是横向切图（'x'）还是纵向（'y'）。
 * 一旦锁定不再切换，防止斜着划时照片又上下乱动。
 */
export function resolveSwipeAxis(dx: number, dy: number): 'x' | 'y' | null {
  if (Math.hypot(dx, dy) < VIEWER_AXIS_LOCK_SLOP_PX) return null;
  return Math.abs(dx) >= Math.abs(dy) * 1.15 ? 'x' : 'y';
}

/**
 * 松手决定是否切图：返回 -1（上一张）/ 1（下一张）/ 0（回弹原位）。
 * 到头不循环；横竖位移接近竖向优先时不切图。
 */
export function resolveSwipeRelease(input: {
  dx: number;
  dy: number;
  vx: number;
  width: number;
  index: number;
  count: number;
}): -1 | 0 | 1 {
  const { dx, dy, vx, width, index, count } = input;
  if (count <= 1) return 0;
  if (Math.abs(dx) < 1 || Math.abs(dx) < Math.abs(dy) * 1.05) return 0;
  const flick = Math.abs(vx) >= VIEWER_FLICK_VELOCITY && Math.abs(dx) >= 12;
  const far = Math.abs(dx) >= viewerSwipeThreshold(width);
  if (!flick && !far) return 0;
  const delta: -1 | 1 = dx < 0 ? 1 : -1;
  const target = index + delta;
  if (target < 0 || target >= count) return 0;
  return delta;
}
