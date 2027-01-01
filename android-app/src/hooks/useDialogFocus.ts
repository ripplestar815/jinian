import { useEffect, useRef } from 'react';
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
  autoFocus = true,
): void {
  const previousRef = useRef<HTMLElement | null>(null);

  // 打开面板前的焦点只记一次，等面板真正卸载再还回去；
  // 查看 ↔ 编辑切换时不要中途把焦点丢回背后列表。
  useEffect(() => {
    previousRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      const previous = previousRef.current;
      previousRef.current = null;
      if (previous && previous !== document.body && document.contains(previous)) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const focusables = () =>
      Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isVisible);

    // 等面板入场动画开始后再聚焦，避免 iOS 上键盘和动画打架；
    // 查看模式不回填输入框，也不该自动抢焦点拉出软键盘
    const timer = autoFocus
      ? window.setTimeout(() => {
          const target = initialFocusRef?.current ?? focusables()[0];
          target?.focus();
        }, 60)
      : undefined;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const active = document.activeElement;
      // 带自己的 Tab 循环 / 自身就是 own 浮层容器时正常圈定；只有焦点在「别的」own 浮层里才让位
      const ownTrap = active instanceof Element ? active.closest('[data-focus-trap="own"]') : null;
      if (ownTrap && ownTrap !== container) return;
      if (!container.contains(active)) {
        const hasOtherOwn = Array.from(document.querySelectorAll('[data-focus-trap="own"]')).some(
          (el) => el !== container,
        );
        if (hasOtherOwn) return;
      }
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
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
    };
  }, [containerRef, initialFocusRef, autoFocus]);
}
