import { useEffect } from 'react';
import {
  DRAG_THRESHOLD,
  OVERSCROLL_MAX,
  OVERSCROLL_SETTLE_MS,
  OVERSCROLL_SHORT_BOTTOM_MAX,
  atBottom,
  atTop,
  damp,
  edgeFor,
  notScrollable,
  releaseSettlings,
} from '../lib/overscroll.ts';
import type { Edge, ScrollMetrics, SettlingItem } from '../lib/overscroll.ts';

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
  shortPage: boolean;
  content: HTMLElement[];
  offset: number;
}

/** 贴边时才接管单指纵向拖动。内容位移独立于容器的 scrollTop。 */
export function useOverscroll() {
  useEffect(() => {
    let drag: Drag | null = null;
    let settling: SettlingItem[] = [];
    let dragFrame = 0;

    const clearSettle = () => {
      // 中断回弹也要立即归位：cancel 不会触发 onfinish，必须主动清内联 translate
      releaseSettlings(settling);
    };

    const clearDrag = (preserveTranslate = false) => {
      cancelAnimationFrame(dragFrame);
      dragFrame = 0;
      if (!preserveTranslate) {
        for (const child of drag?.content ?? []) child.style.removeProperty('translate');
      }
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
        settling = finished.content.map((child) => {
          const animation = child.animate(
            [{ translate }, { translate: '0 0px' }],
            { duration: OVERSCROLL_SETTLE_MS, easing: 'cubic-bezier(0.333, 1, 0.667, 1)' },
          );
          animation.onfinish = () => {
            child.style.removeProperty('translate');
          };
          return { animation, target: child };
        });
        clearDrag(true);
        return;
      }
      clearDrag(false);
    };

    const onTouchStart = (event: TouchEvent) => {
      // 时间选择器（尤其分钟列）在弹层里自己滚动：
      // 起点落在 .time-pop 内时直接放行，避免全局越界接管 preventDefault 掉滚动
      const origin = event.target instanceof Element ? event.target : null;
      if (origin?.closest('.time-pop')) return;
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

      drag = {
        node,
        startX: touch.clientX,
        startY: touch.clientY,
        edge: null,
        shortPage: notScrollable(metrics),
        content: [],
        offset: 0,
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!drag || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dy = touch.clientY - drag.startY;

      if (!drag.edge) {
        if (Math.max(Math.abs(touch.clientX - drag.startX), Math.abs(dy)) < DRAG_THRESHOLD) return;
        if (Math.abs(touch.clientX - drag.startX) <= Math.abs(dy)) {
          const metrics = metricsOf(drag.node);
          drag.shortPage = notScrollable(metrics);
          drag.edge = edgeFor(dy, metrics);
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
        clearDrag(false);
        return;
      }

      if (event.cancelable) event.preventDefault();
      const maxOffset =
        drag.edge === 'bottom' && drag.shortPage ? OVERSCROLL_SHORT_BOTTOM_MAX : OVERSCROLL_MAX;
      drag.offset = damp(dy, maxOffset);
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
      clearDrag(false);
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('touchmove', onTouchMove, true);
      document.removeEventListener('touchend', finishDrag, true);
      document.removeEventListener('touchcancel', finishDrag, true);
    };
  }, []);
}
