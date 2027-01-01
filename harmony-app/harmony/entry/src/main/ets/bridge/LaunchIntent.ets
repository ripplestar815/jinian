/**
 * 「从通知点进来要看哪条日程」。
 *
 * 提醒通知里的 wantAgent 会带 qdScheduleId（以及可选的 qdDate）；
 * EntryAbility 收到 Want 时把它塞进来，网页启动后通过
 * QuickDoNative.takeLaunchIntent() 取走并高亮对应日程。
 *
 * 冷启动：页面还没起来，先存着，网页调用 take 取走；
 * 热启动（应用在后台）：EntryAbility 直接 runJavaScript 调 window.__qdLaunch 推给页面。
 */
import { hilog } from '@kit.PerformanceAnalysisKit';

const LOG_DOMAIN: number = 0x0000;
const LOG_TAG: string = 'QuickDOIntent';

export interface LaunchPayload {
  scheduleId: string;
  date: string;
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

export class LaunchIntent {
  private static pending: string = '';

  static put(payload: LaunchPayload): string {
    const text: string = JSON.stringify(payload);
    LaunchIntent.pending = text;
    hilog.info(LOG_DOMAIN, LOG_TAG, 'put %{public}s', payload.scheduleId);
    return text;
  }

  /** 取走并清空：只跳一次，避免每次切回应用都重复高亮 */
  static take(): string {
    const value: string = LaunchIntent.pending;
    LaunchIntent.pending = '';
    hilog.info(LOG_DOMAIN, LOG_TAG, 'take %{public}s', value.length === 0 ? '(empty)' : value);
    return value;
  }
}