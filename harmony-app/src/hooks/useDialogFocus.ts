import { useEffect } from 'react';
import type { RefObject } from 'react';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function isVisible(el: HTMLElement): boolean {
  return el.getClientRects().length > 0;
}

/**
 * 底部面板的焦点约定：
 *   1. 打开后把焦点交给指定字段；不指定时聚焦面板内第一个可聚焦按钮，避免自动拉起键盘；
 *   2. Tab / Shift+Tab 在面板内循环，不跑到背后的列表；
 *   3. 关闭后把焦点还给打开它的那一行。
 */
export function useDialogFocus(
  containerRef: RefObject<HTMLElement | null>,
  initialFocusRef?: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const focusables = () =>
      Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isVisible);

    // 等面板入场动画开始后再聚焦，避免 iOS 上键盘和动画打架
    const timer = window.setTimeout(() => {
      const target = initialFocusRef?.current ?? focusables()[0];
      target?.focus();
    }, 60);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (!container.contains(active) || active === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!container.contains(active) || active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown, true);
      if (previous && previous !== document.body && document.contains(previous)) {
        previous.focus();
      }
    };
  }, [containerRef, initialFocusRef]);
}