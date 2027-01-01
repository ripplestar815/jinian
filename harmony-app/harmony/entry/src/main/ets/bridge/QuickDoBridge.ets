import { common, Want } from '@kit.AbilityKit';
import { fileIo as fs, fileUri, picker } from '@kit.CoreFileKit';
import { formProvider } from '@kit.FormKit';
import { photoAccessHelper } from '@kit.MediaLibraryKit';
import { dataSharePredicates } from '@kit.ArkData';
import { util } from '@kit.ArkTS';
import { window } from '@kit.ArkUI';
import { systemShare } from '@kit.ShareKit';
import { webview } from '@kit.ArkWeb';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { PermissionResult, ReminderBridge, ReminderSyncResult } from './ReminderBridge';
import { LaunchIntent } from './LaunchIntent';
import {
  AnniversaryWidgetSnapshot,
  bindWidgetForm as bindAnniversaryForm,
  clearPendingAnniversaryPin,
  listWidgetForms,
  reconcileWidgetForms,
  refreshAnniversaryForms,
  refreshWidgetForms,
  saveAnniversarySnapshot,
  savePendingAnniversaryPin,
  saveWidgetSnapshot,
  updateAnniversaryForm,
  WidgetRefreshStats,
  WidgetFormRecord,
  WidgetSnapshot,
  writeAnniversaryCovers
} from './WidgetData';

const WIDGET_LOG_DOMAIN: number = 0x0000;
const WIDGET_LOG_TAG: string = 'QuickDOWidget';

const PAPER: string = '#FBF6EA';
const BOARD: string = '#23211F';
const INK_LIGHT: string = '#2B2927';
const INK_DARK: string = '#F3EDE0';
/** 相册保存对话框一次最多 100 张 */
const SAVE_BATCH: number = 100;

interface PhotoExportItem {
  name: string;
  dataUrl: string;
}

interface ExportSessionPayload {
  action: string;
  sessionId: string;
  items?: Array<PhotoExportItem>;
}

interface StagedExportFile {
  path: string;
  name: string;
}

interface PhotoSaveResult {
  saved: number;
}

interface DynamicMediaItem {
  videoUrl: string;
  coverUrl: string;
}

interface DynamicMediaSet {
  tall: DynamicMediaItem | null;
  wide: DynamicMediaItem | null;
}

interface WidgetSyncJob {
  context: common.UIAbilityContext;
  snapshotJson: string;
  callbackId: string;
  receivedAt: number;
}

interface AnniversarySyncJob {
  context: common.UIAbilityContext;
  payloadJson: string;
  coversJson: string;
  callbackId: string;
}

/**
 * 暴露给网页的原生能力（window.QuickDoNative）。
 *
 * 目前只有两件事：
 * - saveTextFile：ArkWeb 里 <a download> 不生效，导出备份必须走系统文件保存器；
 * - setThemeMode：状态栏 / 窗口底色同步成纸或黑板，深色下不露亮边。
 *
 * 实例在页面 struct 的字段里就创建（javaScriptProxy 需要一个非空对象），
 * 上下文与 controller 在 aboutToAppear 里通过 bind() 补上。
 */
export class QuickDoBridge {
  private context: common.UIAbilityContext | null = null;
  private controller: webview.WebviewController | null = null;
  private widgetQueue: Array<WidgetSyncJob> = [];
  private exportSessions: Map<string, Array<StagedExportFile>> = new Map();
  private widgetSyncBusy: boolean = false;
  private anniversaryQueue: Array<AnniversarySyncJob> = [];
  private anniversarySyncBusy: boolean = false;

  bind(context: common.UIAbilityContext, controller: webview.WebviewController): void {
    this.context = context;
    this.controller = controller;
    // 提醒侧要开偏好存储存通知 id（跨进程才能撤回旧通知），同样需要上下文
    ReminderBridge.bindContext(context);
  }

  /** 网页调用：QuickDoNative.saveTextFile(name, content, callbackId) */
  saveTextFile(name: string, content: string, callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    this.writeToDocument(context, name, content, callbackId);
  }

  /** 网页调用：QuickDoNative.setThemeMode('light' | 'dark') */
  setThemeMode(mode: string): void {
    const context = this.context;
    if (context === null) {
      return;
    }
    this.applySystemBar(context, mode);
  }

  /** 网页调用：QuickDoNative.setKeepScreenOn(on) 专注计时保持屏幕常亮 */
  setKeepScreenOn(on: boolean): void {
    const context = this.context;
    if (context === null) {
      return;
    }
    window
      .getLastWindow(context)
      .then((win: window.Window) => win.setWindowKeepScreenOn(on))
      .catch(() => {
        // 保持常亮失败不影响计时
      });
  }

  /**
   * 网页调用：QuickDoNative.exitApp()
   * 首启隐私提示里的「不同意并退出」用：用户不同意政策时不进主界面，直接结束应用。
   * 调用失败不抛错，由网页侧降级成「请按系统返回键退出」的提示。
   */
  exitApp(): void {
    const context = this.context;
    if (context === null) {
      return;
    }
    try {
      context.terminateSelf();
    } catch (error) {
      // 退不掉就交给系统返回键兜底，不阻断网页流程
    }
  }

