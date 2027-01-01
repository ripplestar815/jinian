import { useEffect } from 'react';
import {
  DRAG_THRESHOLD,
  OVERSCROLL_MAX,
  OVERSCROLL_SHORT_BOTTOM_MAX,
  clampScrollTop,
  estimateFingerVelocity,
  inEdgeTakeoverZone,
  maxScrollOf,
  notScrollable,
  releasePhysics,
  renderPhysics,
  renderVirtualPos,
  stepPhysics,
  visualOffsetToVirtualPos,
} from '../lib/overscroll.ts';
import type { ScrollMetrics, ScrollPhysicsState } from '../lib/overscroll.ts';

const SELECTOR = '.main, .side-pane, .sheet-body, .policy-box, .sticker-maker-stage';
/** 自带独立拖动手势或系统弹层的元素：绝不接管它们的触摸 */
const EXCLUDE_SELECTOR = '.time-pop, .date-pop, input[type="range"], .is-dragging';

/** 内容不足一屏（不可滚动）时向上推用安卓的短页上限，避免页头顶进状态栏；其余情况统一用 OVERSCROLL_MAX */
function bottomMaxOf(m: ScrollMetrics): number {
  return notScrollable(m) ? OVERSCROLL_SHORT_BOTTOM_MAX : OVERSCROLL_MAX;
}

/** touch-action: none 不继承，事件目标常是内部按钮；沿祖先链查到有 none 的元素就不接管 */
function hasTouchActionNone(node: Element | null): boolean {
  for (let el = node; el; el = el.parentElement) {
    if (getComputedStyle(el).touchAction === 'none') return true;
  }
  return false;
}

function metricsOf(node: HTMLElement): ScrollMetrics {
  return {
    scrollTop: node.scrollTop,
    clientHeight: node.clientHeight,
    scrollHeight: node.scrollHeight,
  };
}

function resolveContainer(event: TouchEvent, touch: Touch): HTMLElement | null {
  const target = event.target;
  const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  return (
    element?.closest<HTMLElement>(SELECTOR) ??
    document.elementFromPoint(touch.clientX, touch.clientY)?.closest<HTMLElement>(SELECTOR) ??
    null
  );
}

function visibleChildren(node: HTMLElement): HTMLElement[] {
  return Array.from(node.children).filter(
    (child): child is HTMLElement => child instanceof HTMLElement && child.getClientRects().length > 0,
  );
}

interface Session {
  node: HTMLElement;
  target: Element | null;
  phase: 'tracking' | 'driving';
  startX: number;
  startY: number;
  /** 拖动起点的虚拟滚动坐标（回弹中二次按住接管时等于当前视觉位置反解出的坐标） */
  baseVirtual: number;
  /** 本次接管是否是在回弹途中按住已有位移续接 */
  caught: boolean;
  virtualPos: number;
  samples: Array<{ t: number; y: number }>;
}

/**
 * 越界缓冲与惯性手感：
 * - 列表中段正常滑动完全交还原生浏览器（含原生惯性），零干预；
 * - 离顶 / 离底 120px 接管带内，纵向拖动由连续虚拟坐标驱动：正常段 1:1 跟手写 scrollTop，
 *   越过边界沿同一坐标渐入阻尼橡皮筋，彻底消除「离顶一点下拉死顶」和「原生/位移双动」；
 * - 松手后正常段走摩擦惯性、越界段走阻尼弹簧，跨界双向连续交接，过渡无台阶；
 * - 回弹途中再次按住：内容停在指尖不跳动，松手后继续归位；切页或外部设置 scrollTop 立即让位。
 */
