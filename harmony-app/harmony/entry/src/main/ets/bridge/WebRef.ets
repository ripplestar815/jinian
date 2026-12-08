import { webview } from '@kit.ArkWeb';

/**
 * EntryAbility 与页面不在同一上下文里，用一个小单例把当前 WebviewController 传出去，
 * 这样系统返回键（含侧滑返回）可以先退 WebView 的历史，而不是直接退出应用。
 */
export class WebControllerRef {
  private controller: webview.WebviewController | null = null;

  set(controller: webview.WebviewController): void {
    this.controller = controller;
  }

  get(): webview.WebviewController | null {
    return this.controller;
  }

  clear(): void {
    this.controller = null;
  }
}

export const webController: WebControllerRef = new WebControllerRef();