  /** 网页调用：QuickDoNative.setReminders(planJson, callbackId) */
  setReminders(planJson: string, callbackId: string): void {
    if (this.context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    this.applyReminders(planJson, callbackId);
  }

  /** 网页调用：QuickDoNative.requestNotificationPermission(callbackId) */
  requestNotificationPermission(callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    this.applyPermissionRequest(context, callbackId);
  }

  /** 网页调用：QuickDoNative.openNotificationSetting(callbackId) */
  openNotificationSetting(callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    this.applyOpenNotificationSettings(context, callbackId);
  }

  /** 网页调用：QuickDoNative.testReminder(callbackId) */
  testReminder(callbackId: string): void {
    this.applyTestReminder(callbackId);
  }

  /** 网页调用：QuickDoNative.setFocusTimerEnd(json, callbackId) */
  setFocusTimerEnd(json: string, callbackId: string): void {
    this.applyFocusTimerEnd(json, callbackId);
  }

  /** 网页调用：QuickDoNative.clearFocusTimerEnd(callbackId) */
  clearFocusTimerEnd(callbackId: string): void {
    this.applyClearFocusTimerEnd(callbackId);
  }

  /**
   * 网页调用：QuickDoNative.takeLaunchIntent(callbackId)
   * 回调 message 是 JSON（{ scheduleId, date }），没有就返回空串。
   */
  takeLaunchIntent(callbackId: string): void {
    this.resolve(callbackId, true, LaunchIntent.take());
  }

  /**
   * 网页调用：QuickDoNative.savePhotos(itemsJson, callbackId)
   * 把随感照片批量存进相册：先把 data URL 落到缓存文件，再交给系统「保存到相册」对话框
   * （一次最多 100 张），用户同意后把字节写进返回的 uri。
   */
  savePhotos(itemsJson: string, callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    this.applySavePhotos(context, itemsJson, callbackId);
  }

  /**
   * 网页调用：QuickDoNative.saveExportSession(payloadJson, callbackId)
   * 高清多页海报会话保存：append 每次只把当页写入原生缓存临时文件就回执（前端随即释放 data URL），
   * commit 对整份会话只弹一次系统「保存到相册」确认框并拷贝原字节（PNG 圆角 alpha 不丢），abort 不弹框清理临时文件。
   */
  saveExportSession(payloadJson: string, callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    this.applySaveExportSession(context, payloadJson, callbackId);
  }
  /**
   * 网页调用：QuickDoNative.shareImage(payloadJson, callbackId)
   * payloadJson: { name, dataUrl }（PNG/JPEG data URL）。写缓存文件后只把 file uri 交给系统分享面板，
   * 不走大图 base64 IPC；不需要相册或网络权限。面板 dismiss 后延迟清理临时文件，并清扫 24 小时孤儿缓存。
   */
  shareImage(payloadJson: string, callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    this.applyShareImage(context, payloadJson, callbackId);
  }

  /**
   * 网页调用：QuickDoNative.pickMovingPhoto(slot, callbackId)
   * slot 为 'tall' | 'wide'。选一张动态照片，把其中的视频和封面按槽位导到沙箱；
   * 回调 message 是 JSON { tall, wide } 或者空串（用户取消）。
   */
  pickMovingPhoto(slot: string, callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    this.applyPickMovingPhoto(context, slot === 'wide' ? 'wide' : 'tall', callbackId);
  }

  /** 网页调用：QuickDoNative.getMovingPhoto(callbackId)：读取已保存的横竖屏动态壁纸 */
  getMovingPhoto(callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, true, '');
      return;
    }
    this.resolve(callbackId, true, this.dynamicMediaJson(context));
  }

  /** 网页调用：QuickDoNative.clearMovingPhoto(callbackId)：删除已保存的动态壁纸 */
  clearMovingPhoto(callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    this.applyClearMovingPhoto(context, callbackId);
  }

  /** 网页调用：QuickDoNative.setWidgetSnapshot(snapshotJson, callbackId)：同步只读桌面卡片快照 */
  setWidgetSnapshot(snapshotJson: string, callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    this.widgetQueue.push({
      context: context,
      snapshotJson: snapshotJson,
      callbackId: callbackId,
      receivedAt: Date.now()
    });
    if (!this.widgetSyncBusy) {
      void this.drainWidgetQueue();
    }
  }

  /** 串行处理快照写入与卡片刷新，保证卡片最终显示最后一次提交的数据 */
  private async drainWidgetQueue(): Promise<void> {
    if (this.widgetSyncBusy) {
      return;
    }
    const job: WidgetSyncJob | undefined = this.widgetQueue.shift();
    if (job === undefined) {
      return;
    }
    this.widgetSyncBusy = true;
    const startedAt: number = Date.now();
    try {
      if (job.snapshotJson.length > 20000) {
        throw new Error('桌面卡片数据过大');
      }
      // 同步调用在第一个 await 之前完成：即使网页马上切后台，快照文件也已落盘
      const snapshot: WidgetSnapshot = saveWidgetSnapshot(job.context, job.snapshotJson);
      const writtenAt: number = Date.now();
      const stats: WidgetRefreshStats = await refreshWidgetForms(job.context, snapshot);
      const finishedAt: number = Date.now();
      hilog.info(
        WIDGET_LOG_DOMAIN,
        WIDGET_LOG_TAG,
        'widget sync wait=%{public}d write=%{public}d refresh=%{public}d total=%{public}d age=%{public}d updated=%{public}d skipped=%{public}d',
        startedAt - job.receivedAt,
        writtenAt - startedAt,
        finishedAt - writtenAt,
        finishedAt - job.receivedAt,
        startedAt - snapshot.generatedAt,
        stats.updated,
        stats.skipped
      );
      this.resolve(job.callbackId, true, '');
    } catch (error) {
      const err = error as BusinessError;
      const message: string = err.message === undefined ? '同步桌面卡片失败' : err.message;
      hilog.warn(WIDGET_LOG_DOMAIN, WIDGET_LOG_TAG, 'widget sync failed: %{public}s', message);
      this.resolve(job.callbackId, false, message);
    } finally {
      this.widgetSyncBusy = false;
      if (this.widgetQueue.length > 0) {
        void this.drainWidgetQueue();
      }
    }
  }

  /** 网页调用：QuickDoNative.setAnniversaryWidget(payloadJson, coversJson, callbackId) */
  setAnniversaryWidget(payloadJson: string, coversJson: string, callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    this.anniversaryQueue.push({
      context: context,
      payloadJson: payloadJson,
      coversJson: coversJson,
      callbackId: callbackId
    });
    if (!this.anniversarySyncBusy) {
      void this.drainAnniversaryQueue();
    }
  }

  /** 串行处理纪念日快照与封面落盘，再刷新全部纪念日卡片 */
  private async drainAnniversaryQueue(): Promise<void> {
    if (this.anniversarySyncBusy) {
      return;
    }
    const job: AnniversarySyncJob | undefined = this.anniversaryQueue.shift();
    if (job === undefined) {
      return;
    }
    this.anniversarySyncBusy = true;
    try {
      if (job.payloadJson.length > 200000) {
        throw new Error('纪念日卡片数据过大');
      }
      if (job.coversJson.length > 8 * 1024 * 1024) {
        throw new Error('纪念日封面过大');
      }
      const snapshot: AnniversaryWidgetSnapshot = saveAnniversarySnapshot(
        job.context,
        job.payloadJson
      );
      writeAnniversaryCovers(job.context, job.coversJson);
      const stats: WidgetRefreshStats = await refreshAnniversaryForms(job.context, snapshot);
      hilog.info(
        WIDGET_LOG_DOMAIN,
        WIDGET_LOG_TAG,
        'anniversary sync updated=%{public}d skipped=%{public}d',
        stats.updated,
        stats.skipped
      );
      this.resolve(job.callbackId, true, '');
    } catch (error) {
      const err = error as BusinessError;
      const message: string = err.message === undefined ? '同步纪念日卡片失败' : err.message;
      hilog.warn(WIDGET_LOG_DOMAIN, WIDGET_LOG_TAG, 'anniversary sync failed: %{public}s', message);
      this.resolve(job.callbackId, false, message);
    } finally {
      this.anniversarySyncBusy = false;
      if (this.anniversaryQueue.length > 0) {
        void this.drainAnniversaryQueue();
      }
    }
  }

  /** 网页调用：QuickDoNative.getWidgetForms(callbackId) → JSON 数组 */
  getWidgetForms(callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    try {
      reconcileWidgetForms(context)
        .then((forms: WidgetFormRecord[]) => {
          this.resolve(callbackId, true, JSON.stringify(forms));
        })
        .catch(() => {
          this.resolve(callbackId, true, JSON.stringify(listWidgetForms(context)));
        });
    } catch (error) {
      const err = error as BusinessError;
      this.resolve(callbackId, false, err.message === undefined ? '读取卡片失败' : err.message);
    }
  }

  /** 网页调用：QuickDoNative.bindWidgetForm(formId, itemId, callbackId) */
  bindWidgetForm(formId: string, itemId: string, callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    const ok: boolean = bindAnniversaryForm(context, formId, itemId);
    if (!ok) {
      this.resolve(callbackId, false, '没有找到这张卡片，请删掉后重新添加');
      return;
    }
    updateAnniversaryForm(context, formId)
      .then(() => this.resolve(callbackId, true, ''))
      .catch(() => this.resolve(callbackId, true, ''));
  }

  /**
   * 网页调用：QuickDoNative.openAnniversaryWidgetManager(itemId, callbackId)
   * 拉起系统卡片管理页面，优先展示纪念日卡片；系统会在用户确认添加时将卡片绑定到 itemId。
   */
  openAnniversaryWidgetManager(itemId: string, callbackId: string): void {
    const context = this.context;
    if (context === null) {
      this.resolve(callbackId, false, '应用还没准备好，请重试');
      return;
    }
    try {
      savePendingAnniversaryPin(context, itemId);
      const want: Want = {
        bundleName: context.abilityInfo.bundleName,
        abilityName: 'EntryFormAbility',
        parameters: {
          'ohos.extra.param.key.form_dimension': 2,
          'ohos.extra.param.key.form_name': 'anniversary',
          'ohos.extra.param.key.module_name': 'entry'
        }
      };
      formProvider.openFormManager(want);
      this.resolve(callbackId, true, '');
    } catch (error) {
      clearPendingAnniversaryPin(context);
      const err = error as BusinessError;
      const message: string = err.message === undefined ? '打开卡片管理失败' : err.message;
      hilog.warn(WIDGET_LOG_DOMAIN, WIDGET_LOG_TAG, 'openFormManager failed: %{public}s', message);
      this.resolve(callbackId, false, message);
    }
  }

  private async applyPickMovingPhoto(
    context: common.UIAbilityContext,
    slot: string,
    callbackId: string
  ): Promise<void> {
    try {
      const options = new photoAccessHelper.PhotoSelectOptions();
      options.MIMEType = photoAccessHelper.PhotoViewMIMETypes.MOVING_PHOTO_IMAGE_TYPE;
      options.maxSelectNumber = 1;

      const pickerResult = await new photoAccessHelper.PhotoViewPicker().select(options);
      if (pickerResult.photoUris.length === 0) {
        this.resolve(callbackId, true, '');
        return;
      }
      const uri: string = pickerResult.photoUris[0];

      // picker 的 URI 带临时授权，可以直接用它取回 PhotoAsset
      const helper = photoAccessHelper.getPhotoAccessHelper(context);
      const predicates = new dataSharePredicates.DataSharePredicates();
      predicates.equalTo(photoAccessHelper.PhotoKeys.URI, uri);
      const fetchOptions: photoAccessHelper.FetchOptions = {
        fetchColumns: [photoAccessHelper.PhotoKeys.URI],
        predicates: predicates
      };
      const fetchResult = await helper.getAssets(fetchOptions);
      const asset = await fetchResult.getFirstObject();

      const movingPhoto = await this.requestMovingPhoto(context, asset);
      const dir: string = `${context.filesDir}/dynamic-bg`;
      this.ensureDir(dir);
      const videoPath: string = `${dir}/${slot}.mp4`;
      const coverPath: string = `${dir}/${slot}.jpg`;
      this.createEmptyFile(videoPath);
      this.createEmptyFile(coverPath);

      await movingPhoto.requestContent(
        photoAccessHelper.ResourceType.VIDEO_RESOURCE,
        fileUri.getUriFromPath(videoPath)
      );
      try {
        await movingPhoto.requestContent(
          photoAccessHelper.ResourceType.IMAGE_RESOURCE,
          fileUri.getUriFromPath(coverPath)
        );
      } catch (error) {
        // 封面拿不到不影响视频播放，网页侧会用首帧兜底
      }

      const videoSize: number = fs.statSync(videoPath).size;
      if (videoSize <= 0) {
        this.resolve(callbackId, false, '这张动态照片没有可用的视频，换一张试试');
        return;
      }
      // 旧原型的单图文件已经被 tall.mp4 取代，换竖屏时顺手删掉，别白占空间
      if (slot === 'tall') {
        this.removeIfExists(`${dir}/bg.mp4`);
        this.removeIfExists(`${dir}/cover.jpg`);
      }
      this.resolve(callbackId, true, this.dynamicMediaJson(context));
    } catch (error) {
      const err = error as BusinessError;
      // 相册选择器取消时部分机型会抛 13900042，按取消处理
      if (err.code === 13900042) {
        this.resolve(callbackId, true, '');
        return;
      }
      const message: string = err.message === undefined ? '读取动态照片失败，请重试' : err.message;
      this.resolve(callbackId, false, message);
    }
  }

  private requestMovingPhoto(
    context: common.UIAbilityContext,
    asset: photoAccessHelper.PhotoAsset
  ): Promise<photoAccessHelper.MovingPhoto> {
    const requestOptions: photoAccessHelper.RequestOptions = {
      deliveryMode: photoAccessHelper.DeliveryMode.FAST_MODE
    };
    return new Promise<photoAccessHelper.MovingPhoto>((resolve, reject) => {
      photoAccessHelper.MediaAssetManager.requestMovingPhoto(
        context,
        asset,
        requestOptions,
        {
          onDataPrepared: (data: photoAccessHelper.MovingPhoto) => {
            if (data === undefined || data === null) {
              reject(new Error('没有取到动态照片的视频'));
            } else {
              resolve(data);
            }
          }
        }
      ).catch((error: BusinessError) => {
        reject(error);
      });
    });
  }

  private applyClearMovingPhoto(context: common.UIAbilityContext, callbackId: string): void {
    const dir: string = `${context.filesDir}/dynamic-bg`;
    for (const name of ['bg.mp4', 'cover.jpg', 'tall.mp4', 'tall.jpg', 'wide.mp4', 'wide.jpg']) {
      try {
        fs.unlinkSync(`${dir}/${name}`);
      } catch (error) {
        // 文件本来就不存在，忽略
      }
    }
    this.resolve(callbackId, true, '');
  }

  private dynamicMediaJson(context: common.UIAbilityContext): string {
    const dir: string = `${context.filesDir}/dynamic-bg`;
    const tall: DynamicMediaItem | null = this.dynamicItemOf(dir, 'tall');
    const wide: DynamicMediaItem | null = this.dynamicItemOf(dir, 'wide');
    if (tall === null && wide === null) {
      return '';
    }
    const result: DynamicMediaSet = { tall: tall, wide: wide };
    return JSON.stringify(result);
  }

  private dynamicItemOf(dir: string, slot: string): DynamicMediaItem | null {
    // 兼容上一版原型：当时只存了一张 bg.mp4，按竖屏处理
    let videoName: string = `${slot}.mp4`;
    if (slot === 'tall' && !this.fileReady(`${dir}/${videoName}`) && this.fileReady(`${dir}/bg.mp4`)) {
      videoName = 'bg.mp4';
    }
    if (!this.fileReady(`${dir}/${videoName}`)) {
      return null;
    }
    let coverName: string = `${slot}.jpg`;
    if (!this.fileReady(`${dir}/${coverName}`)) {
      coverName = videoName === 'bg.mp4' ? 'cover.jpg' : '';
    }
    const stamp: number = Date.now();
    const result: DynamicMediaItem = {
      videoUrl: `/__dynamic/${videoName}?t=${stamp}`,
      coverUrl: coverName === '' ? '' : `/__dynamic/${coverName}?t=${stamp}`
    };
    return result;
  }

  private fileReady(path: string): boolean {
    try {
      return fs.accessSync(path) && fs.statSync(path).size > 0;
    } catch (error) {
      return false;
    }
  }

  /** 目录已存在时 mkdirSync 会报 file exists，这里做成幂等 */
  private ensureDir(dir: string): void {
    try {
      fs.mkdirSync(dir, true);
    } catch (error) {
      try {
        if (fs.accessSync(dir)) {
          return;
        }
      } catch (accessError) {
        // 目录确实不存在，落到下面统一报错
      }
      throw new Error('无法创建动态壁纸目录');
    }
  }

  private removeIfExists(path: string): void {
    try {
      fs.unlinkSync(path);
    } catch (error) {
      // 不存在就算了
    }
  }

  private createEmptyFile(path: string): void {
    const file = fs.openSync(path, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
    fs.closeSync(file);
  }

  private async applySavePhotos(
    context: common.UIAbilityContext,
    itemsJson: string,
    callbackId: string
  ): Promise<void> {
    const tempPaths: Array<string> = [];
    try {
      const items: Array<PhotoExportItem> = JSON.parse(itemsJson) as Array<PhotoExportItem>;
      if (items.length === 0) {
        this.resolve(callbackId, false, '还没有随感照片');
        return;
      }
      const helper = new util.Base64Helper();
      const srcUris: Array<string> = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const comma: number = item.dataUrl.indexOf(',');
        if (comma < 0) {
          continue;
        }
        const itemIsPng: boolean = item.dataUrl.indexOf('data:image/png') === 0 || (typeof item.name === 'string' && item.name.toLowerCase().endsWith('.png'));
        const path: string = `${context.cacheDir}/qd-photo-${Date.now()}-${i}${itemIsPng ? '.png' : '.jpg'}`;
        const bytes: Uint8Array = helper.decodeSync(item.dataUrl.substring(comma + 1));
        const file = fs.openSync(path, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
        fs.writeSync(file.fd, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
        fs.closeSync(file);
        tempPaths.push(path);
        srcUris.push(fileUri.getUriFromPath(path));
      }
      if (srcUris.length === 0) {
        this.resolve(callbackId, false, '照片读取失败，请重试');
        return;
      }

      const helperForAlbum = photoAccessHelper.getPhotoAccessHelper(context);
      let saved: number = 0;
      for (let start = 0; start < srcUris.length; start += SAVE_BATCH) {
        const uriBatch: Array<string> = srcUris.slice(start, start + SAVE_BATCH);
        const configs: Array<photoAccessHelper.PhotoCreationConfig> = uriBatch.map(
          (uri: string, index: number) => {
            const source = items[start + index];
            const isPng: boolean = source.dataUrl.indexOf('data:image/png') === 0 || (typeof source.name === 'string' && source.name.toLowerCase().endsWith('.png'));
            const dot: number = source.name.lastIndexOf('.');
            const title: string = dot > 0 ? source.name.substring(0, dot) : source.name;
            const config: photoAccessHelper.PhotoCreationConfig = {
              title: title,
              fileNameExtension: isPng ? 'png' : 'jpg',
              photoType: photoAccessHelper.PhotoType.IMAGE
            };
            return config;
          }
        );
        const destUris: Array<string> = await helperForAlbum.showAssetsCreationDialog(uriBatch, configs);
        // 空数组 = 用户点了取消，后面的批次也就不问了
        if (destUris.length === 0) {
          break;
        }
        for (let i = 0; i < uriBatch.length && i < destUris.length; i++) {
          try {
            const src = fs.openSync(uriBatch[i], fs.OpenMode.READ_ONLY);
            const dst = fs.openSync(destUris[i], fs.OpenMode.WRITE_ONLY);
            fs.copyFileSync(src.fd, dst.fd);
            fs.closeSync(src);
            fs.closeSync(dst);
            saved += 1;
          } catch (error) {
            // 单张失败不影响其它照片
          }
        }
        if (destUris.length < uriBatch.length) {
          break;
        }
      }
      const result: PhotoSaveResult = { saved: saved };
      this.resolve(callbackId, true, JSON.stringify(result));
    } catch (error) {
      const err = error as BusinessError;
      const message: string = err.message === undefined ? '保存照片失败，请重试' : err.message;
      this.resolve(callbackId, false, message);
    } finally {
      // 缓存里的临时文件用完就删，别越攒越多
      for (const path of tempPaths) {
        try {
          fs.unlinkSync(path);
        } catch (error) {
          // 删不掉就算了，缓存系统会自己清
        }
      }
    }
  }

  private async applySaveExportSession(
    context: common.UIAbilityContext,
    payloadJson: string,
    callbackId: string
  ): Promise<void> {
    const createdPaths: Array<string> = [];
    let appendList: Array<StagedExportFile> | null = null;
    let appendPrevLen: number = -1;
    let appendKey: string = '';
    try {
      const payload: ExportSessionPayload = JSON.parse(payloadJson) as ExportSessionPayload;
      const safeId: string = payload.sessionId.replace(/[^a-zA-Z0-9_-]/g, '').substring(0, 40);
      if (safeId.length === 0) {
        this.resolve(callbackId, false, '会话参数无效，请重试');
        return;
      }
      if (payload.action === 'abort') {
        const oldList = this.exportSessions.get(safeId);
        this.exportSessions.delete(safeId);
        if (oldList !== undefined) {
          for (let i = 0; i < oldList.length; i++) {
            this.removeIfExists(oldList[i].path);
          }
        }
        this.resolve(callbackId, true, JSON.stringify({ staged: 0 }));
        return;
      }
      if (payload.action === 'append') {
        this.sweepOrphanExportSessionFiles(context);
        const items: Array<PhotoExportItem> = payload.items !== undefined ? payload.items : [];
        const existing = this.exportSessions.get(safeId);
        const list: Array<StagedExportFile> = existing !== undefined ? existing : [];
        if (items.length === 0 || list.length + items.length > SAVE_BATCH) {
          this.resolve(callbackId, false, '单次暂存页数不合法或超出上限');
          return;
        }
        appendList = list;
        appendPrevLen = list.length;
        appendKey = safeId;
        const helper = new util.Base64Helper();
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const comma: number = item.dataUrl.indexOf(',');
          if (comma < 0) {
            continue;
          }
          const isPngItem: boolean = item.dataUrl.indexOf('data:image/png') === 0 || (typeof item.name === 'string' && item.name.toLowerCase().endsWith('.png'));
          const path: string = `${context.cacheDir}/qd-psession-${safeId}-${Date.now()}-${list.length}-${i}${isPngItem ? '.png' : '.jpg'}`;
          const bytes: Uint8Array = helper.decodeSync(item.dataUrl.substring(comma + 1));
          const file = fs.openSync(path, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
          fs.writeSync(file.fd, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
          fs.closeSync(file);
          const entry: StagedExportFile = { path: path, name: item.name };
          list.push(entry);
          createdPaths.push(path);
        }
        this.exportSessions.set(safeId, list);
        this.resolve(callbackId, true, JSON.stringify({ staged: list.length }));
        return;
      }
      if (payload.action === 'commit') {
        const staged = this.exportSessions.get(safeId);
        this.exportSessions.delete(safeId);
        if (staged === undefined || staged.length === 0) {
          this.resolve(callbackId, false, '还没有可保存的页面，请先重试');
          return;
        }
        await this.saveStagedFilesToAlbum(context, staged, callbackId);
        return;
      }
      this.resolve(callbackId, false, '未知的保存指令');
    } catch (error) {
      for (let i = 0; i < createdPaths.length; i++) {
        this.removeIfExists(createdPaths[i]);
      }
      // 同步回滚会话内存列表里本次已 push 的条目，避免文件已删但路径还留在会话里
      const rollbackList: Array<StagedExportFile> | null = appendList;
      if (rollbackList !== null && appendPrevLen >= 0) {
        rollbackList.splice(appendPrevLen);
        if (rollbackList.length === 0) {
          this.exportSessions.delete(appendKey);
        } else {
          this.exportSessions.set(appendKey, rollbackList);
        }
      }
      const err = error as BusinessError;
      const message: string = err.message === undefined ? '保存图片失败，请重试' : err.message;
      this.resolve(callbackId, false, message);
    }
  }

  /** 把已暂存的原生临时文件原字节批量写入相册：只弹一次系统确认框（单会话上限 100 页），结束后清理全部临时文件 */
  private async saveStagedFilesToAlbum(
    context: common.UIAbilityContext,
    staged: Array<StagedExportFile>,
    callbackId: string
  ): Promise<void> {
    const tempPaths: Array<string> = [];
    for (let i = 0; i < staged.length; i++) {
      tempPaths.push(staged[i].path);
    }
    let resolved = false;
    try {
      const srcUris: Array<string> = [];
      for (let i = 0; i < tempPaths.length; i++) {
        srcUris.push(fileUri.getUriFromPath(tempPaths[i]));
      }
      const helperForAlbum = photoAccessHelper.getPhotoAccessHelper(context);
      let saved: number = 0;
      for (let start = 0; start < srcUris.length; start += SAVE_BATCH) {
        const uriBatch: Array<string> = srcUris.slice(start, start + SAVE_BATCH);
        const configs: Array<photoAccessHelper.PhotoCreationConfig> = uriBatch.map(
          (uri: string, index: number) => {
            const source: StagedExportFile = staged[start + index];
            const sourceName: string = source.name;
            const isPng: boolean = sourceName.toLowerCase().endsWith('.png');
            const dot: number = sourceName.lastIndexOf('.');
            const title: string = dot > 0 ? sourceName.substring(0, dot) : sourceName;
            const config: photoAccessHelper.PhotoCreationConfig = {
              title: title,
              fileNameExtension: isPng ? 'png' : 'jpg',
              photoType: photoAccessHelper.PhotoType.IMAGE
            };
            return config;
          }
        );
        const destUris: Array<string> = await helperForAlbum.showAssetsCreationDialog(uriBatch, configs);
        if (destUris.length === 0) {
          break; // 用户取消
        }
        for (let i = 0; i < uriBatch.length && i < destUris.length; i++) {
          try {
            const src = fs.openSync(uriBatch[i], fs.OpenMode.READ_ONLY);
            const dst = fs.openSync(destUris[i], fs.OpenMode.WRITE_ONLY);
            fs.copyFileSync(src.fd, dst.fd);
            fs.closeSync(src);
            fs.closeSync(dst);
            saved += 1;
          } catch (error) {
            // 单张失败不影响其它张
          }
        }
        if (destUris.length < uriBatch.length) {
          break;
        }
      }
      const result: PhotoSaveResult = { saved: saved };
      resolved = true;
      this.resolve(callbackId, true, JSON.stringify(result));
    } catch (error) {
      resolved = true;
      const err = error as BusinessError;
      const message: string = err.message === undefined ? '保存图片失败，请重试' : err.message;
      this.resolve(callbackId, false, message);
    } finally {
      for (let i = 0; i < tempPaths.length; i++) {
        this.removeIfExists(tempPaths[i]);
      }
      if (!resolved) {
        this.resolve(callbackId, false, '保存中断，请重试');
      }
    }
  }

  /** 清扫超过 24 小时未被清理的会话暂存临时文件（防中途切后台或进程被杀残留占空间） */
  private sweepOrphanExportSessionFiles(context: common.UIAbilityContext): void {
    try {
      const names = fs.listFileSync(context.cacheDir);
      const now = Date.now();
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        if (!name.startsWith('qd-psession-') || (!name.endsWith('.png') && !name.endsWith('.jpg'))) {
          continue;
        }
        const full = `${context.cacheDir}/${name}`;
        try {
          const stat = fs.statSync(full);
          if (now - stat.mtime * 1000 > 24 * 3600 * 1000) {
            this.removeIfExists(full);
          }
        } catch (error) {
          // 忽略单个文件 stat 失败
        }
      }
    } catch (error) {
      // 忽略目录列举失败
    }
  }

  private sweepOrphanShareFiles(context: common.UIAbilityContext): void {
    try {
      const dir = context.cacheDir;
      const names = fs.listFileSync(dir);
      const now = Date.now();
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        if (!name.startsWith('qd-share-') || (!name.endsWith('.jpg') && !name.endsWith('.png'))) {
          continue;
        }
        const full = `${dir}/${name}`;
        try {
          const stat = fs.statSync(full);
          if (now - stat.mtime * 1000 > 24 * 3600 * 1000) {
            this.removeIfExists(full);
          }
        } catch (error) {
          // 单个文件读取失败跳过
        }
      }
    } catch (error) {
      // 清扫孤儿缓存失败不影响分享
    }
  }

  private async applyShareImage(
    context: common.UIAbilityContext,
    payloadJson: string,
    callbackId: string
  ): Promise<void> {
    let path: string = '';
    let isPng: boolean = false;
    try {
      this.sweepOrphanShareFiles(context);
      const item = JSON.parse(payloadJson) as PhotoExportItem;
      if (item === null || typeof item.dataUrl !== 'string' || item.dataUrl.length === 0) {
        this.resolve(callbackId, false, '图片数据为空，请重试');
        return;
      }
      const comma: number = item.dataUrl.indexOf(',');
      if (comma < 0) {
        this.resolve(callbackId, false, '图片格式不正确');
        return;
      }
      isPng = item.dataUrl.indexOf('data:image/png') === 0 || (typeof item.name === 'string' && item.name.toLowerCase().endsWith('.png'));
      path = `${context.cacheDir}/qd-share-${Date.now()}-${Math.floor(Math.random() * 1000000)}${isPng ? '.png' : '.jpg'}`;
      const helper = new util.Base64Helper();
      const bytes: Uint8Array = helper.decodeSync(item.dataUrl.substring(comma + 1));
      const file = fs.openSync(path, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
      fs.writeSync(file.fd, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      fs.closeSync(file);

      const uri: string = fileUri.getUriFromPath(path);
      const title: string = typeof item.name === 'string' && item.name.length > 0
        ? item.name
        : (isPng ? 'jinian-moment.png' : 'jinian-moment.jpg');
      const record: systemShare.SharedRecord = {
        utd: 'general.image',
        uri: uri,
        title: title
      };
      const data: systemShare.SharedData = new systemShare.SharedData(record);
      const controller: systemShare.ShareController = new systemShare.ShareController(data);
      const tempPath: string = path;
      controller.on('dismiss', () => {
        // 面板关闭后给接收方留读取缓冲再删临时文件；24h 孤儿清扫兜底
        setTimeout(() => {
          this.removeIfExists(tempPath);
        }, 60 * 1000);
      });
      const options: systemShare.ShareControllerOptions = {
        previewMode: systemShare.SharePreviewMode.DETAIL
      };
      await controller.show(context, options);
      this.resolve(callbackId, true, JSON.stringify({ shared: true }));
    } catch (error) {
      const err = error as BusinessError;
      try {
        if (path.length > 0) {
          const fallbackUri: string = fileUri.getUriFromPath(path);
          const fallbackWant: Want = {
            action: 'ohos.want.action.sendData',
            type: isPng ? 'image/png' : 'image/jpeg',
            uri: fallbackUri,
            parameters: {
              'ability.params.stream': [fallbackUri]
            }
          };
          const cleanPath: string = path;
          setTimeout(() => {
            this.removeIfExists(cleanPath);
          }, 5 * 60 * 1000);
          await context.startAbility(fallbackWant);
          this.resolve(callbackId, true, JSON.stringify({ shared: true }));
          return;
        }
      } catch (fallbackError) {
        // 落入统一报错并清理
      }
      this.removeIfExists(path);
      const message: string = err.message === undefined ? '打开分享面板失败，请重试' : err.message;
      this.resolve(callbackId, false, message);
    }
  }
  private async applyReminders(planJson: string, callbackId: string): Promise<void> {
    try {
      const allowed: boolean = await ReminderBridge.allowed();
      const result: ReminderSyncResult = await ReminderBridge.sync(planJson, allowed);
      this.resolve(callbackId, true, JSON.stringify(result));
    } catch (error) {
      const err = error as BusinessError;
      this.resolve(callbackId, false, err.message === undefined ? '提醒同步失败' : err.message);
    }
  }

  private async applyPermissionRequest(
    context: common.UIAbilityContext,
    callbackId: string
  ): Promise<void> {
    const allowed: boolean = await ReminderBridge.requestAllow(context);
    const payload: PermissionResult = { allowed: allowed };
    this.resolve(callbackId, true, JSON.stringify(payload));
  }

  private async applyOpenNotificationSettings(
    context: common.UIAbilityContext,
    callbackId: string
  ): Promise<void> {
    const allowed: boolean = await ReminderBridge.openSettings(context);
    const payload: PermissionResult = { allowed: allowed };
    this.resolve(callbackId, true, JSON.stringify(payload));
  }

  private async applyTestReminder(callbackId: string): Promise<void> {
    const ok: boolean = await ReminderBridge.publishTest();
    this.resolve(callbackId, ok, ok ? '' : '测试提醒发送失败，检查通知权限');
  }

  private async applyFocusTimerEnd(json: string, callbackId: string): Promise<void> {
    try {
      const ok: boolean = await ReminderBridge.setFocusEnd(json);
      this.resolve(callbackId, ok, ok ? '' : '专注提醒未开启或登记失败');
    } catch (error) {
      this.resolve(callbackId, false, '专注提醒登记异常');
    }
  }

  private async applyClearFocusTimerEnd(callbackId: string): Promise<void> {
    try {
      await ReminderBridge.clearFocusEnd();
      this.resolve(callbackId, true, '');
    } catch (error) {
      this.resolve(callbackId, false, '清除专注提醒失败');
    }
  }

  private async writeToDocument(
    context: common.UIAbilityContext,
    name: string,
    content: string,
    callbackId: string
  ): Promise<void> {
    try {
      const options = new picker.DocumentSaveOptions();
      options.newFileNames = [name];
      // 默认落到「下载」：不然每次都要从「我的手机」根目录手动翻进去
      options.defaultFilePathUri = 'file://docs/storage/Users/currentUser/Download/';
      const documentPicker = new picker.DocumentViewPicker(context);
      let uris: Array<string> = [];
      try {
        uris = await documentPicker.save(options);
      } catch (error) {
        // 有些机型不认这个默认路径，去掉再弹一次
        const retry = new picker.DocumentSaveOptions();
        retry.newFileNames = [name];
        uris = await new picker.DocumentViewPicker(context).save(retry);
      }
      if (uris.length === 0) {
        this.resolve(callbackId, false, '已取消保存');
        return;
      }
      const file = fs.openSync(uris[0], fs.OpenMode.READ_WRITE | fs.OpenMode.TRUNC);
      fs.writeSync(file.fd, content);
      fs.closeSync(file);
      this.resolve(callbackId, true, '');
    } catch (error) {
      const err = error as BusinessError;
      const message: string = err.message === undefined ? '保存失败，请重试' : err.message;
      this.resolve(callbackId, false, message);
    }
  }

  private applySystemBar(context: common.UIAbilityContext, mode: string): void {
    const dark: boolean = mode === 'dark';
    window.getLastWindow(context)
      .then((win: window.Window) => {
        win.setWindowBackgroundColor(dark ? BOARD : PAPER);
        return win.setWindowSystemBarProperties({
          statusBarColor: dark ? BOARD : PAPER,
          statusBarContentColor: dark ? INK_DARK : INK_LIGHT,
          navigationBarColor: dark ? BOARD : PAPER,
          navigationBarContentColor: dark ? INK_DARK : INK_LIGHT
        });
      })
      .catch(() => {
        // 状态栏同步失败不影响应用内显示
      });
  }

  /** 异步结果回灌给网页里的 Promise 包装 */
  private resolve(callbackId: string, ok: boolean, message: string): void {
    const controller = this.controller;
    if (controller === null) {
      return;
    }
    const id: string = JSON.stringify(callbackId);
    const msg: string = JSON.stringify(message);
    controller
      .runJavaScript(`window.__qdResolve && window.__qdResolve(${id}, ${ok}, ${msg})`)
      .catch(() => {});
  }
}