export function useOverscroll() {
  useEffect(() => {
    let session: Session | null = null;
    let physics: ScrollPhysicsState | null = null;
    let loopNode: HTMLElement | null = null;
    let painted: HTMLElement[] = [];
    let visualNow = 0;
    let lastWrittenScrollTop = 0;
    let lastTick = 0;
    let rafId = 0;

    const prefersReducedMotion = () =>
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const stopLoop = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    };

    /** 用同一个容器指标初始化松手物理，短页底部越界上限保持一致 */
    const releaseAt = (node: HTMLElement, virtualPos: number, fingerVy: number) => {
      const m = metricsOf(node);
      return releasePhysics(virtualPos, fingerVy, maxScrollOf(m), OVERSCROLL_MAX, bottomMaxOf(m));
    };

    const clearElementPaint = (el: HTMLElement) => {
      el.style.removeProperty('translate');
      el.style.removeProperty('will-change');
    };

    const clearAllPaint = () => {
      for (const el of painted) {
        if (el.isConnected) clearElementPaint(el);
      }
      painted = [];
      visualNow = 0;
    };

    const applyFrame = (node: HTMLElement, scrollTop: number, translate: number) => {
      const targets = visibleChildren(node);
      const stale = painted.filter((el) => !targets.includes(el));
      for (const el of stale) clearElementPaint(el);

      const cleanTranslate = Math.abs(translate) < 0.05 ? 0 : translate;
      const cleanScroll = Math.abs(scrollTop) < 0.05 ? 0 : scrollTop;
      if (Math.abs(node.scrollTop - cleanScroll) > 0.001) {
        node.scrollTop = cleanScroll;
      }
      lastWrittenScrollTop = node.scrollTop;

      for (const el of targets) {
        if (cleanTranslate === 0) {
          if (el.style.translate) clearElementPaint(el);
        } else {
          el.style.translate = `0 ${cleanTranslate.toFixed(2)}px`;
          el.style.willChange = 'transform';
        }
      }
      painted = cleanTranslate === 0 ? [] : targets;
      visualNow = cleanTranslate;
    };

    const renderAndApplyState = (node: HTMLElement, state: ScrollPhysicsState) => {
      const m = metricsOf(node);
      const frame = renderPhysics(state, m, OVERSCROLL_MAX, bottomMaxOf(m));
      applyFrame(node, frame.scrollTop, frame.translate);
    };

    const tick = (now: number) => {
      rafId = 0;
      if (!physics || !loopNode) return;
      if (!loopNode.isConnected) {
        clearAllPaint();
        physics = null;
        loopNode = null;
        return;
      }

      // 外部代码主动改了 scrollTop（例如切页恢复记忆位置、回到顶部），立即交出让位
      if (Math.abs(loopNode.scrollTop - lastWrittenScrollTop) > 3) {
        clearAllPaint();
        physics = null;
        loopNode = null;
        return;
      }

      const dt = Math.max(0.001, Math.min(0.032, (now - lastTick) / 1000));
      lastTick = now;

      if (prefersReducedMotion()) {
        physics = null;
        clearAllPaint();
        applyFrame(loopNode, clampScrollTop(loopNode.scrollTop, metricsOf(loopNode)), 0);
        loopNode = null;
        return;
      }

      const tickMetrics = metricsOf(loopNode);
      physics = stepPhysics(physics, tickMetrics, dt, OVERSCROLL_MAX, bottomMaxOf(tickMetrics));
      renderAndApplyState(loopNode, physics);

      if (physics.settled) {
        physics = null;
        loopNode = null;
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    const startLoop = (node: HTMLElement, initial: ScrollPhysicsState) => {
      stopLoop();
      // 若旧视图还有残留 translate，先收干净
      clearAllPaint();

      const m = metricsOf(node);
      if (prefersReducedMotion()) {
        const restScroll =
          initial.mode === 'band'
            ? initial.edge === 'top'
              ? 0
              : maxScrollOf(m)
            : clampScrollTop(initial.virtualPos, m);
        applyFrame(node, restScroll, 0);
        physics = null;
        loopNode = null;
        return;
      }

      // 先把接管瞬间的当前帧渲染出来，保证松手瞬间零跳变
      loopNode = node;
      physics = initial;
      renderAndApplyState(node, initial);
      if (initial.settled) {
        physics = null;
        loopNode = null;
        return;
      }
      lastTick = performance.now();
      if (!rafId) rafId = requestAnimationFrame(tick);
    };

    const pushSample = (s: Session, t: number, y: number) => {
      s.samples.push({ t, y });
      const cutoff = t - 120;
      while (s.samples.length > 2 && s.samples[0].t < cutoff) s.samples.shift();
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        if (session?.phase === 'driving') {
          const s = session;
          session = null;
          startLoop(s.node, releaseAt(s.node, s.virtualPos, 0));
        } else {
          session = null;
        }
        return;
      }

      const touch = event.touches[0];
      const origin = event.target instanceof Element ? event.target : null;

      if (origin?.closest(EXCLUDE_SELECTOR) || hasTouchActionNone(origin)) {
        session = null;
        return;
      }

      const node = resolveContainer(event, touch);
      if (!node) {
        // 点在滚动容器之外（例如底部导航切页）：立刻清掉残留位移，保证新页面干净
        stopLoop();
        physics = null;
        loopNode = null;
        clearAllPaint();
        session = null;
        return;
      }

      // 若该容器正在惯性滑行或弹簧回弹，手指按下立刻停住跟随指尖，不硬切位置
      const wasLoopingHere = rafId !== 0 && loopNode === node;
      const frozenVisual = visualNow;
      if (rafId) stopLoop();
      physics = null;
      loopNode = null;

      if (!wasLoopingHere && Math.abs(frozenVisual) >= 0.05) {
        // 非循环中的静态残留也应先归位清理
        clearAllPaint();
      }

      const m = metricsOf(node);
      const maxScroll = maxScrollOf(m);
      const caught = Math.abs(visualNow) >= 0.05;
      const baseVirtual = caught
        ? visualOffsetToVirtualPos(visualNow, maxScroll, OVERSCROLL_MAX, bottomMaxOf(m))
        : node.scrollTop;

      const now = performance.now();
      session = {
        node,
        target: origin,
        phase: 'tracking',
        startX: touch.clientX,
        startY: touch.clientY,
        baseVirtual,
        caught,
        virtualPos: baseVirtual,
        samples: [{ t: now, y: touch.clientY }],
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        if (session?.phase === 'driving') {
          const s = session;
          session = null;
          startLoop(s.node, releaseAt(s.node, s.virtualPos, 0));
        } else {
          session = null;
        }
        return;
      }

      const s = session;
      if (!s) return;

      if (!s.node.isConnected || s.target?.closest('.is-dragging')) {
        if (!s.node.isConnected) {
          if (s.phase === 'driving') {
            startLoop(s.node, releaseAt(s.node, s.virtualPos, 0));
          } else if (s.caught) {
            startLoop(s.node, releaseAt(s.node, s.baseVirtual, 0));
          }
        } else {
          // 照片 / 贴纸进入拖拽手势：立即清掉越界位移并交出，不启动回弹循环和拖拽抢位移
          stopLoop();
          physics = null;
          loopNode = null;
          clearAllPaint();
        }
        session = null;
        return;
      }

      const touch = event.touches[0];
      const x = touch.clientX;
      const y = touch.clientY;
      const dx = x - s.startX;
      const dy = y - s.startY;
      const now = performance.now();

      if (s.phase === 'tracking') {
        // 明显的横向手势（如设置标签栏左右滑）交还原生
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          if (s.caught) {
            startLoop(s.node, releaseAt(s.node, s.baseVirtual, 0));
          }
          session = null;
          return;
        }

        const threshold = s.caught ? 2 : DRAG_THRESHOLD;
        if (Math.abs(dy) < threshold) return;

        // 横向分量占优时尚未确定纵向意图：若横向已拉得很开则放弃
        if (Math.abs(dy) < Math.abs(dx)) {
          if (Math.abs(dx) > 12) {
            if (s.caught) {
              startLoop(s.node, releaseAt(s.node, s.baseVirtual, 0));
            }
            session = null;
          }
          return;
        }

        // 列表中段正常纵向滑动不接管，交给浏览器原生滚动与惯性
        if (!s.caught && !inEdgeTakeoverZone(metricsOf(s.node))) {
          session = null;
          return;
        }

        if (!event.cancelable) {
          if (s.caught) {
            startLoop(s.node, releaseAt(s.node, s.baseVirtual, 0));
          }
          session = null;
          return;
        }

        event.preventDefault();
        s.phase = 'driving';
        s.virtualPos = s.baseVirtual - dy;
        s.samples = [{ t: now, y }];
        const m = metricsOf(s.node);
        const frame = renderVirtualPos(s.virtualPos, maxScrollOf(m), OVERSCROLL_MAX, bottomMaxOf(m));
        applyFrame(s.node, frame.scrollTop, frame.translate);
        return;
      }

      // phase === 'driving'
      if (!event.cancelable) {
        // 系统手势等极端情况原生强抢滚动：不叠加位移，把已有视觉拉出柔和弹回
        const currentVisual = visualNow;
        session = null;
        if (Math.abs(currentVisual) >= 0.05) {
          const m = metricsOf(s.node);
          const bottomMax = bottomMaxOf(m);
          startLoop(
            s.node,
            releasePhysics(
              visualOffsetToVirtualPos(currentVisual, maxScrollOf(m), OVERSCROLL_MAX, bottomMax),
              0,
              maxScrollOf(m),
              OVERSCROLL_MAX,
              bottomMax,
            ),
          );
        }
        return;
      }

      event.preventDefault();
      pushSample(s, now, y);
      s.virtualPos = s.baseVirtual - dy;
      const m = metricsOf(s.node);
      const frame = renderVirtualPos(s.virtualPos, maxScrollOf(m), OVERSCROLL_MAX, bottomMaxOf(m));
      applyFrame(s.node, frame.scrollTop, frame.translate);
    };

    const onTouchEnd = (event: TouchEvent) => {
      const s = session;
      session = null;
      if (!s) return;
      const cancelled = event.type === 'touchcancel';

      if (s.phase === 'driving') {
        const now = performance.now();
        const fingerVy = cancelled ? 0 : estimateFingerVelocity(s.samples, now);
        startLoop(s.node, releaseAt(s.node, s.virtualPos, fingerVy));
        return;
      }

      if (s.caught && s.node.isConnected) {
        // 回弹中按住没移动就松手：从当前按停的位置继续柔和归位
        startLoop(s.node, releaseAt(s.node, s.baseVirtual, 0));
      }
    };

    // WebView 实机与移动端浏览器均通过 document 捕获阶段监听统一接管边缘手势
    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
    document.addEventListener('touchend', onTouchEnd, { passive: true, capture: true });
    document.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true });

    return () => {
      stopLoop();
      clearAllPaint();
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('touchmove', onTouchMove, true);
      document.removeEventListener('touchend', onTouchEnd, true);
      document.removeEventListener('touchcancel', onTouchEnd, true);
    };
  }, []);
}
