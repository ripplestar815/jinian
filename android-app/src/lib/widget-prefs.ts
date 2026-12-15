export const WIDGET_HIDE_CONTENT_KEY = 'jinian.widget.hideContent';

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readWidgetHidden(): boolean {
  const store = storage();
  if (!store) return false;
  try {
    return store.getItem(WIDGET_HIDE_CONTENT_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeWidgetHidden(hidden: boolean): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(WIDGET_HIDE_CONTENT_KEY, hidden ? '1' : '0');
  } catch {
    /* 隐私模式下写不进去，本次会话仍按内存状态生效 */
  }
}
