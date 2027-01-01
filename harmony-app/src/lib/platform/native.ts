import { isNativePlatform, nativeBridge } from './env.ts';
import type { QuickDoNativeBridge } from './env.ts';
import type { ReminderPlanItem } from '../reminders.ts';
import type { WidgetSnapshot } from '../widget-snapshot.ts';
import type { AnniversaryWidgetSnapshot } from '../anniversary-widget.ts';

/**
 * ArkWeb 的 javaScriptProxy 只能同步返回简单值，异步结果由原生侧回灌
 * window.__qdResolve(id, ok, message)。这里把它包成 Promise。
 */

let seq = 0;
const pending = new Map<string, (result: { ok: boolean; message: string }) => void>();

function ensureResolver(): void {
  if (typeof window === 'undefined' || window.__qdResolve) return;
  window.__qdResolve = (id: string, ok: boolean, message?: string) => {
    const resolve = pending.get(id);
    if (!resolve) return;
    pending.delete(id);
    resolve({ ok, message: message ?? '' });
  };
}

function waitFor(
  id: string,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    pending.set(id, resolve);
    window.setTimeout(() => {
      if (!pending.has(id)) return;
      pending.delete(id);
      resolve({ ok: false, message: timeoutMessage });
    }, timeoutMs);
  });
}

/** 统一的原生调用：拿 Promise，并带超时兜底 */
async function callNative(
  method:
    | 'saveTextFile'
    | 'setReminders'
    | 'requestNotificationPermission'
    | 'openNotificationSetting'
    | 'testReminder'
    | 'takeLaunchIntent'
    | 'savePhotos'
    | 'saveExportSession'
    | 'pickMovingPhoto'
    | 'getMovingPhoto'
    | 'clearMovingPhoto'
    | 'setWidgetSnapshot'
    | 'setAnniversaryWidget'
    | 'getWidgetForms'
    | 'bindWidgetForm'
    | 'openAnniversaryWidgetManager'
    | 'setFocusTimerEnd'
    | 'clearFocusTimerEnd'
    | 'shareImage',
  invoke: (bridge: QuickDoNativeBridge, id: string) => void,
  options: { timeoutMs?: number; timeoutMessage: string },
): Promise<{ ok: boolean; message: string }> {
  if (!isNativePlatform()) throw new Error('当前不是 App 环境');
  const bridge = nativeBridge();
  const available = bridge
    ? typeof (bridge as unknown as Record<string, unknown>)[method] === 'function'
    : false;
  if (!bridge || !available) throw new Error('当前版本还不支持该功能');

  ensureResolver();
  const id = String(++seq);
  const result = waitFor(id, options.timeoutMs ?? 15_000, options.timeoutMessage);
  invoke(bridge, id);
  return result;
}

function parseJson<T>(message: string, fallback: T): T {
  try {
    return JSON.parse(message) as T;
  } catch {
    return fallback;
  }
}

/** 原生端：把文本交给系统文件选择器保存 */
export async function saveTextFile(name: string, content: string): Promise<void> {
  const { ok, message } = await callNative(
    'saveTextFile',
    (bridge, id) => bridge.saveTextFile?.(name, content, id),
    { timeoutMs: 60_000, timeoutMessage: '保存超时，请重试' },
  );
  if (!ok) throw new Error(message || '保存失败');
}

/** 原生端：状态栏与容器底色跟随纸 / 黑板 */
export function setNativeThemeMode(mode: 'light' | 'dark'): void {
  nativeBridge()?.setThemeMode?.(mode);
}

/**
 * 原生端：结束应用（首启隐私提示里「不同意并退出」用）。
 * 返回 false 表示当前环境没法主动退出（网页版 / 旧版壳），由调用方给出提示。
 */
export function exitApp(): boolean {
  const bridge = nativeBridge();
  if (!bridge || typeof bridge.exitApp !== 'function') return false;
  try {
    bridge.exitApp();
    return true;
  } catch {
    return false;
  }
}

export interface ReminderSyncResult {
  /** 本次成功登记的代理提醒条数 */
  published: number;
  /** 生效的提醒条数（代理提醒被拒时 = 本地定时器数量） */
  confirmed: number;
  /** 通知权限是否已开 */
  allowed: boolean;
  /** 系统是否拒绝了「后台代理提醒」能力（受限能力未开通时降级） */
  agentBlocked?: boolean;
  /** 降级后由本地定时器负责的条数 */
  local?: number;
  /** 原生侧登记失败时的第一条错误，排查用 */
  error?: string;
}

