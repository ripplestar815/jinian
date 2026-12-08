# 记念 · 安卓版（APK）

同一份 React 前端，用 **Capacitor 9** 装进 Android WebView，打成可以直接发给同学安装的 APK。这个目录只做分发，不上架；上架版在 `../harmony-app/`。

> 两个目录的 `src/`、`public/`、`tests/`、`scripts/` 是**复制关系**：功能在一侧改完，另一侧要把同样的改动覆盖过去。两边唯一的代码差异是 `src/main.tsx`、`src/lib/platform/env.ts`、`src/lib/platform/native.ts` 里的平台适配。

## 目录

```
android-app/
├── src/                    前端源码（React）
├── public/                 PWA 图标、manifest、sw.js（套壳里不注册 SW）
├── tests/                  纯函数测试（11 组）
├── assets/app-icon.png     图标源图
├── scripts/                shot.mjs / contrast.mjs / make-icons.py / make-android-icons.py
├── android/                Capacitor 生成的 Android 工程（Gradle）
│   └── app/src/main/assets/public/   cap sync 时拷入的前端产物
├── release/                打好的 APK + 安装说明
├── capacitor.config.ts     appId / appName / webDir
├── index.html  vite.config.ts  tsconfig.json  package.json
└── README.md               本文件
```

## 当前 APK

- `release/jinian-android-v1.3.4.apk`（约 5.0 MB，**发布证书签名**，可覆盖安装后续版本）
- `applicationId com.jinian.app`，`versionCode 1304` / `versionName 1.3.4`，minSdk 26（Android 8.0+）/ targetSdk 37
- 给同学的安装步骤写在 `release/安装说明.md`

## 签名

- 密钥库：`android/app/jinian-release.jks`，别名 `jinian`
- 密码：`android/gradle.properties` 里的 `JINIAN_STORE_PASSWORD` / `JINIAN_KEY_PASSWORD`（该文件已被 .gitignore 忽略，不进仓库也不进分享包）
- 备份：`D:\QuickDO\signing\android-backup\` 下的 `signing-backup-jinian-release.jks`、`signing-backup-gradle.properties`（全部签名材料统一放在 `D:\QuickDO\signing\`）
- **这两个文件丢了就再也不能覆盖安装新版本**，换机器时一起带走。

指纹（SHA-256）：`42:27:E1:2C:78:7D:07:73:8B:CD:75:7F:31:A9:CF:7C:18:EB:FA:AF:CE:4F:05:42:9C:EF:D2:C0:AE:C5:D2:14`

## 安卓侧自己实现的原生能力

`MainActivity` 把 `QuickDoNative`（`addJavascriptInterface`）注入 WebView，对应 `src/lib/platform/native.ts`：

| 方法 | 作用 | 实现 |
| --- | --- | --- |
| `setReminders` | 日程提醒排期 | `ReminderScheduler`：AlarmManager `setExactAndAllowWhileIdle`，没给「闹钟与提醒」权限就退化成非精确 |
| `requestNotificationPermission` | 申请通知权限 | Android 13+ 运行时权限 |
| `testReminder` | 1 分钟后的测试提醒 | 同 `setReminders` 的简化版 |
| `takeLaunchIntent` | 点通知进来要看哪条日程 | 通知 Intent 带 `scheduleId`，冷启动存着、热启动推 `window.__qdLaunch` |
| `savePhotos` | 照片存相册 | MediaStore 写 `图片/记念`（10+ 无需权限） |
| `saveTextFile` | 导出备份 | Capacitor Filesystem + 系统分享面板（安卓的 `<a download>` 不生效） |

重启 / 应用更新后闹钟会丢，`BootReceiver` 会用上次的计划补排一遍。

## 常用命令

```bash
npm install
npm run dev            # 浏览器里开发，和网页版一致
npm test               # 11 组纯函数测试
npm run android:sync   # 构建 dist 并同步进 android/
npm run android:apk    # sync + assembleDebug（调试用）
cd android && gradlew.bat assembleRelease   # 出签名版 APK（build/outputs/apk/release/）
python scripts/make-android-icons.py        # 换 assets/app-icon.png 后重生成启动图标
```

## 和鸿蒙版的差异

- 通知：安卓是原生通知 + 精确闹钟；鸿蒙当前是「系统定时通知」（代理提醒能力还没批下来）。
- 相册保存：安卓走 MediaStore；鸿蒙走 `showAssetsCreationDialog`。
- 返回键：安卓接管了实体返回键（关面板 → 退页面 → 退出）；鸿蒙在 ArkWeb 里处理。
- 数据：两边格式完全一致，JSON 备份可以互相导入（照片在随感记录里一起走）。