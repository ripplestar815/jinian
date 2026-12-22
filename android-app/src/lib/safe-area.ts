/**
 * 弹层要避开状态栏和底部手势区：
 * 用一个不可见探针把 --safe-top / --safe-bottom 读成像素值。
 * tokens.css 里这两个变量已合并了 env(safe-area-inset-*)，以及安卓原生注入的
 * --android-safe-top / --android-safe-bottom（Android 15+ Edge-to-Edge 下 env() 可能为 0）。
 */
export function safeInsets(): { top: number; bottom: number } {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
    'padding-top:var(--safe-top, env(safe-area-inset-top));' +
    'padding-bottom:var(--safe-bottom, env(safe-area-inset-bottom));';
  document.body.appendChild(probe);
  const style = getComputedStyle(probe);
  const top = Number.parseFloat(style.paddingTop) || 0;
  const bottom = Number.parseFloat(style.paddingBottom) || 0;
  probe.remove();
  return { top, bottom };
}