/**
 * 原生端：用系统代理提醒（reminderAgent）重排全部提醒。
 * 原生侧先 cancelAllReminders 再逐条 publish，所以这里直接推全量计划即可。
 */
export async function syncNativeReminders(items: ReminderPlanItem[]): Promise<ReminderSyncResult> {
  const { ok, message } = await callNative(
    'setReminders',
    (bridge, id) => bridge.setReminders?.(JSON.stringify(items), id),
    { timeoutMs: 30_000, timeoutMessage: '提醒同步超时，请下拉刷新后重试' },
  );
  if (!ok) throw new Error(message || '提醒同步失败');
  return parseJson<ReminderSyncResult>(message, {
    published: items.length,
    confirmed: items.length,
    allowed: true,
  });
}

/** 原生端：申请通知权限（用户拒绝过就只能去系统设置里开） */
export async function requestNativeNotificationPermission(): Promise<boolean> {
  const { ok, message } = await callNative(
    'requestNotificationPermission',
    (bridge, id) => bridge.requestNotificationPermission?.(id),
    { timeoutMessage: '申请通知权限超时' },
  );
  if (!ok) return false;
  return parseJson<{ allowed: boolean }>(message, { allowed: false }).allowed === true;
}

/**
 * 原生端：打开系统的「通知设置」半模态窗口。
 * 系统授权弹窗只有第一次会弹，用户点过「不允许」之后只能靠这个入口把开关打开。
 */
export async function openNativeNotificationSettings(): Promise<boolean> {
  const { ok, message } = await callNative(
    'openNotificationSetting',
    (bridge, id) => bridge.openNotificationSetting?.(id),
    { timeoutMessage: '打开通知设置超时' },
  );
  if (!ok) return false;
  return parseJson<{ allowed: boolean }>(message, { allowed: false }).allowed === true;
}

/** 原生端：发一条 1 分钟后的测试提醒，用来确认通知真的能弹出来 */
export async function sendNativeTestReminder(): Promise<void> {
  const { ok, message } = await callNative(
    'testReminder',
    (bridge, id) => bridge.testReminder?.(id),
    { timeoutMessage: '测试提醒超时' },
  );
  if (!ok) throw new Error(message || '测试提醒发送失败');
}

/**
 * 原生端：把随感照片批量存进系统相册。
 * 原生侧会弹一次系统确认框，用户点同意后逐张写入，回调 message 是 JSON { saved }。
 */
export async function saveNativePhotos(items: Array<{ name: string; dataUrl: string }>): Promise<{
  saved: number;
  canceled: boolean;
}> {
  const { ok, message } = await callNative(
    'savePhotos',
    (bridge, id) => bridge.savePhotos?.(JSON.stringify(items), id),
    { timeoutMs: 180_000, timeoutMessage: '保存超时，请少选一些照片再试' },
  );
  if (!ok) throw new Error(message || '保存失败，请重试');
  const parsed = parseJson<{ saved?: number }>(message, {});
  const saved = typeof parsed.saved === 'number' ? parsed.saved : 0;
  return { saved, canceled: saved === 0 };
}

/** 当前原生壳是否支持直接弹出系统分享面板分享图片 */
export function supportsNativeImageShare(): boolean {
  if (!isNativePlatform()) return false;
  const bridge = nativeBridge();
  return !!bridge && typeof bridge.shareImage === 'function';
}

/**
 * 原生端：把一张图片交给系统分享面板（原生只把临时文件 uri 传给面板，不走大图 base64 过桥）。
 * 返回 true 表示分享面板已成功拉起；面板关闭与缓存清理由原生侧处理。
 */
/** 当前原生壳是否支持多页会话暂存保存（append/commit/abort） */
export function canStageNativeExportSession(): boolean {
  if (!isNativePlatform()) return false;
  const bridge = nativeBridge();
  return !!bridge && typeof bridge.saveExportSession === 'function';
}

