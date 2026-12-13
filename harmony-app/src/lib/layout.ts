import { useEffect, useState } from 'react';

/**
 * 平板布局断点（单位为 CSS 逻辑像素 / vp，不是物理分辨率）。
 *
 * 采用通用窗口尺寸分级：手机与分屏小窗 < 600，平板竖屏 / 折叠屏展开 600–839，
 * 绝大多数平板横屏 ≥ 840。按 .app 的实际宽度判断，旋转、分屏、自由窗口都会自动降级。
 */
export type LayoutMode = 'compact' | 'medium' | 'expanded';

export const MEDIUM_MIN_WIDTH = 600;
export const EXPANDED_MIN_WIDTH = 840;

export function layoutModeOf(width: number): LayoutMode {
  if (!Number.isFinite(width) || width < MEDIUM_MIN_WIDTH) return 'compact';
  return width >= EXPANDED_MIN_WIDTH ? 'expanded' : 'medium';
}

export function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(() =>
    typeof window === 'undefined' ? 'compact' : layoutModeOf(window.innerWidth),
  );

  useEffect(() => {
    const apply = () => {
      const app = document.querySelector<HTMLElement>('.app');
      const rect = app?.getBoundingClientRect();
      const width = rect && rect.width > 0 ? rect.width : window.innerWidth;
      const height = rect && rect.height > 0 ? rect.height : window.innerHeight;
      setMode(layoutModeOf(width));
      // 壁纸按应用区域的实际宽高比选横屏图还是竖屏图，分屏时也准
      document.documentElement.dataset.bgView = width > height ? 'wide' : 'tall';
    };

    apply();
    const app = document.querySelector<HTMLElement>('.app');
    let observer: ResizeObserver | null = null;
    if (app && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(apply);
      observer.observe(app);
    }
    window.addEventListener('resize', apply);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', apply);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.layout = mode;
  }, [mode]);

  return mode;
}
