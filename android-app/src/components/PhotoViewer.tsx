import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { registerBackCloser } from '../lib/back';
import { isNativePlatform } from '../lib/platform/env';
import { saveOnePhoto } from '../lib/photo-save';
import {
  applySwipeResistance,
  clampPan,
  doubleTapTransform,
  pinchScale,
  resolveSwipeAxis,
  resolveSwipeRelease,
  stepPhotoIndex,
  zoomTowardPoint,
} from '../lib/photo-viewer-math';
import type { Offset, ViewerTransform } from '../lib/photo-viewer-math';

export interface PhotoViewerItem {
  src: string;
  name: string;
}

interface Props {
  items: PhotoViewerItem[];
  initialIndex?: number;
  onClose: () => void;
}

const DOUBLE_TAP_MS = 320;
const TAP_SLOP_PX = 12;
const SWIPE_ANIM_MS = 230;
const ZOOM_ANIM_MS = 210;

/**
 * 全屏看照片：
 * - 横向滑轨切图：预渲染当前与左右相邻照片，手指在 X 方向 1:1 跟手，左右照片水平并排滑入，不再上下串动；
 * - 方向锁：锁定横向后整段手势只走 X，锁定纵向则本次不横切；
 * - 松手按滑动距离或甩动速度平滑缓出切图（230ms）或橡皮筋回弹，首尾有阻尼且不循环；
 * - 双指围绕中点缩放、双击放大/还原、放大后单指拖动；
 * - 保存按钮保存当前展示/正在切入的这一张（切图动画中点保存也不会存成上一张）；返回键只关大图不穿透底层弹层。
 */