/** 把当页图片先写入原生缓存临时文件并暂存到会话中；原生写完立即回调，前端可立刻释放 data URL */
export async function appendNativeExportSession(
  sessionId: string,
  items: Array<{ name: string; dataUrl: string }>,
): Promise<void> {
  const { ok, message } = await callNative(
    'saveExportSession',
    (bridge, id) =>
      bridge.saveExportSession?.(JSON.stringify({ action: 'append', sessionId, items }), id),
    { timeoutMs: 60_000, timeoutMessage: '写入图片缓存超时，请重试' },
  );
  if (!ok) throw new Error(message || '暂存图片失败，请重试');
}

/** 全部页暂存完成后一次提交：原生只弹一次系统「保存到相册」确认框并逐张原字节写入相册 */
export async function commitNativeExportSession(
  sessionId: string,
): Promise<{ saved: number; canceled: boolean }> {
  const { ok, message } = await callNative(
    'saveExportSession',
    (bridge, id) =>
      bridge.saveExportSession?.(JSON.stringify({ action: 'commit', sessionId }), id),
    { timeoutMs: 180_000, timeoutMessage: '保存超时，请重试' },
  );
  if (!ok) throw new Error(message || '保存失败，请重试');
  const parsed = parseJson<{ saved?: number }>(message, {});
  const saved = typeof parsed.saved === 'number' ? parsed.saved : 0;
  return { saved, canceled: saved === 0 };
}

/** 保存中途失败时静默中止会话并清理已暂存的原生临时文件（不弹框、不抛出） */
export function abortNativeExportSession(sessionId: string): void {
  void callNative(
    'saveExportSession',
    (bridge, id) =>
      bridge.saveExportSession?.(JSON.stringify({ action: 'abort', sessionId }), id),
    { timeoutMs: 10_000, timeoutMessage: '清理暂存超时' },
  ).catch(() => {});
}

export async function shareNativeImage(item: { name: string; dataUrl: string }): Promise<boolean> {
  const { ok, message } = await callNative(
    'shareImage',
    (bridge, id) => bridge.shareImage?.(JSON.stringify(item), id),
    { timeoutMs: 20_000, timeoutMessage: '打开分享面板超时，请重试' },
  );
  if (!ok) throw new Error(message || '分享失败，请重试');
  const parsed = parseJson<{ shared?: boolean }>(message, {});
  return parsed.shared === true;
}

export type DynamicWallpaperSlot = 'tall' | 'wide';

export interface DynamicWallpaperMedia {
  /** https://app.local/__dynamic/...，由原生从沙箱读取 */
  videoUrl: string;
  coverUrl: string;
}

export interface DynamicWallpaperSet {
  tall: DynamicWallpaperMedia | null;
  wide: DynamicWallpaperMedia | null;
}

function mediaItemOf(value: unknown): DynamicWallpaperMedia | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Partial<DynamicWallpaperMedia>;
  if (typeof item.videoUrl !== 'string' || item.videoUrl.length === 0) return null;
  return {
    videoUrl: item.videoUrl,
    coverUrl: typeof item.coverUrl === 'string' ? item.coverUrl : '',
  };
}

function dynamicSetOf(message: string): DynamicWallpaperSet | null {
  if (!message) return null;
  const parsed = parseJson<Partial<Record<DynamicWallpaperSlot, unknown>>>(message, {});
  const tall = mediaItemOf(parsed.tall);
  const wide = mediaItemOf(parsed.wide);
  if (!tall && !wide) return null;
  return { tall, wide };
}

/** 当前原生壳是否支持动态照片壁纸（旧版壳没有这三个方法） */
export function supportsNativeMovingPhoto(): boolean {
  if (!isNativePlatform()) return false;
  const bridge = nativeBridge();
  return (
    !!bridge &&
    typeof bridge.pickMovingPhoto === 'function' &&
    typeof bridge.getMovingPhoto === 'function' &&
    typeof bridge.clearMovingPhoto === 'function'
  );
}

/** 原生端：给指定槽位选动态照片并导出短视频；用户取消返回 null */
export async function pickNativeMovingPhoto(
  slot: DynamicWallpaperSlot,
): Promise<DynamicWallpaperSet | null> {
  const { ok, message } = await callNative(
    'pickMovingPhoto',
    (bridge, id) => bridge.pickMovingPhoto?.(slot, id),
    { timeoutMs: 60_000, timeoutMessage: '读取动态照片超时，请重试' },
  );
  if (!ok) throw new Error(message || '读取动态照片失败');
  return dynamicSetOf(message);
}

