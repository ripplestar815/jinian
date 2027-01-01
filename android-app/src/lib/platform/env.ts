import { Capacitor } from '@capacitor/core';

/**
 * 运行环境识别。
 *
 * - 安卓套壳：Capacitor 注入 window.Capacitor；另外 MainActivity 通过 addJavascriptInterface
 *   注入 window.QuickDoNative，负责提醒 / 通知这类 Capacitor 插件没覆盖的能力。
 * - 鸿蒙壳：ArkWeb 的 javaScriptProxy 注入 window.QuickDoNative，UA 带 ArkWeb。
 * - 网页端：两个条件都不命中。
 *
 * 安卓与鸿蒙共用同一份 React 源码，平台差异只在 platform/ 目录里分支。
 */

export type Platform = 'web' | 'harmony' | 'android';

export interface QuickDoNativeBridge {
  /** 弹出系统文件保存器，把文本写入用户选的位置；完成后回调 window.__qdResolve */
  saveTextFile?: (name: string, content: string, callbackId: string) => void;
  /** 让原生侧同步状态栏 / 容器背景色 */
  setThemeMode?: (mode: string) => void;
  /** 把提醒计划（JSON 数组）交给原生；回调 message 为 JSON 结果 */
  setReminders?: (planJson: string, callbackId: string) => void;
  /** 申请通知权限；回调 message 为 JSON { allowed } */
  requestNotificationPermission?: (callbackId: string) => void;
  /** 发一条 1 分钟后的测试提醒 */
  testReminder?: (callbackId: string) => void;
  /** 取「从通知点进来要看哪条日程」；回调 message 为 JSON（{ scheduleId, date }），没有则空串 */
  takeLaunchIntent?: (callbackId: string) => void;
  /** 把照片（JSON 数组 { name, dataUrl }）存进系统相册；回调 message 为 JSON { saved } */
  savePhotos?: (itemsJson: string, callbackId: string) => void;
  /** 给某槽位（tall / wide）选动态照片并导出短视频；回调 message 为 JSON { tall, wide } 或空串（取消） */
  pickMovingPhoto?: (slot: string, callbackId: string) => void;
  /** 读取已保存的动态壁纸；回调 message 为 JSON { tall, wide }，没有则空串 */
  getMovingPhoto?: (callbackId: string) => void;
  /** 删除已保存的动态壁纸；无返回内容 */
  clearMovingPhoto?: (callbackId: string) => void;
  /** 同步桌面卡片只读快照（JSON）；回调空串表示成功 */
  setWidgetSnapshot?: (snapshotJson: string, callbackId: string) => void;
  /** 同步纪念日卡片快照与照片封面（JSON）；回调空串表示成功 */
  setAnniversaryWidget?: (payloadJson: string, coversJson: string, callbackId: string) => void;
  /** 读取已添加到桌面的卡片列表；回调 message 为 JSON 数组 */
  getWidgetForms?: (callbackId: string) => void;
  /** 给某张纪念日卡片换绑纪念日 */
  bindWidgetForm?: (formId: string, itemId: string, callbackId: string) => void;
  /** 拉起系统「添加到桌面」确认框，并把新卡片绑定到 itemId */
  openAnniversaryWidgetManager?: (itemId: string, callbackId: string) => void;
  /** 专注计时期间保持屏幕常亮；无回调 */
  setKeepScreenOn?: (keep: boolean) => void;
  /** 打开系统里本应用的通知设置页；完成后回调 window.__qdResolve */
  openNotificationSettings?: (callbackId: string) => void;
  /**
   * 高清海报多页会话保存（JSON { action: 'append' | 'commit' | 'abort', sessionId, items? }）：
   * append 把当前页落原生临时文件后立刻回调（前端即可释放 data URL），commit 一次保存全部并清理，abort 静默清理临时文件
   */
  saveExportSession?: (payloadJson: string, callbackId: string) => void;
  /** 登记一条独立的专注/休息结束定时通知（JSON { at, title, content }），不被日程提醒全量重排清掉 */
  setFocusTimerEnd?: (payloadJson: string, callbackId: string) => void;
  /** 撤销当前登记的专注结束定时通知 */
  clearFocusTimerEnd?: (callbackId: string) => void;
  /** 弹出系统分享面板分享一张 PNG/JPEG 图片（JSON { name, dataUrl }），不需要相册或网络权限 */
  shareImage?: (payloadJson: string, callbackId: string) => void;
}

declare global {
  interface Window {
    QuickDoNative?: QuickDoNativeBridge;
    __qdResolve?: (id: string, ok: boolean, message?: string) => void;
    /** 原生侧热启动时调用：点通知进来时把要看的日程推给页面 */
    __qdLaunch?: (payloadJson: string) => void;
    /** 原生侧按下返回 / 侧滑时调用：返回 'exit' 才真的退出 App */
    __qdBack?: () => string;
  }
}

export function nativeBridge(): QuickDoNativeBridge | null {
  if (typeof window === 'undefined') return null;
  return window.QuickDoNative ?? null;
}

/** 是否运行在 Capacitor 安卓壳里 */
export function isCapacitor(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isNativePlatform(): boolean {
  if (typeof window === 'undefined') return false;
  if (isCapacitor()) return true;
  if (nativeBridge()) return true;
  return typeof navigator !== 'undefined' && /ArkWeb/i.test(navigator.userAgent);
}

export const platform: Platform = isCapacitor()
  ? 'android'
  : isNativePlatform()
    ? 'harmony'
    : 'web';
