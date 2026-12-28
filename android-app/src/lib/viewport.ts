export interface ViewportSize {
  width: number;
  height: number;
}

/** 当前布局视口尺寸；不读 .app 的受约束宽度，避免窄窗撑大后回不到更宽布局 */
export function readViewportSize(): ViewportSize {
  if (typeof window === 'undefined') return { width: 0, height: 0 };
  const doc = document.documentElement;
  const width = doc?.clientWidth || window.innerWidth || 0;
  const height = doc?.clientHeight || window.innerHeight || 0;
  return { width, height };
}

/**
 * 订阅视口变化（旋转 / 分屏 / 自由窗口）。
 * WebView 旋转时窗口尺寸和 safe-area 可能分几步才稳定，所以事件后补一次 rAF 与几次延迟回调。
 */
export function subscribeViewport(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  let raf = 0;
  let timers: number[] = [];

  const run = () => {
    if (raf) window.cancelAnimationFrame(raf);
    timers.forEach((id) => window.clearTimeout(id));
    timers = [];
    const fire = () => {
      if (raf) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      }
      listener();
    };
    raf = window.requestAnimationFrame(fire);
    timers = [80, 240, 600].map((delay) => window.setTimeout(listener, delay));
  };

  window.addEventListener('resize', run);
  window.addEventListener('orientationchange', run);
  const visual = window.visualViewport;
  visual?.addEventListener('resize', run);
  const orientation = window.screen?.orientation;
  orientation?.addEventListener?.('change', run);

  return () => {
    window.removeEventListener('resize', run);
    window.removeEventListener('orientationchange', run);
    visual?.removeEventListener('resize', run);
    orientation?.removeEventListener?.('change', run);
    if (raf) window.cancelAnimationFrame(raf);
    timers.forEach((id) => window.clearTimeout(id));
  };
}