/** 原生端：读取已保存的动态壁纸；没有返回 null */
export async function loadNativeMovingPhotos(): Promise<DynamicWallpaperSet | null> {
  try {
    const { ok, message } = await callNative(
      'getMovingPhoto',
      (bridge, id) => bridge.getMovingPhoto?.(id),
      { timeoutMs: 5000, timeoutMessage: '' },
    );
    if (!ok) return null;
    return dynamicSetOf(message);
  } catch {
    return null;
  }
}

/** 原生端：删除已保存的动态壁纸 */
export async function clearNativeMovingPhoto(): Promise<void> {
  const { ok, message } = await callNative(
    'clearMovingPhoto',
    (bridge, id) => bridge.clearMovingPhoto?.(id),
    { timeoutMs: 5000, timeoutMessage: '清除动态壁纸超时' },
  );
  if (!ok) throw new Error(message || '清除动态壁纸失败');
}

/** 当前原生壳是否支持桌面卡片快照同步（旧版壳没有这个方法） */
export function supportsNativeWidget(): boolean {
  if (!isNativePlatform()) return false;
  const bridge = nativeBridge();
  return !!bridge && typeof bridge.setWidgetSnapshot === 'function';
}

/** 原生端：把只读快照写入沙箱并刷新所有已添加的桌面卡片 */
export async function syncNativeWidgetSnapshot(snapshot: WidgetSnapshot): Promise<void> {
  const { ok, message } = await callNative(
    'setWidgetSnapshot',
    (bridge, id) => bridge.setWidgetSnapshot?.(JSON.stringify(snapshot), id),
    { timeoutMs: 5000, timeoutMessage: '同步桌面卡片超时' },
  );
  if (!ok) throw new Error(message || '同步桌面卡片失败');
}

/** 当前原生壳是否支持纪念日卡片（旧版壳没有这个方法） */
export function supportsNativeAnniversaryWidget(): boolean {
  if (!isNativePlatform()) return false;
  const bridge = nativeBridge();
  return !!bridge && typeof bridge.setAnniversaryWidget === 'function';
}

/** 原生端：同步纪念日快照与照片封面，刷新全部纪念日卡片 */
export async function syncNativeAnniversaryWidget(
  snapshot: AnniversaryWidgetSnapshot,
  covers: Record<string, string>,
): Promise<void> {
  const { ok, message } = await callNative(
    'setAnniversaryWidget',
    (bridge, id) =>
      bridge.setAnniversaryWidget?.(JSON.stringify(snapshot), JSON.stringify(covers), id),
    { timeoutMs: 10_000, timeoutMessage: '同步纪念日卡片超时' },
  );
  if (!ok) throw new Error(message || '同步纪念日卡片失败');
}

export interface NativeWidgetForm {
  formId: string;
  dimension: string;
  kind: 'today' | 'anniversary';
  itemId: string;
}

/** 原生端：读取已添加到桌面的卡片（含每张纪念日卡片的绑定） */
export async function getNativeWidgetForms(): Promise<NativeWidgetForm[]> {
  const { ok, message } = await callNative(
    'getWidgetForms',
    (bridge, id) => bridge.getWidgetForms?.(id),
    { timeoutMs: 3000, timeoutMessage: '读取桌面卡片超时' },
  );
  if (!ok) throw new Error(message || '读取桌面卡片失败');
  const rows = parseJson<unknown[]>(message, []);
  if (!Array.isArray(rows)) return [];
  const out: NativeWidgetForm[] = [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue;
    const value = row as Record<string, unknown>;
    if (typeof value.formId !== 'string' || value.formId.length === 0) continue;
    out.push({
      formId: value.formId,
      dimension: typeof value.dimension === 'string' ? value.dimension : '',
      kind: value.kind === 'anniversary' ? 'anniversary' : 'today',
      itemId: typeof value.itemId === 'string' ? value.itemId : '',
    });
  }
  return out;
}

/** 原生端：把某张纪念日卡片换绑到指定纪念日 */
export async function bindNativeAnniversaryForm(formId: string, itemId: string): Promise<void> {
  const { ok, message } = await callNative(
    'bindWidgetForm',
    (bridge, id) => bridge.bindWidgetForm?.(formId, itemId, id),
    { timeoutMs: 5000, timeoutMessage: '更新卡片超时' },
  );
  if (!ok) throw new Error(message || '更新卡片失败');
}

