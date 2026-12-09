import { common } from '@kit.AbilityKit';
import { fileIo as fs, fileUri, picker } from '@kit.CoreFileKit';
import { photoAccessHelper } from '@kit.MediaLibraryKit';
import { util } from '@kit.ArkTS';
import { window } from '@kit.ArkUI';
import { webview } from '@kit.ArkWeb';
import { BusinessError } from '@kit.BasicServicesKit';
import { PermissionResult, ReminderBridge, ReminderSyncResult } from './ReminderBridge';
import { LaunchIntent } from './LaunchIntent';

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

interface PhotoSaveResult {
  saved: number;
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
        const path: string = `${context.cacheDir}/qd-photo-${Date.now()}-${i}.jpg`;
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
            const dot: number = source.name.lastIndexOf('.');
            const title: string = dot > 0 ? source.name.substring(0, dot) : source.name;
            const config: photoAccessHelper.PhotoCreationConfig = {
              title: title,
              fileNameExtension: 'jpg',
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