/** 照片墙拖拽与贴纸手势的纯计算逻辑：不碰 DOM / React，供组件与单测共用 */
import type { PlacedSticker } from './stickers';

export interface Point {
  x: number;
  y: number;
}

export interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/* ---------- 照片按压判定阈值 ---------- */

/** 触屏按图钉手柄：静止 180ms 进入拿起状态（或移动超过阈值立即进入） */
export const PHOTO_HANDLE_HOLD_MS = 180;
/** 触屏按卡片本体：长按 260ms 进入拿起状态，平时滑屏滚动不受影响 */
export const PHOTO_CARD_HOLD_MS = 260;
/** 按在图钉手柄上：移动超过 5px 立即开拖，无需等长按 */
export const PHOTO_HANDLE_TOUCH_SLOP_PX = 5;
export const PHOTO_HANDLE_POINTER_SLOP_PX = 3;
/** 触屏长按照片本体的静止容差：14px 内的手指微抖不取消 */
export const PHOTO_CARD_TOUCH_SLOP_PX = 14;
/** 鼠标 / 触控笔按住卡片本体：移动超过 6px 直接拖 */
export const PHOTO_CARD_POINTER_SLOP_PX = 6;
/** 桌面鼠标按住不动 350ms 也允许拿起 */
export const PHOTO_CARD_POINTER_HOLD_MS = 350;
/** 照片与软木板边缘保留的安全间距 */
export const WALL_EDGE_MARGIN = 10;

export type PhotoPressDecision = 'wait' | 'activate' | 'cancel';

export interface PhotoPressInput {
  elapsedMs: number;
  distancePx: number;
  pointerType: string;
  onHandle: boolean;
}

/**
 * 照片按压决策：
 * - 图钉手柄：触屏移动超过 5px 立即拖（不必长按），或静止 180ms 激活；
 * - 卡片本体：触屏长按 260ms 激活，但前 14px 内移动容忍手抖；超过 14px 视为滑屏滚动取消；
 * - 鼠标 / 触控笔：卡片本体移动超过 6px 立即拖，不做无谓长按等待。
 */