/** 当前原生壳是否支持从纪念日详情一键拉起卡片管理 */
export function supportsNativeAnniversaryWidgetPin(): boolean {
  if (!isNativePlatform()) return false;
  const bridge = nativeBridge();
  return !!bridge && typeof bridge.openAnniversaryWidgetManager === 'function';
}

/** 原生端：专注计时开始时保持屏幕常亮，暂停 / 离开时恢复 */
export function setNativeKeepScreenOn(keep: boolean): void {
  if (!isNativePlatform()) return;
  const bridge = nativeBridge();
  if (!bridge || typeof bridge.setKeepScreenOn !== 'function') return;
  try {
    bridge.setKeepScreenOn(keep);
  } catch {
    /* 保持常亮失败不影响计时 */
  }
}

/** 原生端：拉起系统卡片管理，优先展示纪念日卡片并准备绑定指定纪念日 */
export async function openNativeAnniversaryWidgetManager(itemId: string): Promise<void> {
  const { ok, message } = await callNative(
    'openAnniversaryWidgetManager',
    (bridge, id) => bridge.openAnniversaryWidgetManager?.(itemId, id),
    { timeoutMs: 5000, timeoutMessage: '打开卡片管理超时' },
  );
  if (!ok) throw new Error(message || '打开卡片管理失败');
}

/** 专注/休息结束的独立系统定时通知：不碰日程提醒列表，进程被清理也能由系统通知服务触发 */
export async function syncFocusTimerEndNotification(
  payload: { at: number; title: string; content: string } | null,
): Promise<boolean> {
  if (!isNativePlatform()) return false;
  try {
    const bridge = nativeBridge();
    if (!bridge) return false;
    if (payload === null) {
      if (typeof bridge.clearFocusTimerEnd !== 'function') return false;
      const { ok } = await callNative(
        'clearFocusTimerEnd',
        (b, id) => b.clearFocusTimerEnd?.(id),
        { timeoutMs: 4000, timeoutMessage: '清除专注提醒超时' },
      );
      return ok;
    }
    if (typeof bridge.setFocusTimerEnd !== 'function') return false;
    const { ok } = await callNative(
      'setFocusTimerEnd',
      (b, id) => b.setFocusTimerEnd?.(JSON.stringify(payload), id),
      { timeoutMs: 5000, timeoutMessage: '设置专注提醒超时' },
    );
    return ok;
  } catch {
    // 旧原生壳没有这个桥时静默降级：前台计时铃声与本地恢复仍可用
    return false;
  }
}

export interface LaunchIntentPayload {
  scheduleId: string;
  date?: string;
  /** 点桌面卡片进来：切回「今天」 */
  openToday?: boolean;
  /** 点纪念日卡片进来：切到「纪念」并打开对应那条 */
  openAnniversary?: boolean;
  anniversaryId?: string;
  /** 点备份提醒进来：打开设置页的备份区域 */
  openSettings?: boolean;
  /** 点专注结束通知进来：切到专注页 */
  openFocus?: boolean;
}

/**
 * 原生端：取出「点通知或桌面卡片进来要看什么」。
 * 冷启动时原生侧会先存着，这里取走一次就清空；没有就返回 null。
 */
export async function takeNativeLaunchIntent(): Promise<LaunchIntentPayload | null> {
  if (!isNativePlatform()) return null;
  try {
    const { ok, message } = await callNative(
      'takeLaunchIntent',
      (bridge, id) => bridge.takeLaunchIntent?.(id),
      { timeoutMs: 3000, timeoutMessage: '' },
    );
    if (!ok || !message) return null;
    const data = JSON.parse(message) as LaunchIntentPayload;
    if (data.openSettings === true) {
      return { scheduleId: '', openSettings: true };
    }
    if (data.openAnniversary === true) {
      return {
        scheduleId: '',
        openAnniversary: true,
        anniversaryId: typeof data.anniversaryId === 'string' ? data.anniversaryId : '',
      };
    }
    if (data.openToday === true) return { scheduleId: '', openToday: true };
    if (data.openFocus === true) return { scheduleId: '', openFocus: true };
    return typeof data.scheduleId === 'string' && data.scheduleId.length > 0 ? data : null;
  } catch {
    return null;
  }
}