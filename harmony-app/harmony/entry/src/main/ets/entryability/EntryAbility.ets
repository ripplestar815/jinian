import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { BusinessError } from '@kit.BasicServicesKit';
import { LaunchIntent, LaunchPayload } from '../bridge/LaunchIntent';
import { webController } from '../bridge/WebRef';

export default class EntryAbility extends UIAbility {
  /** 冷启动：通知点进来时 Want 里带着 qdScheduleId */
  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    this.absorbLaunch(want);
  }

  /** 热启动：应用已在后台，点通知再进来时走这里 */
  onNewWant(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    this.absorbLaunch(want);
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index', (err: BusinessError) => {
      if (err.code) {
        return;
      }
    });
  }

  /**
   * 返回键 / 侧滑由页面的 onBackPress 统一处理（交给网页判断关弹层、回今天、两次退出）。
   * 页面不在时才走到这里，直接交回系统退出应用。
   */
  onBackPressed(): boolean {
    return false;
  }

  /** 把 Want 里的日程 id / 桌面卡片进入标记记下来；页面已加载就直接推过去 */
  private absorbLaunch(want: Want): void {
    const params: Record<string, Object> | undefined = want.parameters;
    if (params === undefined) {
      return;
    }
    const rawOpenToday: Object | undefined = params['qdOpenToday'];
    const rawOpenAnniversary: Object | undefined = params['qdOpenAnniversary'];
    const rawOpenSettings: Object | undefined = params['qdOpenSettings'];
    const rawOpenFocus: Object | undefined = params['qdOpenFocus'];
    const rawId: Object | undefined = params['qdScheduleId'];
    let payload: LaunchPayload | null = null;
    if (rawOpenFocus !== undefined && typeof rawOpenFocus === 'string' && (rawOpenFocus as string).length > 0) {
      payload = { scheduleId: '', date: '', openFocus: true };
    } else if (rawOpenSettings !== undefined && typeof rawOpenSettings === 'string' && (rawOpenSettings as string).length > 0) {
      payload = { scheduleId: '', date: '', openSettings: true };
    } else if (rawOpenAnniversary !== undefined && typeof rawOpenAnniversary === 'string') {
      payload = {
        scheduleId: '',
        date: '',
        openAnniversary: true,
        anniversaryId: rawOpenAnniversary as string
      };
    } else if (rawOpenToday !== undefined && typeof rawOpenToday === 'string' && (rawOpenToday as string).length > 0) {
      payload = { scheduleId: '', date: '', openToday: true };
    } else if (rawId !== undefined && typeof rawId === 'string') {
      const scheduleId: string = rawId as string;
      if (scheduleId.length > 0) {
        const rawDate: Object | undefined = params['qdDate'];
        const date: string = rawDate !== undefined && typeof rawDate === 'string' ? rawDate as string : '';
        payload = { scheduleId: scheduleId, date: date };
      }
    }
    if (payload === null) {
      return;
    }
    const text: string = LaunchIntent.put(payload);

    const controller = webController.get();
    if (controller === null) {
      // 冷启动：WebView 还没建好，等网页起来自己 take
      return;
    }
    const literal: string = JSON.stringify(text);
    controller
      .runJavaScript(`window.__qdLaunch && window.__qdLaunch(${literal})`)
      .catch(() => {});
  }
}