export function decidePhotoPress(input: PhotoPressInput): PhotoPressDecision {
  const { elapsedMs, distancePx, pointerType, onHandle } = input;
  const isTouch = pointerType === 'touch';
  if (onHandle) {
    if (distancePx > (isTouch ? PHOTO_HANDLE_TOUCH_SLOP_PX : PHOTO_HANDLE_POINTER_SLOP_PX)) {
      return 'activate';
    }
    return elapsedMs >= PHOTO_HANDLE_HOLD_MS ? 'activate' : 'wait';
  }
  if (isTouch) {
    if (distancePx > PHOTO_CARD_TOUCH_SLOP_PX) return 'cancel';
    return elapsedMs >= PHOTO_CARD_HOLD_MS ? 'activate' : 'wait';
  }
  if (distancePx > PHOTO_CARD_POINTER_SLOP_PX) return 'activate';
  return elapsedMs >= PHOTO_CARD_POINTER_HOLD_MS ? 'activate' : 'wait';
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export interface PhotoClampInput {
  offsetX: number;
  offsetY: number;
  /** 未加手动平移时卡片中心相对墙左上角的坐标 */
  baseCenterX: number;
  baseCenterY: number;
  /** 卡片未旋转时的布局宽高 */
  tileWidth: number;
  tileHeight: number;
  wallWidth: number;
  wallHeight: number;
  margin?: number;
  /** 卡片倾斜角度与图钉横向位置：用来按旋转后的真实包围盒钳制，避免角部探出木板 */
  tiltDeg?: number;
  pinXPct?: number;
  scale?: number;
}

/** 把手动偏移钳制在软木板可视范围内，返回偏移量（不是中心点） */
export function clampPhotoOffset(input: PhotoClampInput): Point {
  const margin = input.margin ?? WALL_EDGE_MARGIN;
  const tileWidth = Math.max(0, input.tileWidth);
  const tileHeight = Math.max(0, input.tileHeight);
  const scale = Math.max(0.1, input.scale ?? 1);
  const tiltDeg = input.tiltDeg ?? 0;
  const pinXPct = input.pinXPct ?? 50;
  const rad = (tiltDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // 绕图钉原点旋转后，真实包围盒的中心相对未旋转中心会偏移，半宽 / 半高也会变大
  const originX = (pinXPct / 100) * tileWidth;
  const vx = tileWidth / 2 - originX;
  const vy = tileHeight / 2;
  const rvx = cos * vx - sin * vy;
  const rvy = sin * vx + cos * vy;
  const shiftX = (rvx - vx) * scale;
  const shiftY = (rvy - vy) * scale;
  const halfW = (Math.abs(tileWidth * cos) + Math.abs(tileHeight * sin)) * scale / 2;
  const halfH = (Math.abs(tileWidth * sin) + Math.abs(tileHeight * cos)) * scale / 2;
  const minCenterX = margin + halfW;
  const maxCenterX = input.wallWidth - margin - halfW;
  const minCenterY = margin + halfH;
  const maxCenterY = input.wallHeight - margin - halfH;

  const rawVisualX = input.baseCenterX + input.offsetX + shiftX;
  const rawVisualY = input.baseCenterY + input.offsetY + shiftY;
  const visualX =
    minCenterX <= maxCenterX
      ? clampNumber(rawVisualX, minCenterX, maxCenterX)
      : input.wallWidth / 2;
  const visualY =
    minCenterY <= maxCenterY
      ? clampNumber(rawVisualY, minCenterY, maxCenterY)
      : input.wallHeight / 2;
  return {
    x: visualX - shiftX - input.baseCenterX,
    y: visualY - shiftY - input.baseCenterY,
  };
}

/**
 * 从带 transform 的 getBoundingClientRect 结果反推卡片未平移、未旋转时的中心（相对墙左上角）。
 * 轴对齐包围盒的中心等于旋转后矩形的几何中心；再扣除平移与绕图钉旋转带来的中心偏移即可精确还原。
 */
export function baseCenterFromRect(input: {
  rectLeft: number;
  rectTop: number;
  rectWidth: number;
  rectHeight: number;
  wallLeft: number;
  wallTop: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  pinXPct: number;
  tiltDeg: number;
}): Point {
  const rad = (input.tiltDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const originX = (input.pinXPct / 100) * input.width;
  const vx = input.width / 2 - originX;
  const vy = input.height / 2;
  const rvx = cos * vx - sin * vy;
  const rvy = sin * vx + cos * vy;
  const currentCenterX = input.rectLeft + input.rectWidth / 2 - input.wallLeft;
  const currentCenterY = input.rectTop + input.rectHeight / 2 - input.wallTop;
  return {
    x: currentCenterX - input.offsetX + (vx - rvx),
    y: currentCenterY - input.offsetY + (vy - rvy),
  };
}

function round2(value: number): number {
  const n = Math.round(value * 100) / 100;
  return Object.is(n, -0) ? 0 : n;
}

function round4(value: number): number {
  const n = Math.round(value * 10000) / 10000;
  return Object.is(n, -0) ? 0 : n;
}

/**
 * 照片位移的 CSS transform 字符串：渲染与手势直写 DOM 共用同一个函数，
 * 保证松手时 React 算出的字符串和屏幕上已有的完全一致，浏览器不再触发样式变更。
 */
export function photoTransformString(x: number, y: number, tiltDeg: number): string {
  return `translate3d(${round2(x)}px, ${round2(y)}px, 0) rotate(${round2(tiltDeg)}deg)`;
}

/** 贴纸位移字符串：配合 left:0 / top:0 / margin 负半宽 与 transform-origin: center center 使用 */
export function stickerTransformString(cx: number, cy: number, rotation: number, scale: number): string {
  return `translate3d(${round2(cx)}px, ${round2(cy)}px, 0) rotate(${round2(rotation)}deg) scale(${round4(scale)})`;
}

/* ---------- 贴纸锚点与坐标换算 ---------- */

export interface StickerPose {
  left: number;
  top: number;
  scale: number;
  rotation: number;
}

export function normalizeStickerRotation(value: number): number {
  let next = value % 360;
  if (next > 180) next -= 360;
  if (next < -180) next += 360;
  return Math.round(next * 10) / 10;
}

export function anchorPriority(name: string): number {
  if (name.startsWith('tile:')) return 4;
  if (name.startsWith('block:')) return 3;
  if (name === 'search') return 2;
  if (name === 'header') return 1;
  return 0;
}

/** 找离落点最近的内容锚点：优先瓦片，其次块，再到搜索栏 / 页头 */
export function pickStickerAnchor(
  anchors: ReadonlyMap<string, RectBox>,
  cx: number,
  cy: number,
  pageBox: RectBox,
): { name: string; box: RectBox } {
  let best: { name: string; box: RectBox; distance: number; priority: number } | null = null;
  for (const [name, box] of anchors.entries()) {
    const dx = cx < box.left ? box.left - cx : cx > box.left + box.width ? cx - (box.left + box.width) : 0;
    const dy = cy < box.top ? box.top - cy : cy > box.top + box.height ? cy - (box.top + box.height) : 0;
    const distance = Math.hypot(dx, dy);
    const priority = anchorPriority(name);
    if (
      !best ||
      distance < best.distance - 0.75 ||
      (Math.abs(distance - best.distance) <= 0.75 && priority > best.priority)
    ) {
      best = { name, box, distance, priority };
    }
  }
  return best ? { name: best.name, box: best.box } : { name: 'page', box: pageBox };
}

export function clampStickerCenter(
  cx: number,
  cy: number,
  baseWidth: number,
  baseHeight: number,
  scale: number,
  box: RectBox,
  rotationDeg = 0,
): Point {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const width = baseWidth * scale;
  const height = baseHeight * scale;
  const halfW = (width * cos + height * sin) / 2;
  const halfH = (width * sin + height * cos) / 2;
  const insetX = Math.min(halfW, box.width / 2);
  const insetY = Math.min(halfH, box.height / 2);
  return {
    x: clampNumber(cx, box.left + insetX, box.left + box.width - insetX),
    y: clampNumber(cy, box.top + insetY, box.top + box.height - insetY),
  };
}

/** 图片底部是否在木板内 */
export function readWallBox(page: HTMLElement): RectBox {
  const pageRect = page.getBoundingClientRect();
  const wall = page.querySelector<HTMLElement>('.moment-wall');
  if (!wall) {
    return { left: 0, top: 0, width: Math.max(1, pageRect.width), height: Math.max(1, pageRect.height) };
  }
  const rect = wall.getBoundingClientRect();
  return {
    left: rect.left - pageRect.left,
    top: rect.top - pageRect.top,
    width: Math.max(1, rect.width),
    height: Math.max(1, rect.height),
  };
}

/**
 * 由持久化的 PlacedSticker 反推页面内中心坐标。
 * 锚点存在且未被边界钳制时，与 placementFromStickerCenter 互为精确往返（不跳位）。
 */
export function stickerCenterFromPlacement(
  item: Pick<PlacedSticker, 'anchor' | 'rx' | 'ry' | 'fx' | 'fy' | 'scale'> & { rotation?: number },
  anchors: ReadonlyMap<string, RectBox>,
  pageBox: RectBox,
  baseWidth: number,
  baseHeight: number,
  fallbackToPageFraction: boolean,
  clampBox: RectBox = pageBox,
): Point | null {
  let cx = 0;
  let cy = 0;
  if (item.anchor === 'page') {
    cx = item.rx * pageBox.width;
    cy = item.ry * pageBox.height;
  } else {
    const anchor = anchors.get(item.anchor);
    if (!anchor) {
      if (!fallbackToPageFraction) return null;
      cx = item.fx * pageBox.width;
      cy = item.fy * pageBox.height;
    } else {
      cx = anchor.left + item.rx * anchor.width;
      cy = anchor.top + item.ry * anchor.height;
    }
  }
  return clampStickerCenter(cx, cy, baseWidth, baseHeight, item.scale, clampBox, item.rotation ?? 0);
}

/** 由屏幕预览位姿生成要保存的 PlacedSticker */
export function placementFromStickerCenter(
  base: PlacedSticker,
  cx: number,
  cy: number,
  scale: number,
  rotation: number,
  anchors: ReadonlyMap<string, RectBox>,
  pageBox: RectBox,
): PlacedSticker {
  const picked = pickStickerAnchor(anchors, cx, cy, pageBox);
  const safeScale = clampNumber(scale, 0.3, 3.5);
  let rx: number;
  let ry: number;
  if (picked.name === 'page') {
    rx = cx / Math.max(1, pageBox.width);
    ry = cy / Math.max(1, pageBox.height);
  } else {
    rx = (cx - picked.box.left) / Math.max(1, picked.box.width);
    ry = (cy - picked.box.top) / Math.max(1, picked.box.height);
  }
  return {
    ...base,
    anchor: picked.name,
    rx: clampNumber(rx, -20, 20),
    ry: clampNumber(ry, -20, 20),
    fx: clampNumber(cx / Math.max(1, pageBox.width), 0, 1),
    fy: clampNumber(cy / Math.max(1, pageBox.height), 0, 1),
    scale: safeScale,
    rotation: normalizeStickerRotation(rotation),
  };
}

/* ---------- 单指 / 双指手势连续计算 ---------- */

export function pinchMetrics(points: readonly Point[]): {
  mid: Point;
  distance: number;
  angle: number;
} | null {
  if (points.length < 2) return null;
  const a = points[0];
  const b = points[1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return {
    mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.hypot(dx, dy) || 1,
    angle: Math.atan2(dy, dx),
  };
}

export interface DragGestureBaseline {
  pointer: Point;
  center: Point;
  scale: number;
  rotation: number;
}

export interface PinchGestureBaseline {
  mid: Point;
  distance: number;
  angle: number;
  center: Point;
  scale: number;
  rotation: number;
}

export function previewFromDrag(
  baseline: DragGestureBaseline,
  currentPointer: Point,
  baseWidth: number,
  baseHeight: number,
  pageBox: RectBox,
  clampBox: RectBox = pageBox,
): StickerPose {
  const center = clampStickerCenter(
    baseline.center.x + (currentPointer.x - baseline.pointer.x),
    baseline.center.y + (currentPointer.y - baseline.pointer.y),
    baseWidth,
    baseHeight,
    baseline.scale,
    clampBox,
    baseline.rotation,
  );
  return {
    left: center.x,
    top: center.y,
    scale: baseline.scale,
    rotation: baseline.rotation,
  };
}

export function previewFromPinch(
  baseline: PinchGestureBaseline,
  points: readonly Point[],
  baseWidth: number,
  baseHeight: number,
  pageBox: RectBox,
  clampBox: RectBox = pageBox,
): StickerPose | null {
  const metrics = pinchMetrics(points);
  if (!metrics) return null;
  const scale = clampNumber(baseline.scale * (metrics.distance / Math.max(1, baseline.distance)), 0.3, 3.5);
  const rotation = normalizeStickerRotation(
    baseline.rotation + ((metrics.angle - baseline.angle) * 180) / Math.PI,
  );
  const center = clampStickerCenter(
    baseline.center.x + (metrics.mid.x - baseline.mid.x),
    baseline.center.y + (metrics.mid.y - baseline.mid.y),
    baseWidth,
    baseHeight,
    scale,
    clampBox,
    rotation,
  );
  return { left: center.x, top: center.y, scale, rotation };
}

/**
 * 靠近滚动容器上下边缘时的自动滚动速度（px/帧）：越靠边越快，不在边缘区返回 0。
 */
export function edgeAutoScrollVelocity(
  clientY: number,
  scrollerTop: number,
  scrollerBottom: number,
  edgeZonePx = 76,
  maxSpeedPx = 13,
): number {
  const height = scrollerBottom - scrollerTop;
  if (height <= edgeZonePx * 2) return 0;
  const topDist = clientY - scrollerTop;
  const bottomDist = scrollerBottom - clientY;
  if (topDist < edgeZonePx) {
    const t = clampNumber((edgeZonePx - Math.max(0, topDist)) / edgeZonePx, 0, 1);
    return -maxSpeedPx * t * t;
  }
  if (bottomDist < edgeZonePx) {
    const t = clampNumber((edgeZonePx - Math.max(0, bottomDist)) / edgeZonePx, 0, 1);
    return maxSpeedPx * t * t;
  }
  return 0;
}
