import { common } from '@kit.AbilityKit';
import { fileIo as fs, picker } from '@kit.CoreFileKit';
import { photoAccessHelper } from '@kit.MediaLibraryKit';
import { webview } from '@kit.ArkWeb';
import { QuickDoBridge } from '../bridge/QuickDoBridge';
import { webController } from '../bridge/WebRef';

/**
 * 网页资源装在 rawfile 里，但不用 resource:// 直接打开：
 * 用一个固定的 https origin 承载前端，IndexedDB / localStorage 的持久化行为最接近浏览器。
 * 页面里所有请求都由 onInterceptRequest 从 rawfile 读出来返回。
 */
const ORIGIN: string = 'https://app.local/';
const PAPER: string = '#FBF6EA';
/** 相册多选上限：随感 9 张，记录 4 张，取大的，网页自己再按上限截断 */
const MAX_PICK_IMAGES: number = 9;

/**
 * WebView 远程调试开关（chrome://inspect / hdc fport）。
 * 上架包必须为 false：调试端口会把网页上下文暴露给外部进程。
 * 需要联调时临时改回 true 重新打包，验完再改回来。
 */
const DEBUG_WEB: boolean = false;

/** 返回 / 侧滑时问网页：'handled' 表示页面已处理，'exit' 才退出应用 */
const BACK_SCRIPT: string = 'window.__qdBack ? window.__qdBack() : "exit"';