export function PhotoViewer({ items, initialIndex = 0, onClose }: Props) {
  const count = items.length;
  const [index, setIndex] = useState(() => stepPhotoIndex(initialIndex, 0, Math.max(1, count)));
  const [scaleUi, setScaleUi] = useState(1);
  const [stageBox, setStageBox] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth || 360 : 360,
    h: typeof window !== 'undefined' ? Math.max(260, window.innerHeight - 172) : 640,
  }));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const native = isNativePlatform();

  const safeIndex = stepPhotoIndex(index, 0, Math.max(1, count));
  const current = items[safeIndex];

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const currentImgRef = useRef<HTMLImageElement | null>(null);
  const transformRef = useRef<ViewerTransform>({ scale: 1, offset: { x: 0, y: 0 } });
  const dragXRef = useRef(0);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    mode: 'none' | 'single' | 'pinch';
    axis: 'unknown' | 'x' | 'y';
    downX: number;
    downY: number;
    startTrackX: number;
    startOffset: Offset;
    pinchDist: number;
    pinchScale: number;
    pinchOffset: Offset;
    pinchMidX: number;
    pinchMidY: number;
    moved: boolean;
    samples: Array<{ x: number; t: number }>;
  }>({
    mode: 'none',
    axis: 'unknown',
    downX: 0,
    downY: 0,
    startTrackX: 0,
    startOffset: { x: 0, y: 0 },
    pinchDist: 0,
    pinchScale: 1,
    pinchOffset: { x: 0, y: 0 },
    pinchMidX: 0,
    pinchMidY: 0,
    moved: false,
    samples: [],
  });
  const lastTapRef = useRef<{ at: number; x: number; y: number }>({ at: 0, x: 0, y: 0 });
  const animTimerRef = useRef<number | undefined>(undefined);
  const settleTimerRef = useRef<number | undefined>(undefined);
  const zoomAnimTimerRef = useRef<number | undefined>(undefined);
  const animatingSwipeRef = useRef(false);
  const queuedDeltaRef = useRef(0);
  const saveTargetIndexRef = useRef(safeIndex);
  const goToRef = useRef<(delta: number) => void>(() => {});
  const indexRef = useRef(safeIndex);
  indexRef.current = safeIndex;

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const countRef = useRef(count);
  countRef.current = count;
  /** 保存中不响应关闭（返回键/点遮罩/×），避免保存结果提示丢失；给出可见提示 */
  const requestClose = () => {
    if (busyRef.current) {
      setMsg('正在保存，请稍等…');
      return;
    }
    onCloseRef.current();
  };
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  // 大图层自带焦点圈定并标记 own：叠在编辑抽屉上时底层抽屉焦点陷阱让位给大图
  useDialogFocus(rootRef);

  const clearAnimTimer = useCallback(() => {
    if (animTimerRef.current !== undefined) {
      window.clearTimeout(animTimerRef.current);
      animTimerRef.current = undefined;
    }
    queuedDeltaRef.current = 0;
  }, []);

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== undefined) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = undefined;
    }
  }, []);

  const clearZoomAnimTimer = useCallback(() => {
    if (zoomAnimTimerRef.current !== undefined) {
      window.clearTimeout(zoomAnimTimerRef.current);
      zoomAnimTimerRef.current = undefined;
    }
  }, []);

  /** 给滑轨上每个 slide 按「相对当前 index 的槽位」写横向位移（只写 X，永不写 Y） */
  const applyTrackPosition = useCallback((xPx: number, animate: boolean) => {
    const stage = stageRef.current;
    if (!stage) return;
    const w = stage.clientWidth || window.innerWidth || 360;
    stage.classList.toggle('is-track-animating', animate);
    const slides = stage.querySelectorAll<HTMLElement>('.photo-viewer-slide');
    slides.forEach((el) => {
      const itemIdx = Number(el.dataset.slideIndex);
      if (!Number.isFinite(itemIdx)) return;
      const slotOffset = itemIdx - indexRef.current;
      el.style.transform = `translate3d(${(slotOffset * w + xPx).toFixed(2)}px, 0, 0)`;
    });
  }, []);

  const applyTransformToDom = useCallback((animate = false) => {
    const img = currentImgRef.current;
    if (!img) return;
    img.classList.toggle('is-zoom-animating', animate);
    const { scale, offset } = transformRef.current;
    img.style.transform = `translate3d(${offset.x.toFixed(1)}px, ${offset.y.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
  }, []);

  // 相邻预渲染窗口键：窗口内新挂载的 slide 在绘制前同步写好横向位置（不靠 React 内联 transform）
  const slotWindowKey = `${Math.max(0, safeIndex - 1)}:${Math.min(count, safeIndex + 2)}`;

  // 统一出队接续下一段动画：只在本张 DOM 窗口已挂载并定位好之后调用（由 useLayoutEffect 或边界回弹 timer 调用）
  const drainQueuedDelta = useCallback(() => {
    const queued = queuedDeltaRef.current;
    queuedDeltaRef.current = 0;
    if (queued !== 0 && pointersRef.current.size === 0) {
      goToRef.current(queued);
    }
  }, []);

  // index 或预渲染窗口变化后在浏览器绘制前把滑轨与缩放同步归位，彻底杜绝「先画一帧旧位置再跳回」；
  // 队列也在此处消费：React 已提交新 safeIndex、新相邻 slide 已挂载并写好位移后再启动下一次切图
  useLayoutEffect(() => {
    dragXRef.current = 0;
    transformRef.current = { scale: 1, offset: { x: 0, y: 0 } };
    animatingSwipeRef.current = false;
    saveTargetIndexRef.current = safeIndex;
    setScaleUi(1);
    applyTrackPosition(0, false);
    applyTransformToDom(false);
    drainQueuedDelta();
  }, [safeIndex, slotWindowKey, applyTrackPosition, applyTransformToDom, drainQueuedDelta]);

  // 窗口重挂载补齐定位（例如安全索引不变但相邻预渲染范围变化时）
  useLayoutEffect(() => {
    if (!animatingSwipeRef.current) applyTrackPosition(dragXRef.current, false);
  }, [slotWindowKey, applyTrackPosition]);

  // ResizeObserver 监听舞台实测宽高驱动 state：横竖屏/折叠屏旋转后 img 内联 maxWidth/maxHeight 立即跟随新舞台
  useLayoutEffect(() => {
    const updateStage = () => {
      const el = stageRef.current;
      if (!el) return;
      const w = el.clientWidth || window.innerWidth || 360;
      const h = el.clientHeight || Math.max(260, window.innerHeight - 172) || 640;
      setStageBox((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      if (!animatingSwipeRef.current) applyTrackPosition(dragXRef.current, false);
    };
    updateStage();
    const el = stageRef.current;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateStage) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener('resize', updateStage);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', updateStage);
    };
  }, [applyTrackPosition]);

  const goTo = useCallback(
    (delta: number) => {
      if (delta === 0) return;
      if (animatingSwipeRef.current) {
        // 切图动画中连点：合并最近一次方向，等当前这一张落位后再平滑接续下一张（只留 ±1 预渲染窗口内的滑片）
        queuedDeltaRef.current = delta > 0 ? 1 : -1;
        return;
      }
      clearAnimTimer();
      clearSettleTimer();
      clearZoomAnimTimer();
      const prevIdx = indexRef.current;
      const target = stepPhotoIndex(prevIdx, delta, Math.max(1, countRef.current));
      if (target === prevIdx) {
        // 到头：橡皮筋轻弹回原位，不循环也不生硬闪切；回弹期间连点的意图在回弹收尾统一 drain（不丢队列）
        animatingSwipeRef.current = true;
        applyTrackPosition(0, true);
        animTimerRef.current = window.setTimeout(() => {
          animTimerRef.current = undefined;
          animatingSwipeRef.current = false;
          dragXRef.current = 0;
          applyTrackPosition(0, false);
          drainQueuedDelta();
        }, SWIPE_ANIM_MS);
        return;
      }
      setMsg(null);
      const size = stageRef.current
        ? { width: stageRef.current.clientWidth || 360, height: stageRef.current.clientHeight || 640 }
        : { width: 360, height: 640 };
      // 切图时把缩放复位（不带着放大状态切过去，避免下一张位置错乱）
      transformRef.current = { scale: 1, offset: { x: 0, y: 0 } };
      if (currentImgRef.current) {
        currentImgRef.current.classList.remove('is-zoom-animating');
        currentImgRef.current.style.transform = '';
      }
      animatingSwipeRef.current = true;
      saveTargetIndexRef.current = target;
      dragXRef.current = -delta * size.width;
      applyTrackPosition(-delta * size.width, true);
      animTimerRef.current = window.setTimeout(() => {
        animTimerRef.current = undefined;
        indexRef.current = target;
        // 不在 timer 里直接定位/用 rAF 接续：交给 [safeIndex] 的 useLayoutEffect 在新窗口挂载定位后再 drain 队列
        setIndex(target);
      }, SWIPE_ANIM_MS);
    },
    [applyTrackPosition, clearAnimTimer, clearSettleTimer, clearZoomAnimTimer, drainQueuedDelta],
  );
  goToRef.current = goTo;

  useEffect(() => {
    return registerBackCloser(() => {
      if (busyRef.current) {
        setMsg('正在保存，请稍等…');
        return false;
      }
      onCloseRef.current();
      return true;
    });
  }, []);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        requestCloseRef.current();
      } else if (event.key === 'ArrowLeft' && countRef.current > 1) {
        goTo(-1);
      } else if (event.key === 'ArrowRight' && countRef.current > 1) {
        goTo(1);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = prevOverflow;
      clearAnimTimer();
      clearSettleTimer();
      clearZoomAnimTimer();
    };
  }, [goTo, clearAnimTimer, clearSettleTimer, clearZoomAnimTimer]);

  function stageSize() {
    const el = stageRef.current;
    return el ? { width: el.clientWidth || 360, height: el.clientHeight || 640 } : { width: 360, height: 640 };
  }

  function centerRelative(clientX: number, clientY: number): Offset {
    const el = stageRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: clientX - (rect.left + rect.width / 2),
      y: clientY - (rect.top + rect.height / 2),
    };
  }

  function beginPinch() {
    const pts = Array.from(pointersRef.current.values());
    if (pts.length < 2) return;
    const a = pts[0] as { x: number; y: number };
    const b = pts[1] as { x: number; y: number };
    const mid = centerRelative((a.x + b.x) / 2, (a.y + b.y) / 2);
    const g = gestureRef.current;
    g.mode = 'pinch';
    g.axis = 'unknown';
    g.pinchDist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    g.pinchScale = transformRef.current.scale;
    g.pinchOffset = { ...transformRef.current.offset };
    g.pinchMidX = mid.x;
    g.pinchMidY = mid.y;
    g.moved = true;
    clearAnimTimer();
    clearZoomAnimTimer();
    applyTransformToDom(false);
    // 进入捏合时把未切完的横向拖动平滑收回当前照片
    dragXRef.current = 0;
    applyTrackPosition(0, true);
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 指针已释放时忽略
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    clearAnimTimer();
    clearSettleTimer();
    clearZoomAnimTimer();
    applyTransformToDom(false);
    // 手指按下打断切图动画/开始拖动时先把保存目标收回当前 committed 照片；
    // 若随后松手真的切走，goTo 会把它更新成新目标，避免「打断后弹回原图却存了下一张」
    saveTargetIndexRef.current = indexRef.current;
    const wasAnimating =
      animatingSwipeRef.current || !!stageRef.current?.classList.contains('is-track-animating');
    animatingSwipeRef.current = false;
    let startTrackX = 0;
    if (wasAnimating) {
      // 动画（切图或回弹）中途手指按下：读出当前张屏幕实际矩阵位移，原地停住接着跟手，不往回跳
      const curSlide = stageRef.current?.querySelector<HTMLElement>(
        `.photo-viewer-slide[data-slide-index="${indexRef.current}"]`,
      );
      const rawTransform = curSlide ? getComputedStyle(curSlide).transform : '';
      const m3 = rawTransform.match(/matrix3d\(([^)]+)\)/);
      const m2 = rawTransform.match(/matrix\(([^)]+)\)/);
      if (m3) {
        const parts = m3[1].split(',').map((s) => parseFloat(s));
        if (Number.isFinite(parts[12])) startTrackX = parts[12] as number;
      } else if (m2) {
        const parts = m2[1].split(',').map((s) => parseFloat(s));
        if (Number.isFinite(parts[4])) startTrackX = parts[4] as number;
      }
    } else if (pointersRef.current.size >= 2) {
      // 横向拖动中第二指落下：沿用当前跟手位移再交给 beginPinch 平滑收回，避免瞬跳回中间
      startTrackX = dragXRef.current;
    }
    const g = gestureRef.current;
    g.startTrackX = startTrackX;
    dragXRef.current = startTrackX;
    applyTrackPosition(startTrackX, false);
    if (pointersRef.current.size >= 2) {
      beginPinch();
      return;
    }
    g.mode = 'single';
    g.axis = 'unknown';
    g.downX = event.clientX;
    g.downY = event.clientY;
    g.startOffset = { ...transformRef.current.offset };
    g.moved = false;
    g.samples = [{ x: event.clientX, t: performance.now() }];
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gestureRef.current;
    const size = stageSize();

    if (pointersRef.current.size >= 2 && g.mode !== 'pinch') beginPinch();

    if (g.mode === 'pinch' && pointersRef.current.size >= 2) {
      const pts = Array.from(pointersRef.current.values());
      const a = pts[0] as { x: number; y: number };
      const b = pts[1] as { x: number; y: number };
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const mid = centerRelative((a.x + b.x) / 2, (a.y + b.y) / 2);
      const nextScale = pinchScale(g.pinchScale, g.pinchDist, dist);
      const anchored = zoomTowardPoint(
        { scale: g.pinchScale, offset: g.pinchOffset },
        nextScale,
        { x: g.pinchMidX, y: g.pinchMidY },
        size,
      );
      const offset = clampPan(
        { x: anchored.offset.x + (mid.x - g.pinchMidX), y: anchored.offset.y + (mid.y - g.pinchMidY) },
        size,
        nextScale,
      );
      transformRef.current = { scale: nextScale, offset };
      applyTransformToDom(false);
      return;
    }

    if (g.mode !== 'single') return;
    const dx = event.clientX - g.downX;
    const dy = event.clientY - g.downY;
    if (Math.hypot(dx, dy) > TAP_SLOP_PX) g.moved = true;

    if (transformRef.current.scale > 1.05) {
      const offset = clampPan(
        { x: g.startOffset.x + dx, y: g.startOffset.y + dy },
        size,
        transformRef.current.scale,
      );
      transformRef.current = { ...transformRef.current, offset };
      applyTransformToDom(false);
      return;
    }

    if (g.axis === 'unknown') {
      const axis = resolveSwipeAxis(dx, dy);
      if (axis !== null) g.axis = axis;
    }
    if (g.axis === 'x' && countRef.current > 1) {
      const now = performance.now();
      g.samples.push({ x: event.clientX, t: now });
      g.samples = g.samples.filter((s) => now - s.t <= 90);
      const nextX = applySwipeResistance(g.startTrackX + dx, indexRef.current, countRef.current, size.width);
      dragXRef.current = nextX;
      applyTrackPosition(nextX, false);
    }
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.delete(event.pointerId);
    const g = gestureRef.current;
    if (pointersRef.current.size > 0) {
      if (pointersRef.current.size === 1) {
        const remaining = Array.from(pointersRef.current.values())[0] as { x: number; y: number };
        g.mode = 'single';
        g.axis = 'y';
        g.downX = remaining.x;
        g.downY = remaining.y;
        g.startOffset = { ...transformRef.current.offset };
        g.moved = true;
      }
      return;
    }
    g.mode = 'none';
    const size = stageSize();
    // 系统取消（边滑返回 / 来电 / 分屏）不提交切图与双击：只把位移与缩放平滑回弹到合法位置
    if (Math.abs(dragXRef.current) > 0.5 || animatingSwipeRef.current) {
      dragXRef.current = 0;
      animatingSwipeRef.current = true;
      applyTrackPosition(0, true);
      clearSettleTimer();
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = undefined;
        animatingSwipeRef.current = false;
        applyTrackPosition(0, false);
      }, SWIPE_ANIM_MS);
    }
    if (transformRef.current.scale <= 1.05) {
      transformRef.current = { scale: 1, offset: { x: 0, y: 0 } };
    } else {
      transformRef.current = {
        scale: transformRef.current.scale,
        offset: clampPan(transformRef.current.offset, size, transformRef.current.scale),
      };
    }
    setScaleUi(transformRef.current.scale);
    runZoomAnimation();
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.delete(event.pointerId);
    const g = gestureRef.current;
    const size = stageSize();

    if (pointersRef.current.size === 1) {
      const remaining = Array.from(pointersRef.current.values())[0] as { x: number; y: number };
      g.mode = 'single';
      g.axis = 'y';
      g.downX = remaining.x;
      g.downY = remaining.y;
      g.startOffset = { ...transformRef.current.offset };
      g.moved = true;
      return;
    }
    if (pointersRef.current.size > 0) return;

    const wasMode = g.mode;
    g.mode = 'none';
    const dx = event.clientX - g.downX;
    const dy = event.clientY - g.downY;
    let didSwipeHandling = false;

    if (wasMode === 'single' && transformRef.current.scale <= 1.05) {
      const now = performance.now();
      const recent = g.samples.filter((s) => now - s.t <= 100);
      let vx = 0;
      if (recent.length >= 2) {
        const first = recent[0];
        const last = recent[recent.length - 1];
        vx = (last.x - first.x) / Math.max(1, last.t - first.t);
      }
      const isHorizontalGesture = g.axis === 'x';
      const effectiveDx = isHorizontalGesture ? g.startTrackX + dx : 0;
      const delta = resolveSwipeRelease({
        dx: effectiveDx,
        // P1-3：已锁定横向方向锁后，松手判定不再拿手指末端竖向偏移否决横向切图
        dy: isHorizontalGesture ? 0 : dy,
        vx: isHorizontalGesture ? vx : 0,
        width: size.width,
        index: indexRef.current,
        count: countRef.current,
      });
      if (delta !== 0) {
        goTo(delta);
        didSwipeHandling = true;
      } else if (isHorizontalGesture || Math.abs(dragXRef.current) > 0.5) {
        dragXRef.current = 0;
        animatingSwipeRef.current = true;
        applyTrackPosition(0, true);
        settleTimerRef.current = window.setTimeout(() => {
          settleTimerRef.current = undefined;
          animatingSwipeRef.current = false;
          applyTrackPosition(0, false);
        }, SWIPE_ANIM_MS);
        didSwipeHandling = true;
      }
    }

    if (!didSwipeHandling || transformRef.current.scale > 1.05) {
      if (transformRef.current.scale <= 1.05) {
        transformRef.current = { scale: 1, offset: { x: 0, y: 0 } };
      } else {
        transformRef.current = {
          scale: transformRef.current.scale,
          offset: clampPan(transformRef.current.offset, size, transformRef.current.scale),
        };
      }
      setScaleUi(transformRef.current.scale);
      runZoomAnimation();
    }

    // 双击放大 / 还原（只认手指触屏或鼠标主键短按抬起）
    if (wasMode === 'single' && !g.moved && event.type === 'pointerup') {
      const now = performance.now();
      const prev = lastTapRef.current;
      const pt = centerRelative(event.clientX, event.clientY);
      if (
        now - prev.at <= DOUBLE_TAP_MS &&
        Math.hypot(event.clientX - prev.x, event.clientY - prev.y) <= 32
      ) {
        lastTapRef.current = { at: 0, x: 0, y: 0 };
        const next = doubleTapTransform(transformRef.current, pt, size);
        transformRef.current = next;
        setScaleUi(next.scale);
        runZoomAnimation();
      } else {
        lastTapRef.current = { at: now, x: event.clientX, y: event.clientY };
      }
    }
  }

  /** 双击/松手缩放缓动：class 完全由 DOM 控制不被 React 重渲染移除，计时器入 ref 并在新手势/卸载时清理 */
  function runZoomAnimation() {
    clearZoomAnimTimer();
    applyTransformToDom(true);
    zoomAnimTimerRef.current = window.setTimeout(() => {
      zoomAnimTimerRef.current = undefined;
      applyTransformToDom(false);
    }, ZOOM_ANIM_MS);
  }

  async function handleSave(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (!current || busy) return;
    const targetItem = items[stepPhotoIndex(saveTargetIndexRef.current, 0, Math.max(1, count))] ?? current;
    setBusy(true);
    setMsg(null);
    try {
      const { saved, canceled } = await saveOnePhoto(targetItem.src, targetItem.name);
      if (canceled) setMsg('已取消，没有保存');
      else if (saved > 0) setMsg(native ? '已保存到相册' : '已下载');
      else setMsg('保存失败，请重试');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '保存失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  if (!current) return null;

  // 只渲染当前及左右各一张（越界不渲染，到头不循环）；key 用真实照片下标，切图后同张 DOM 复用不闪图
  const windowIndices: number[] = [];
  for (const offset of [-1, 0, 1]) {
    const itemIdx = safeIndex + offset;
    if (itemIdx >= 0 && itemIdx < count) windowIndices.push(itemIdx);
  }
  // 舞台实测像素宽高（由 ResizeObserver 驱动 state）：直接给每张 img 内联像素 maxWidth/maxHeight，旋转后立即更新
  const stageW = stageBox.w;
  const stageH = stageBox.h;

  return createPortal(
    <div
      ref={rootRef}
      data-focus-trap="own"
      className="moment-zoom photo-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="看大图"
      onClick={() => requestCloseRef.current()}
    >
      <div
        ref={stageRef}
        className="photo-viewer-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onClick={(event) => event.stopPropagation()}
      >
        {windowIndices.map((itemIdx) => {
          const item = items[itemIdx];
          const isCurrent = itemIdx === safeIndex;
          return (
            <div
              key={itemIdx}
              data-slide-index={itemIdx}
              className={`photo-viewer-slide${isCurrent ? ' is-current' : ''}`}
            >
              <img
                ref={isCurrent ? currentImgRef : undefined}
                src={item.src}
                alt={`照片 ${itemIdx + 1}`}
                draggable={false}
                style={{
                  maxWidth: `${Math.round(stageW)}px`,
                  maxHeight: `${Math.round(stageH)}px`,
                }}
              />
            </div>
          );
        })}
        {count > 1 && scaleUi <= 1.05 ? (
          <>
            <button
              type="button"
              className="photo-viewer-nav is-prev"
              aria-label="上一张照片"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                goTo(-1);
              }}
            >
              ‹
            </button>
            <button
              type="button"
              className="photo-viewer-nav is-next"
              aria-label="下一张照片"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                goTo(1);
              }}
            >
              ›
            </button>
          </>
        ) : null}
      </div>
      {count > 1 ? (
        <div className="photo-viewer-count" aria-live="polite">
          {safeIndex + 1} / {count}
        </div>
      ) : null}
      <button
        type="button"
        className="moment-zoom-close"
        onClick={(event) => {
          event.stopPropagation();
          requestCloseRef.current();
        }}
        aria-label="关闭"
      >
        ✕
      </button>
      <div className="photo-viewer-bar" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="btn-primary photo-viewer-save" disabled={busy} onClick={handleSave}>
          {busy ? '保存中…' : native ? '保存到相册' : '下载这张'}
        </button>
        {msg ? <p className="photo-viewer-msg">{msg}</p> : null}
        <p className="photo-viewer-tip">
          {count > 1 ? '左右滑切换 · 双击放大 · 双指缩放' : '双击放大 · 双指缩放 · 放大后可拖动'}
        </p>
      </div>
    </div>,
    document.body,
  );
}
