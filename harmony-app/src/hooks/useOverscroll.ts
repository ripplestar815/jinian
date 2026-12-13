import { useEffect } from 'react';
import {
  DRAG_THRESHOLD,
  OVERSCROLL_SETTLE_MS,
  atBottom,
  atTop,
  damp,
  edgeFor,
} from '../lib/overscroll.ts';
import type { Edge, ScrollMetrics } from '../lib/overscroll.ts';

const SELECTOR = '.main, .side-pane, .sheet-body, .policy-box';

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
  return element?.closest<HTMLElement>(SELECTOR)
    ?? document.elementFromPoint(touch.clientX, touch.clientY)?.closest<HTMLElement>(SELECTOR)
    ?? null;
}

interface Drag {
  node: HTMLElement;
  startX: number;
  startY: number;
  edge: Edge | null;
  content: HTMLElement[];
  offset: number;
}

/** 贴边时才接管单指纵向拖动。内容位移独立于容器的 scrollTop。 */
export function useOverscroll() {
  useEffect(() => {
    let drag: Drag | null = null;
    let settling: Animation[] = [];
    let dragFrame = 0;

    const clearSettle = () => {
      for (const animation of settling) animation.cancel();
      settling = [];
    };

    const clearDrag = () => {
      cancelAnimationFrame(dragFrame);
      dragFrame = 0;
      for (const child of drag?.content ?? []) child.style.removeProperty('translate');
      drag = null;
    };

    const finishDrag = () => {
      const finished = drag;
      if (
        finished?.edge &&
        Math.abs(finished.offset) >= 0.5 &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        const translate = `0 ${finished.offset}px`;
        settling = finished.content.map((child) => child.animate(
          [{ translate }, { translate: '0 0px' }],
          { duration: OVERSCROLL_SETTLE_MS, easing: 'cubic-bezier(0.333, 1, 0.667, 1)' },
        ));
      }
      clearDrag();
    };

    const onTouchStart = (event: TouchEvent) => {
      // 时间 / 日期选择器在弹层里自己滚动：
      // 起点落在 .time-pop / .date-pop 内时直接放行，避免全局越界接管 preventDefault 掉滚动
      const origin = event.target instanceof Element ? event.target : null;
      if (origin?.closest('.time-pop, .date-pop')) return;
      clearSettle();
      if (event.touches.length !== 1) {
        finishDrag();
        return;
      }

      const touch = event.touches[0];
      const node = resolveContainer(event, touch);
      if (!node) return;
      const metrics = metricsOf(node);
      if (!atTop(metrics) && !atBottom(metrics)) return;

      drag = { node, startX: touch.clientX, startY: touch.clientY, edge: null, content: [], offset: 0 };
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!drag || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dy = touch.clientY - drag.startY;

      if (!drag.edge) {
        if (Math.max(Math.abs(touch.clientX - drag.startX), Math.abs(dy)) < DRAG_THRESHOLD) return;
        if (Math.abs(touch.clientX - drag.startX) <= Math.abs(dy)) {
          drag.edge = edgeFor(dy, metricsOf(drag.node));
        }
        if (!drag.edge) {
          drag = null;
          return;
        }
        drag.content = Array.from(drag.node.children).filter(
          (child): child is HTMLElement => child instanceof HTMLElement,
        );
      }

      if (drag.edge === 'top' ? dy <= 0 : dy >= 0) {
        clearDrag();
        return;
      }

      if (event.cancelable) event.preventDefault();
      drag.offset = damp(dy);
      if (dragFrame) return;
      dragFrame = requestAnimationFrame(() => {
        dragFrame = 0;
        if (!drag) return;
        for (const child of drag.content) child.style.translate = `0 ${drag.offset}px`;
      });
    };

    // ArkWeb 在实机上可通过常驻的非被动捕获监听接管边界手势。
    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
    document.addEventListener('touchend', finishDrag, { passive: true, capture: true });
    document.addEventListener('touchcancel', finishDrag, { passive: true, capture: true });

    return () => {
      clearSettle();
      clearDrag();
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('touchmove', onTouchMove, true);
      document.removeEventListener('touchend', finishDrag, true);
      document.removeEventListener('touchcancel', finishDrag, true);
    };
  }, []);
}
