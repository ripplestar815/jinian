import { useEffect, useState } from 'react';
import { readViewportSize, subscribeViewport } from './viewport.ts';

/**
 * 平板布局断点（单位为 CSS 逻辑像素 / vp，不是物理分辨率）。
 *
 * 采用通用窗口尺寸分级：手机与分屏小窗 < 600，平板竖屏 / 折叠屏展开 600–839，
 * 绝大多数平板横屏 ≥ 840。按实际视口宽度判断，旋转、分屏、自由窗口都会自动降级。
 */
export type LayoutMode = 'compact' | 'medium' | 'expanded';

export const MEDIUM_MIN_WIDTH = 600;
export const EXPANDED_MIN_WIDTH = 840;

export function layoutModeOf(width: number): LayoutMode {
  if (!Number.isFinite(width) || width < MEDIUM_MIN_WIDTH) return 'compact';
  return width >= EXPANDED_MIN_WIDTH ? 'expanded' : 'medium';
}

export function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(() => layoutModeOf(readViewportSize().width));

  useEffect(() => {
    const apply = () => {
      const { width, height } = readViewportSize();
      const next = layoutModeOf(width);
      const root = document.documentElement;
      if (root.dataset.layout !== next) root.dataset.layout = next;
      // 壁纸按应用区域的实际宽高比选横屏图还是竖屏图，分屏时也准
      const bgView = width > height ? 'wide' : 'tall';
      if (root.dataset.bgView !== bgView) root.dataset.bgView = bgView;
      setMode((prev) => (prev === next ? prev : next));
    };

    apply();
    const unsubscribe = subscribeViewport(apply);
    const root = document.getElementById('root');
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(apply) : null;
    observer?.observe(document.documentElement);
    if (root) observer?.observe(root);
    return () => {
      unsubscribe();
      observer?.disconnect();
    };
  }, []);

  return mode;
}
