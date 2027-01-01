import { common, wantAgent } from '@kit.AbilityKit';
import { reminderAgentManager } from '@kit.BackgroundTasksKit';
import { notificationManager } from '@kit.NotificationKit';
import { preferences } from '@kit.ArkData';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

const LOG_DOMAIN: number = 0x0000;
const LOG_TAG: string = 'QuickDOReminder';

/**
 * 到点提醒。
 *
 * 首选系统「后台代理提醒」（reminderAgentManager）：提醒登记在系统里，App 被杀、手机重启后依然会响。
 * 但它属于 HarmonyOS NEXT 的**受限开放能力**（reminder_capability）：需要华为侧给应用开通，
 * 调试签名 / 未开通的包调用 publishReminder 会被云侧校验拒绝（日志里是
 * "VerifyCloudCapability failed ... capability = reminder_capability"，对外报 1700002）。
 *
 * 所以这里做了两级：
 * 1) 先尝试代理提醒；一旦被拒就记下 agentBlocked，之后不再重复尝试；
 * 2) 降级成都本地定时器 + notificationManager 本地通知：App 进程活着（前台或刚切后台）时准点弹。
 *    这条路径不需要任何受限能力，只要用户开了通知权限。
 *
 * 网页每改一次日程都会推全量计划上来，原生侧「清空旧的 → 重新登记 / 重排定时器」。
 */

interface PlanDate {
  year: number;
  month: number;
  day: number;
}

/** 网页侧 ReminderPlanItem 的对应结构 */
interface PlanItem {
  id: string;
  /** 所属日程 / 纪念日 id；通知点进来时用它定位并高亮 */
  scheduleId: string;
  title: string;
  content: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  daily: boolean;
  until: PlanDate | null;
  /** true：纪念日提醒，点通知打开纪念日详情而不是日程 */
  anniversary: boolean;
  /** true：备份提醒，点通知打开设置页的备份区域 */
  backup?: boolean;
}

/** 专注 / 休息结束定时通知载荷 */
interface FocusEndPayload {
  at: number;
  title: string;
  content: string;
}

export interface ReminderSyncResult {
  /** 本次成功登记的代理提醒条数 */
  published: number;
  /** 生效的提醒条数（代理提醒被拒时 = 本地定时器数量） */
  confirmed: number;
  /** 通知权限是否已开 */
  allowed: boolean;
  /** 系统是否拒绝了「后台代理提醒」能力（受限能力未开通） */
  agentBlocked: boolean;
  /** 降级后由本地定时器负责的提醒条数 */
  local: number;
  /** 登记失败时的第一条错误（code: message），供界面排查 */
  error: string;
}

export interface PermissionResult {
  allowed: boolean;
}

const BUNDLE: string = 'com.jinian.app';
const ABILITY: string = 'EntryAbility';
/** 本地定时器最长排这么久之后的提醒（更远的等下次打开 App 再排） */
const LOCAL_MAX_AHEAD_MS: number = 24 * 60 * 60 * 1000;
/** 定时通知 id 的持久化位置：跨进程存活，重启后才有得撤 */
const PREFS_NAME: string = 'quick-do-reminders';
const SCHEDULED_IDS_KEY: string = 'scheduledNotificationIds';
/** 专注结束通知的独立持久化键：绝不放进 scheduledIds，日程提醒全量重排时不会误撤它 */
const FOCUS_NOTIFICATION_KEY: string = 'focusTimerNotificationId';
/** 专注结束通知固定使用独立 id 段（日程通知占用 100001–200000），避免跨进程重启后与日程通知互撤 */
const FOCUS_NOTIFICATION_ID: number = 300001;

function toDateTime(date: PlanDate, hour: number, minute: number): reminderAgentManager.LocalDateTime {
  const value: reminderAgentManager.LocalDateTime = {
    year: date.year,
    month: date.month,
    day: date.day,
    hour: hour,
    minute: minute,
    second: 0
  };
  return value;
}

function atOf(item: PlanItem): number {
  return new Date(item.year, item.month - 1, item.day, item.hour, item.minute, 0, 0).getTime();
}