@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  // 字段里先建实例，javaScriptProxy 需要一个非空对象；上下文在 aboutToAppear 里补
  private bridge: QuickDoBridge = new QuickDoBridge();

  aboutToAppear(): void {
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    this.bridge.bind(context, this.controller);
    webController.set(this.controller);
    if (DEBUG_WEB) {
      webview.WebviewController.setWebDebuggingAccess(true);
    }
  }

  aboutToDisappear(): void {
    webController.clear();
  }

  /**
   * 系统返回 / 侧滑：不再自己退 WebView 历史，把决定权交给网页——
   * 有弹层先关弹层，不在「今天」一步回「今天」，在「今天」连按两次才退出。
   * 网页返回 'exit' 才真正退；页面级 onBackPress 优先于 EntryAbility.onBackPressed。
   */
  onBackPress(): boolean {
    const controller = this.controller;
    try {
      controller.runJavaScriptExt(BACK_SCRIPT)
        .then((value: webview.JsMessageExt) => {
          if (value.getString().indexOf('exit') >= 0) {
            this.exitSelf();
          }
        })
        .catch(() => {
          // 网页还没加载好：别把返回键吞掉，直接退
          this.exitSelf();
        });
    } catch (error) {
      return false;
    }
    return true;
  }

  /** 退出应用 */
  private exitSelf(): void {
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
      context.terminateSelf();
    } catch (error) {
      /* 退不掉就算了，系统会兜底 */
    }
  }

  private mimeOf(fileName: string): string {
    const dot: number = fileName.lastIndexOf('.');
    const ext: string = dot >= 0 ? fileName.substring(dot + 1).toLowerCase() : '';
    switch (ext) {
      case 'html':
        return 'text/html';
      case 'js':
        return 'text/javascript';
      case 'css':
        return 'text/css';
      case 'json':
        return 'application/json';
      case 'webmanifest':
        return 'application/manifest+json';
      case 'png':
        return 'image/png';
      case 'jpg':
      case 'jpeg':
        return 'image/jpeg';
      case 'svg':
        return 'image/svg+xml';
      case 'ico':
        return 'image/x-icon';
      case 'woff2':
        return 'font/woff2';
      case 'woff':
        return 'font/woff';
      default:
        return 'application/octet-stream';
    }
  }

  /** 把 https://app.local/xxx 映射到 rawfile/xxx */
  private serve(rawPath: string): WebResourceResponse | null {
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    let path: string = rawPath;

    const queryIndex: number = path.indexOf('?');
    if (queryIndex >= 0) {
      path = path.substring(0, queryIndex);
    }
    const hashIndex: number = path.indexOf('#');
    if (hashIndex >= 0) {
      path = path.substring(0, hashIndex);
    }
    if (path === '' || path === '/') {
      path = '/index.html';
    }
    if (path.startsWith('/')) {
      path = path.substring(1);
    }
    if (path.startsWith('__dynamic/')) {
      return this.serveDynamic(context, path.substring('__dynamic/'.length));
    }
    if (path.indexOf('..') >= 0) {
      return null;
    }

    try {
      const bytes: Uint8Array = context.resourceManager.getRawFileContentSync(path);
      const buffer: ArrayBuffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer;

      const response = new WebResourceResponse();
      response.setResponseCode(200);
      response.setReasonMessage('OK');
      response.setResponseMimeType(this.mimeOf(path));
      response.setResponseEncoding('utf-8');
      response.setResponseData(buffer);
      return response;
    } catch (error) {
      return null;
    }
  }

  /** 动态壁纸：把沙箱里的视频 / 封面按 https://app.local/__dynamic/ 提供给网页 */
  private serveDynamic(context: common.UIAbilityContext, name: string): WebResourceResponse | null {
    const allowed: Array<string> = [
      'bg.mp4', 'cover.jpg',
      'tall.mp4', 'tall.jpg',
      'wide.mp4', 'wide.jpg'
    ];
    if (!allowed.includes(name)) {
      return null;
    }
    const filePath: string = `${context.filesDir}/dynamic-bg/${name}`;
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size <= 0) {
        return null;
      }
      const buffer: ArrayBuffer = new ArrayBuffer(stat.size);
      const file = fs.openSync(filePath, fs.OpenMode.READ_ONLY);
      fs.readSync(file.fd, buffer);
      fs.closeSync(file);

      const response = new WebResourceResponse();
      response.setResponseCode(200);
      response.setReasonMessage('OK');
      response.setResponseMimeType(name.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg');
      response.setResponseData(buffer);
      return response;
    } catch (error) {
      return null;
    }
  }

  /**
   * 网页里的 <input type="file"> 在 ArkWeb 必须由原生接管，按 accept 分两类：
   * - 图片：走相册选择器（随感 9 张、记录 4 张，多选的取上限，由网页自己再截断）；
   * - JSON 备份：走系统文件选择器，支持一次多选（分批备份恢复）。
   *
   * 坑：getAcceptType() 返回的是把 accept 展开后的**扩展名**（accept="image/*" 会变成
   * .jpg / .png / .webp 一串），拿它去 indexOf('image') 永远查不到，图片请求就会被误判成
   * 备份请求，弹出只认 .json 的文件选择器。
   * 本应用只有「选图片」和「选 JSON 备份」两种 input，所以只认 json 这一个反向标记最稳：
   * 带 json 的走系统文件选择器，其余一律走相册。
   */
  private isImageRequest(accepts: Array<string>): boolean {
    if (accepts.length === 0) {
      return true;
    }
    const wantsJson: boolean = accepts.some((item: string) => item.toLowerCase().indexOf('json') >= 0);
    return !wantsJson;
  }

  /**
   * 把 picker 给的 URI 拷进沙箱缓存，返回交回网页的路径。
   * picker 的 fd 是 media / docs provider 的代理句柄，拷完对一下大小更稳；
   * 大小不对或抛错就把原 URI 交回去（ArkWeb 认 file://media/、file://docs/ 前缀）。
   */
  private copyPicked(uri: string, dest: string): string {
    try {
      const src = fs.openSync(uri, fs.OpenMode.READ_ONLY);
      const size: number = fs.statSync(src.fd).size;
      const dst = fs.openSync(dest, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE);
      fs.copyFileSync(src.fd, dst.fd);
      fs.closeSync(src);
      fs.closeSync(dst);
      const copied: number = fs.statSync(dest).size;
      if (copied > 0 && (size <= 0 || copied === size)) {
        return dest;
      }
    } catch (error) {
      // 拷贝失败就用原 URI，不阻断选择
    }
    return uri;
  }

  private pickImagesForInput(result: FileSelectorResult, maxCount: number): void {
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;

    const options = new photoAccessHelper.PhotoSelectOptions();
    options.MIMEType = photoAccessHelper.PhotoViewMIMETypes.IMAGE_TYPE;
    options.maxSelectNumber = maxCount;

    const photoPicker = new photoAccessHelper.PhotoViewPicker();
    photoPicker
      .select(options)
      .then((selected: photoAccessHelper.PhotoSelectResult) => {
        const paths: Array<string> = [];
        selected.photoUris.forEach((uri: string, index: number) => {
          const dest: string = `${context.cacheDir}/qd-pick-${Date.now()}-${index}.jpg`;
          paths.push(this.copyPicked(uri, dest));
        });
        result.handleFileList(paths);
      })
      .catch(() => {
        result.handleFileList([]);
      });
  }

  /** 从 picker 返回的 URI 里还原原始文件名，网页里才能显示「哪个年份的备份」 */
  private fileNameOf(uri: string): string {
    const cut: number = uri.lastIndexOf('/');
    const raw: string = cut >= 0 ? uri.substring(cut + 1) : uri;
    let name: string = raw;
    try {
      name = decodeURIComponent(raw);
    } catch (error) {
      name = raw;
    }
    if (name.length === 0) {
      return 'backup.json';
    }
    return name.endsWith('.json') ? name : `${name}.json`;
  }

  /** JSON 备份：系统文件选择器，可一次多选；拷到缓存目录后交给网页 */
  private pickDocumentsForInput(result: FileSelectorResult, multiple: boolean): void {
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;

    const options = new picker.DocumentSelectOptions();
    options.maxSelectNumber = multiple ? 30 : 1;
    options.fileSuffixFilters = ['JSON 备份|.json'];
    options.selectMode = picker.DocumentSelectMode.FILE;

    const documentPicker = new picker.DocumentViewPicker(context);
    documentPicker
      .select(options)
      .then((uris: Array<string>) => {
        const paths: Array<string> = [];
        uris.forEach((uri: string, index: number) => {
          // 每个文件一个子目录，保留原文件名（多选同名文件也不会互相覆盖）
          const dir: string = `${context.cacheDir}/qd-pick-${Date.now()}-${index}`;
          const dest: string = `${dir}/${this.fileNameOf(uri)}`;
          try {
            fs.mkdirSync(dir);
            paths.push(this.copyPicked(uri, dest));
          } catch (error) {
            // 建目录失败就直接交原 URI
            paths.push(uri);
          }
        });
        result.handleFileList(paths);
      })
      .catch(() => {
        result.handleFileList([]);
      });
  }

  build() {
    Column() {
      Web({ src: ORIGIN + 'index.html', controller: this.controller })
        .domStorageAccess(true)
        .databaseAccess(true)
        .fileAccess(true)
        .javaScriptAccess(true)
        .zoomAccess(false)
        .horizontalScrollBarAccess(false)
        .verticalScrollBarAccess(false)
        // 跟随系统深浅色：开启后 WebView 里 prefers-color-scheme 才会反映系统设置；
        // forceDarkAccess 关掉，避免 ArkWeb 自己反色破坏手绘配色（深色由页面自己的令牌处理）
        .darkMode(WebDarkMode.Auto)
        .forceDarkAccess(false)
        // 概览里的五周方格音效靠 Web Audio 现场合成；false 让首次按住滑动也能解锁音频，
        // 页面内没有任何自动播放的有声媒体（动态壁纸视频都静音）
        .mediaPlayGestureAccess(false)
        .backgroundColor(PAPER)
        .javaScriptProxy({
          object: this.bridge,
          name: 'QuickDoNative',
          methodList: ['saveTextFile', 'setThemeMode', 'setReminders', 'requestNotificationPermission', 'testReminder', 'takeLaunchIntent', 'savePhotos', 'openNotificationSetting', 'exitApp', 'pickMovingPhoto', 'getMovingPhoto', 'clearMovingPhoto', 'setWidgetSnapshot', 'setAnniversaryWidget', 'getWidgetForms', 'bindWidgetForm', 'openAnniversaryWidgetManager', 'setKeepScreenOn', 'setFocusTimerEnd', 'clearFocusTimerEnd', 'shareImage', 'saveExportSession'],
          controller: this.controller
        })
        .onInterceptRequest((event) => {
          const url: string = event.request.getRequestUrl();
          if (!url.startsWith(ORIGIN)) {
            return null;
          }
          return this.serve(url.substring(ORIGIN.length - 1));
        })
        .onShowFileSelector((event) => {
          // 按网页 input 的 accept 决定打开相册还是系统文件选择器；
          // 多选标记来自 <input multiple>，分批备份恢复会一次选多个 JSON。
          let accepts: Array<string> = [];
          let multiple: boolean = false;
          try {
            accepts = event.fileSelector.getAcceptType();
            multiple = event.fileSelector.getMode() === FileSelectorMode.FileOpenMultipleMode;
          } catch (error) {
            // 拿不到就按图片、单张处理
          }
          if (this.isImageRequest(accepts)) {
            this.pickImagesForInput(event.result, multiple ? MAX_PICK_IMAGES : 1);
          } else {
            this.pickDocumentsForInput(event.result, multiple);
          }
          return true;
        })
        .width('100%')
        .height('100%')
    }
    .width('100%')
    .height('100%')
    .backgroundColor(PAPER)
  }
}