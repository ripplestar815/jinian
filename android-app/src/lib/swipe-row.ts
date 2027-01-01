/** 日程列表行滑动手势的纯函数判定：方向锁、软边界与松手吸附 */

export const SWIPE_LOCK_PX = 10;
export const SWIPE_DIRECTION_RATIO = 1.2;
/** 左滑展开后露出的两个按钮总宽（「明天」84 + 「删除」84） */
export const SWIPE_ACTION_WIDTH = 168;
/** 右滑完成 / 打卡的触发位移 */
export const SWIPE_TOGGLE_DISTANCE = 88;

export type SwipeLock = 'none' | 'horizontal' | 'vertical';

export function decideSwipeLock(dx: number, dy: number): SwipeLock {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax >= SWIPE_LOCK_PX && ax > ay * SWIPE_DIRECTION_RATIO) return 'horizontal';
  if (ay >= SWIPE_LOCK_PX && ay > ax) return 'vertical';
  return 'none';
}

/** 超出范围时按 0.35 阻尼产生橡皮筋手感，并加一道硬上限防止甩得太远 */
export function clampSwipeOffset(
  dx: number,
  baseOffset = 0,
  actionWidth: number = SWIPE_ACTION_WIDTH,
): number {
  const raw = baseOffset + dx;
  const maxRight = SWIPE_TOGGLE_DISTANCE + 36;
  const minLeft = -actionWidth - 32;
  let next = raw;
  if (raw > maxRight) next = maxRight + (raw - maxRight) * 0.35;
  else if (raw < minLeft) next = minLeft + (raw - minLeft) * 0.35;
  return Math.min(SWIPE_TOGGLE_DISTANCE + 100, Math.max(-actionWidth - 80, next));
}

export interface SwipeReleaseResult {
  /** 吸附后的 translateX（px） */
  targetOffset: number;
  /** 是否触发一次完成 / 打卡 */
  triggerToggle: boolean;
  /** 是否保持左滑操作区展开 */
  keepOpen: boolean;
}

export function resolveSwipeRelease(
  offset: number,
  velocityX = 0,
  actionWidth: number = SWIPE_ACTION_WIDTH,
): SwipeReleaseResult {
  if (offset >= SWIPE_TOGGLE_DISTANCE || (offset > 36 && velocityX > 0.45)) {
    return { targetOffset: 0, triggerToggle: true, keepOpen: false };
  }
  if (actionWidth > 0 && (offset <= -actionWidth * 0.5 || (offset < -28 && velocityX < -0.45))) {
    return { targetOffset: -actionWidth, triggerToggle: false, keepOpen: true };
  }
  return { targetOffset: 0, triggerToggle: false, keepOpen: false };
}