export class ReminderBridge {
  private static notificationSeq: number = 1;
  /** WantAgent 的 requestCode 要各不相同，否则系统会复用同一份参数 */
  private static requestSeq: number = 1;
  /** 系统拒绝过「后台代理提醒」后置为 true，之后只走本地通知 */
  private static agentBlocked: boolean = false;
  private static scheduledIds: number[] = [];
  private static focusNotificationId: number = 0;
  /** 通知槽是否已确保创建；同一进程只做一次 */
  private static slotReady: boolean = false;
  /** 应用上下文，用来开偏好存储；由 QuickDoBridge.bind 注入，没绑上时持久化降级为纯内存 */
  private static appContext: common.Context | null = null;

  /** 绑定上下文：偏好存储需要它；不绑也不崩，只是通知 id 不跨进程持久化 */
  static bindContext(context: common.Context): void {
    ReminderBridge.appContext = context;
  }

  /**
   * 确保提醒用的通知槽存在。
   *
   * 不建槽的话系统会在首次发通知时自动建一个，槽类型由通知内容推断，
   * 等级可能落到 LEVEL_MIN（无图标、无横幅、无声音）—— 到点提醒就变成静默的。
   * 这里显式建成 SERVICE_INFORMATION（对应 LEVEL_HIGH：状态栏图标 + 横幅 + 声音），
   * 与安卓端 `ensureChannel` 的 `IMPORTANCE_HIGH` 对齐。
   *
   * 注意：SDK 的 addSlot 只接受 SlotType，不能传自定义等级 / 震动 / 声音字段；
   * 这些由槽类型的默认等级决定，用户可在系统通知设置里再调。
   * 槽同类型唯一且只能建一次，重复调用会被系统忽略，所以用 slotReady 记住。
   */
  private static async ensureSlot(): Promise<void> {
    if (ReminderBridge.slotReady) {
      return;
    }
    try {
      await notificationManager.addSlot(notificationManager.SlotType.SERVICE_INFORMATION);
      ReminderBridge.slotReady = true;
    } catch (error) {
      // 1600003（连不上服务）等情况下建槽失败：不影响发通知，系统会自己兜一个槽
      const err = error as BusinessError;
      hilog.warn(LOG_DOMAIN, LOG_TAG, 'addSlot failed: %{public}s %{public}s', `${err.code}`, `${err.message}`);
    }
  }

  /** 通知权限是否已开（只读，不弹窗） */
  static async allowed(): Promise<boolean> {
    try {
      return await notificationManager.isNotificationEnabled();
    } catch (error) {
      return false;
    }
  }

  /** 申请通知权限；用户之前拒绝过就只能去系统设置里手动开 */
  static async requestAllow(context: common.UIAbilityContext): Promise<boolean> {
    try {
      const enabled: boolean = await notificationManager.isNotificationEnabled();
      if (enabled) {
        return true;
      }
      // 首次调用才会弹系统授权框；被拒之后再调不会弹第二次
      await notificationManager.requestEnableNotification(context);
      return await notificationManager.isNotificationEnabled();
    } catch (error) {
      return false;
    }
  }

  /**
   * 引导用户去「通知设置」半模态窗口（API 13+）。
   * 授权弹窗只有一次机会，用户拒绝过之后只能靠这个入口把开关打开，
   * 不然用户得自己翻 设置 → 通知和状态栏 → 记念。
   */
  static async openSettings(context: common.UIAbilityContext): Promise<boolean> {
    try {
      if (!canIUse('SystemCapability.Notification.NotificationSettings')) {
        return false;
      }
      await notificationManager.openNotificationSettings(context);
      return await notificationManager.isNotificationEnabled();
    } catch (error) {
      return false;
    }
  }

