/** 越界缓冲的边界判定和阻尼。 */

/** 越界缓冲的最大拖出距离（px）。到顶 / 到底继续滑，最多拖这么远 */
export const OVERSCROLL_MAX = 64;

/** 内容未满一屏时，向上推（底部越界）的最大位移（px），避免把页头顶入顶部状态栏 */
export const OVERSCROLL_SHORT_BOTTOM_MAX = 24;

/** 回弹动画时长（ms） */
export const OVERSCROLL_SETTLE_MS = 300;

/** 判定「已在边界」的容差（px）：滚动位置和边界差不到这么多就算贴边 */
export const EDGE_EPSILON = 1;

/** 纵向拖动多远才认定为「拖」而不是「点」（px） */
export const DRAG_THRESHOLD = 4;

export type Edge = 'top' | 'bottom';

export interface ScrollMetrics {
  /** 当前滚动位置 */
  scrollTop: number;
  /** 可视高度 */
  clientHeight: number;
  /** 内容总高度 */
  scrollHeight: number;
}

/** 内容是否已经到底（留 1px 容差，避免小数高度永远判不到底） */
export function atBottom(m: ScrollMetrics): boolean {
  return m.scrollTop + m.clientHeight >= m.scrollHeight - EDGE_EPSILON;
}

/** 内容是否已经到顶 */
export function atTop(m: ScrollMetrics): boolean {
  return m.scrollTop <= EDGE_EPSILON;
}

/** 内容是否根本不可滚动（比容器矮）：这种状态下往两边拖都算越界 */
export function notScrollable(m: ScrollMetrics): boolean {
  return m.scrollHeight <= m.clientHeight + EDGE_EPSILON;
}

/**
 * 拖动方向是否与越界方向一致。
 *
 * 手指往下拉（deltaY > 0）会把内容往下拽 —— 只有已经在顶部时才是越界；
 * 手指往上推（deltaY < 0）同理，只有已在底部时才是越界。
 * 方向不匹配时返回 null：这次移动交给浏览器正常滚动。
 */
export function edgeFor(deltaY: number, m: ScrollMetrics): Edge | null {
  if (deltaY === 0) return null;
  if (notScrollable(m)) return deltaY > 0 ? 'top' : 'bottom';
  if (deltaY > 0 && atTop(m)) return 'top';
  if (deltaY < 0 && atBottom(m)) return 'bottom';
  return null;
}

/** 保留拖动方向，位移随拖动增大并逐渐接近上限。 */
export function damp(raw: number, max: number = OVERSCROLL_MAX): number {
  if (max <= 0) return 0;
  const distance = Math.abs(raw);
  if (distance <= 0) return 0;
  const eased = 1 - 1 / ((distance / max) * 0.48 + 1);
  return Math.sign(raw) * eased * max;
}
/** 一条正在回弹的动画及其目标元素：中断时靠 target 把内联 translate 归零。 */
export interface SettlingItem {
  animation: Pick<Animation, 'cancel' | 'onfinish' | 'effect'>;
  target: HTMLElement;
}

/**
 * 中断回弹并立即归位。
 *
 * 不能只依赖 `animation.onfinish` 清理内联 translate：用户在中途再次触摸时，
 * `clearSettle()` 会先置空 onfinish 再 cancel，动画不会触发 finish，元素就会
 * 停在拖动偏移处。所以取消动画后必须直接清掉目标元素的内联 translate。
 */
export function releaseSettlings(items: SettlingItem[]): void {
  for (const item of items) {
    item.animation.onfinish = null;
    item.animation.cancel();
    item.target.style.removeProperty('translate');
  }
  items.length = 0;
}