  /** 全量重排：先清空旧的代理提醒 + 本地定时器，再按最新计划重排 */
  static async sync(payload: string, allowed: boolean): Promise<ReminderSyncResult> {
    // 解析失败交给上层报告，不能用空数组代替，否则会撤销有效提醒。
    const items = JSON.parse(payload) as PlanItem[];
    if (!Array.isArray(items)) {
      throw new Error('提醒计划格式错误，已保留原有提醒');
    }

    await ReminderBridge.cancelScheduled();
    if (!ReminderBridge.agentBlocked) {
      try {
        await reminderAgentManager.cancelAllReminders();
      } catch (error) {
        // 没有历史提醒时也可能抛错，忽略
      }
    }

    // 有日程要提醒才建槽；空计划不必碰通知槽
    if (items.length > 0) {
      await ReminderBridge.ensureSlot();
    }

    // 没有需要提醒的日程：清空即可，不算失败
    if (items.length === 0) {
      const empty: ReminderSyncResult = {
        published: 0,
        confirmed: 0,
        allowed: allowed,
        agentBlocked: ReminderBridge.agentBlocked,
        local: 0,
        error: ''
      };
      return empty;
    }

    let published: number = 0;
    let failure: string = '';
    if (!ReminderBridge.agentBlocked) {
      for (const item of items) {
        try {
          await reminderAgentManager.publishReminder(ReminderBridge.toRequest(item));
          published += 1;
        } catch (error) {
          const err = error as BusinessError;
          const code: number = err.code === undefined ? 0 : err.code;
          if (failure.length === 0) {
            failure = `${code}: ${err.message === undefined ? '登记失败' : err.message}`;
          }
          // 1700002：能力未开通 / 超出限额；1700003：参数不合法；
          // 201：受限权限没授予（上架包里暂时摘掉了 ACL 权限），同样直接降级
          if (code === 1700002 || code === 1700003 || code === 201) {
            ReminderBridge.agentBlocked = true;
            break;
          }
        }
      }
      if (!ReminderBridge.agentBlocked && published === items.length && items.length > 0) {
        const result: ReminderSyncResult = {
          published: published,
          confirmed: await ReminderBridge.systemCount(published),
          allowed: allowed,
          agentBlocked: false,
          local: 0,
          error: ''
        };
        return result;
      }
    }

    // 走到这里说明代理提醒用不了（或一条都没登记成功）：改用本地定时通知兜底
    const local: number = await ReminderBridge.publishScheduledItems(items);
    const result: ReminderSyncResult = {
      published: published,
      confirmed: local,
      allowed: allowed,
      agentBlocked: ReminderBridge.agentBlocked,
      local: local,
      error: ReminderBridge.agentBlocked ? '系统未开放「后台代理提醒」能力，已降级为系统定时通知' : failure
    };
    return result;
  }

  /** 设置页的「发测试提醒」：1 分钟后弹一条（代理提醒不可用时走本地通知） */
  static async publishTest(): Promise<boolean> {
    const at: Date = new Date(Date.now() + 60 * 1000);
    if (!ReminderBridge.agentBlocked) {
      try {
        await reminderAgentManager.publishReminder(ReminderBridge.buildTestRequest(at));
        return true;
      } catch (error) {
        const err = error as BusinessError;
        const code: number = err.code === undefined ? 0 : err.code;
        if (code === 1700002 || code === 1700003 || code === 201) {
          ReminderBridge.agentBlocked = true;
        } else {
          return false;
        }
      }
    }
    // 交给系统定时通知：到点由通知服务发，App 被清理也能弹
    return await ReminderBridge.publishAt(
      '记念 · 测试提醒',
      '看到这条说明到点提醒已经通了。',
      '',
      Date.now() + 60 * 1000,
      false,
      false
    );
  }

  /**
   * 专注计时到点的系统定时通知：独立存 id，不走代理提醒、不进 scheduledIds，
   * 因此 ReminderBridge.sync 全量重排日程提醒时不会清掉它；App 被杀/冻结也由通知服务发出。
   * 点通知通过 qdOpenFocus 拉起专注页。
   */
  static async setFocusEnd(payloadJson: string): Promise<boolean> {
    let payload: FocusEndPayload;
    try {
      payload = JSON.parse(payloadJson) as FocusEndPayload;
    } catch (error) {
      return false;
    }
    if (payload === null || typeof payload.at !== 'number' || !(payload.at > 0) || payload.at !== payload.at) {
      return false;
    }
    const at: number = Math.round(payload.at);
    await ReminderBridge.clearFocusEnd();
    if (at <= Date.now() + 800) {
      return false;
    }
    if (!(await ReminderBridge.allowed())) {
      hilog.warn(LOG_DOMAIN, LOG_TAG, 'focus end notification skipped: permission disabled');
      return false;
    }
    await ReminderBridge.ensureSlot();
    try {
      const title: string = typeof payload.title === 'string' && payload.title.length > 0 ? payload.title : '专注完成';
      const body: string = typeof payload.content === 'string' ? payload.content : '';
      const normal: notificationManager.NotificationBasicContent = {
        title: title,
        text: body
      };
      const notificationContent: notificationManager.NotificationContent = {
        notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
        normal: normal
      };
      const id: number = FOCUS_NOTIFICATION_ID;
      const request: notificationManager.NotificationRequest = {
        id: id,
        content: notificationContent,
        deliveryTime: at,
        notificationSlotType: notificationManager.SlotType.SERVICE_INFORMATION,
        tapDismissed: true
      };
      const agent: object | undefined = await ReminderBridge.wantAgentOf('', false, false, true);
      if (agent !== undefined) {
        request.wantAgent = agent;
      }
      await notificationManager.publish(request);
      ReminderBridge.focusNotificationId = id;
      await ReminderBridge.saveFocusNotificationId(id);
      hilog.info(LOG_DOMAIN, LOG_TAG, 'focus timer notification scheduled: %{public}d at %{public}d', id, at);
      return true;
    } catch (error) {
      const err = error as BusinessError;
      hilog.error(
        LOG_DOMAIN,
        LOG_TAG,
        'setFocusEnd failed: %{public}s %{public}s',
        `${err.code}`,
        `${err.message}`
      );
      return false;
    }
  }

  /** 撤销当前登记的专注结束通知（暂停/重置/已完成时调用）；不影响任何日程提醒 */
  static async clearFocusEnd(): Promise<void> {
    const ids: number[] = [];
    if (ReminderBridge.focusNotificationId > 0) {
      ids.push(ReminderBridge.focusNotificationId);
      ReminderBridge.focusNotificationId = 0;
    }
    try {
      const store = await ReminderBridge.prefs();
      if (store !== null) {
        const raw: preferences.ValueType = await store.get(FOCUS_NOTIFICATION_KEY, 0);
        const storedId: number = typeof raw === 'number' ? raw : 0;
        if (storedId > 0 && !ids.includes(storedId)) {
          ids.push(storedId);
        }
        if (storedId !== 0) {
          await store.put(FOCUS_NOTIFICATION_KEY, 0);
          await store.flush();
        }
      }
    } catch (error) {
      // 偏好读取失败时按内存 id 撤回即可
    }
    for (const id of ids) {
      try {
        await notificationManager.cancel(id);
      } catch (error) {
        // 已经弹过或已被系统清掉，忽略
      }
    }
  }

  private static async saveFocusNotificationId(id: number): Promise<void> {
    try {
      const store = await ReminderBridge.prefs();
      if (store === null) {
        return;
      }
      await store.put(FOCUS_NOTIFICATION_KEY, id);
      await store.flush();
    } catch (error) {
      hilog.warn(LOG_DOMAIN, LOG_TAG, 'persist focus notification id failed');
    }
  }

  /** 当前生效的提醒条数（给界面显示） */
  static localCount(): number {
    return ReminderBridge.scheduledIds.length;
  }

  private static async systemCount(fallback: number): Promise<number> {
    try {
      const valid: Array<reminderAgentManager.ReminderRequest> =
        await reminderAgentManager.getValidReminders();
      return valid.length;
    } catch (error) {
      return fallback;
    }
  }

  /** 代理提醒不可用时的兜底：把 24 小时内的提醒交给系统定时通知 */
  private static async publishScheduledItems(items: PlanItem[]): Promise<number> {
    await ReminderBridge.cancelScheduled();
    const now: number = Date.now();
    let count: number = 0;
    for (const item of items) {
      const at: number = atOf(item);
      const delay: number = at - now;
      if (delay <= 0 || delay > LOCAL_MAX_AHEAD_MS) {
        continue;
      }
      const ok: boolean = await ReminderBridge.publishAt(
        item.title,
        item.content,
        item.scheduleId,
        at,
        item.anniversary === true,
        item.backup === true
      );
      if (ok) {
        count += 1;
      }
    }
    // 落盘：App 重启后 cancelScheduled 才知道要撤哪些
    await ReminderBridge.saveScheduledIds(ReminderBridge.scheduledIds);
    hilog.info(LOG_DOMAIN, LOG_TAG, 'scheduled notifications: %{public}d', count);
    return count;
  }

  /**
   * 到点由系统发的定时通知：把 deliveryTime 交给通知服务，App 被清理/被冻结也能弹。
   * 这是没有「后台代理提醒」能力时最可靠的兜底（setTimeout 在后台会被冻结，不能依赖）。
   */
  private static async publishAt(
    title: string,
    content: string,
    targetId: string,
    at: number,
    anniversary: boolean,
    openSettings: boolean
  ): Promise<boolean> {
    try {
      const normal: notificationManager.NotificationBasicContent = {
        title: title,
        text: content
      };
      const notificationContent: notificationManager.NotificationContent = {
        notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
        normal: normal
      };
      const id: number = ReminderBridge.nextNotificationId();
      const request: notificationManager.NotificationRequest = {
        id: id,
        content: notificationContent,
        deliveryTime: at,
        // 显式指定槽类型：否则系统会按内容推断一个槽，等级可能落到 LEVEL_MIN（静默）。
        // 与 ensureSlot 建的 SERVICE_INFORMATION（LEVEL_HIGH）对应。
        // 用 notificationSlotType（since 11）而不是已废弃的 slotType。
        notificationSlotType: notificationManager.SlotType.SERVICE_INFORMATION,
        // 到点自动清掉，不留在通知栏里堆积
        tapDismissed: true
      };
      const agent: object | undefined = await ReminderBridge.wantAgentOf(
        targetId,
        anniversary,
        openSettings,
        false
      );
      if (agent !== undefined) {
        request.wantAgent = agent;
      }
      await notificationManager.publish(request);
      ReminderBridge.scheduledIds.push(id);
      hilog.info(LOG_DOMAIN, LOG_TAG, 'scheduled notification %{public}d at %{public}d', id, at);
      return true;
    } catch (error) {
      const err = error as BusinessError;
      hilog.error(
        LOG_DOMAIN,
        LOG_TAG,
        'schedule notification failed: %{public}s %{public}s',
        `${err.code}`,
        `${err.message}`
      );
      return false;
    }
  }

  /**
   * 重排前撤掉上一次排的定时通知，避免同一条弹两次。
   *
   * 通知 id 必须跨进程持久化：只放在内存数组里的话，App 重启后数组空了，
   * 上一次排的定时通知还挂在系统里撤不掉 —— 用户改一次日程就会收到重复提醒。
   * 安卓端 PR #2 也是把 id 存进 prefs 来解决同一个问题，这里用 preferences 对齐。
   */
  private static async cancelScheduled(): Promise<void> {
    const memoryIds: number[] = ReminderBridge.scheduledIds;
    ReminderBridge.scheduledIds = [];

    // 内存里的 + 持久化的都要撤：前者是本次进程排的，后者是上次进程排的
    const storedIds: number[] = await ReminderBridge.loadScheduledIds();
    const ids: number[] = memoryIds.concat(storedIds.filter((id: number) => !memoryIds.includes(id)));

    for (const id of ids) {
      try {
        await notificationManager.cancel(id);
      } catch (error) {
        // 已经弹过或已被系统清掉，忽略
      }
    }
    await ReminderBridge.saveScheduledIds([]);
  }

  /** 读出上次进程排的定时通知 id；读不到就当没有 */
  private static async loadScheduledIds(): Promise<number[]> {
    try {
      const store = await ReminderBridge.prefs();
      if (store === null) {
        return [];
      }
      const raw: preferences.ValueType = await store.get(SCHEDULED_IDS_KEY, '');
      if (typeof raw !== 'string' || raw.length === 0) {
        return [];
      }
      const parsed: number[] = JSON.parse(raw) as number[];
      return Array.isArray(parsed) ? parsed.filter((id: number) => typeof id === 'number') : [];
    } catch (error) {
      // 读失败按「没有旧通知」处理，最坏是多弹一次，不会崩
      return [];
    }
  }

  /** 把当前排的定时通知 id 落盘，重启后才有得撤 */
  private static async saveScheduledIds(ids: number[]): Promise<void> {
    try {
      const store = await ReminderBridge.prefs();
      if (store === null) {
        return;
      }
      await store.put(SCHEDULED_IDS_KEY, JSON.stringify(ids));
      await store.flush();
    } catch (error) {
      // 写失败只影响「重启后能否撤回」，当前进程内仍靠内存数组兜住
      hilog.warn(LOG_DOMAIN, LOG_TAG, 'persist scheduled ids failed');
    }
  }

  /** 取偏好存储；上下文没绑上或初始化失败时返回 null，调用方各自降级 */
  private static async prefs(): Promise<preferences.Preferences | null> {
    try {
      const context = ReminderBridge.appContext;
      if (context === null) {
        return null;
      }
      return await preferences.getPreferences(context, PREFS_NAME);
    } catch (error) {
      return null;
    }
  }

  /**
   * 通知里带一个 WantAgent：用户点通知时由系统代拉起 EntryAbility。
   * 不带的话点通知只会把通知划掉（这正是「能看到提醒但点不进应用」的原因）。
   */
  private static async wantAgentOf(
    targetId: string,
    anniversary: boolean,
    openSettings: boolean,
    openFocus: boolean
  ): Promise<object | undefined> {
    try {
      const params: Record<string, Object> = {};
      if (openFocus) {
        params['qdOpenFocus'] = '1';
      } else if (openSettings) {
        params['qdOpenSettings'] = '1';
      } else if (targetId.length > 0) {
        if (anniversary) {
          params['qdOpenAnniversary'] = targetId;
        } else {
          params['qdScheduleId'] = targetId;
        }
      }
      const info: wantAgent.WantAgentInfo = {
        wants: [
          {
            bundleName: BUNDLE,
            abilityName: ABILITY,
            parameters: params
          }
        ],
        actionType: wantAgent.OperationType.START_ABILITY,
        requestCode: ReminderBridge.nextRequestCode(),
        actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG]
      };
      const agent: object = await wantAgent.getWantAgent(info);
      return agent;
    } catch (error) {
      const err = error as BusinessError;
      hilog.error(
        LOG_DOMAIN,
        LOG_TAG,
        'getWantAgent failed: %{public}s %{public}s',
        `${err.code}`,
        `${err.message}`
      );
      return undefined;
    }
  }

  private static toRequest(item: PlanItem): reminderAgentManager.ReminderRequestCalendar {
    const date: PlanDate = { year: item.year, month: item.month, day: item.day };
    const isAnniversary: boolean = item.anniversary === true;
    const clickParams: Record<string, Object> = {};
    if (item.backup === true) {
      clickParams['qdOpenSettings'] = '1';
    } else if (isAnniversary) {
      clickParams['qdOpenAnniversary'] = item.scheduleId;
    } else {
      clickParams['qdScheduleId'] = item.scheduleId;
    }
    const req: reminderAgentManager.ReminderRequestCalendar = {
      reminderType: reminderAgentManager.ReminderType.REMINDER_TYPE_CALENDAR,
      dateTime: toDateTime(date, item.hour, item.minute),
      title: item.title,
      content: item.content,
      expiredContent: item.content,
      notificationId: ReminderBridge.nextNotificationId(),
      ringDuration: 0, // 0 = 跟随系统通知铃声；>0 会改用代理提醒自带提示音并走闹钟音量
      slotType: notificationManager.SlotType.SERVICE_INFORMATION,
      snoozeTimes: 2,
      timeInterval: 300,
      wantAgent: {
        pkgName: BUNDLE,
        abilityName: ABILITY,
        parameters: clickParams
      }
    };
    if (item.daily) {
      // 每天打卡：一条提醒每天重复，到结束日为止
      req.daysOfWeek = [1, 2, 3, 4, 5, 6, 7];
      if (item.until !== null) {
        req.endDateTime = toDateTime(item.until, item.hour, item.minute);
      }
    }
    return req;
  }

  private static buildTestRequest(at: Date): reminderAgentManager.ReminderRequestCalendar {
    const req: reminderAgentManager.ReminderRequestCalendar = {
      reminderType: reminderAgentManager.ReminderType.REMINDER_TYPE_CALENDAR,
      dateTime: {
        year: at.getFullYear(),
        month: at.getMonth() + 1,
        day: at.getDate(),
        hour: at.getHours(),
        minute: at.getMinutes(),
        second: 0
      },
      title: '记念 · 测试提醒',
      content: '看到这条说明到点提醒已经通了。',
      expiredContent: '看到这条说明到点提醒已经通了。',
      notificationId: ReminderBridge.nextNotificationId(),
      ringDuration: 0, // 0 = 跟随系统通知铃声；>0 会改用代理提醒自带提示音并走闹钟音量
      slotType: notificationManager.SlotType.SERVICE_INFORMATION,
      snoozeTimes: 1,
      timeInterval: 300,
      wantAgent: { pkgName: BUNDLE, abilityName: ABILITY }
    };
    return req;
  }

  private static nextRequestCode(): number {
    ReminderBridge.requestSeq = (ReminderBridge.requestSeq % 100000) + 1;
    return ReminderBridge.requestSeq;
  }

  private static nextNotificationId(): number {
    ReminderBridge.notificationSeq = (ReminderBridge.notificationSeq % 100000) + 1;
    return 100000 + ReminderBridge.notificationSeq;
  }
}
