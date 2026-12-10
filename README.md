# 记念 · Jinian

[![CI](https://github.com/ripplestar815/jinian/actions/workflows/ci.yml/badge.svg)](https://github.com/ripplestar815/jinian/actions/workflows/ci.yml)

一个纯本地离线的「日程 / 备忘 / 随感 / 记录」手机应用。

同一份 React 前端，两个原生壳：**HarmonyOS（ArkWeb）** 与 **Android（Capacitor）**。不联网、不需要账号、没有后端，所有数据只存在你自己的手机上（IndexedDB）。

> 名字取「记录 + 念想」：不用排时间表，标个紧急程度就行；想留的照片和想记的数值，也能随手记下来。

## 功能

- **日程**：一句话生成（`下周六英语六级`、`接下来三周复习英语`、`持续 10 天`），1–10 十档紧急程度并自动分成紧急 / 紧迫 / 重要 / 普通 / 轻缓五段；「今天 / 全部」视图、整体完成与每天打卡两种方式、到点提醒（当天或提前一天，时间自选）。
- **备忘**：便签式速记，写标题或直接写正文都行，可勾选完成。
- **随感**：照片墙，一篇最多 9 张，点开可逐张看大图、单张存相册。
- **记录**：自定义分区（如体重、头发长度），每笔包含日期、数值、文字和照片，按时间线浏览。
- **通用**：手势返回（侧滑 / 返回键按层级回退）、回收站 30 天、整库备份按年分片导出、多文件合并导入（重复导入幂等）、浅色 / 深色主题、自定义背景（可拖动裁剪与缩放）。

| | | |
|---|---|---|
| ![今天](docs/screenshots/01-今日.png) | ![全部](docs/screenshots/02-全部.png) | ![备忘](docs/screenshots/03-备忘.png) |
| ![随感](docs/screenshots/04-随感.png) | ![记录](docs/screenshots/05-记录.png) | ![背景裁剪](docs/screenshots/背景裁剪.png) |

## 下载

- **安卓**：从 GitHub Releases 下载最新已发布的 APK。APK 使用发布证书签名，可覆盖安装。升级前建议先导出备份。[下载 APK](https://github.com/ripplestar815/jinian/releases/latest)
- **鸿蒙**：需要 DevEco Studio + 自己的签名证书自行构建（见下文「鸿蒙」一节）；发布版 HAP 依赖签名，不随仓库分发。
- **iOS**：暂未适配。

## 架构

```
            ┌──────── React 18 + Vite + TypeScript ────────┐
            │ src/  界面 / 数据层 / 解析器 / IndexedDB       │
            └──────┬────────────────────────────┬─────────┘
                   │                            │
   HarmonyOS 壳（ArkWeb）                 Android 壳（Capacitor）
   ArkTS + javaScriptProxy                Java + addJavascriptInterface
   系统提醒 reminderAgentManager          AlarmManager + 通知
```

- 业务逻辑与解析器是纯函数，集中在 `src/lib`，用 `node --experimental-strip-types` 直接跑单元测试，不依赖浏览器。
- 数据层是 IndexedDB（库名 `quick-do`，v4）；照片压到长边 1600px 后以 base64 存进记录，随备份一起导出。
- 备份格式 v3（兼容 v1 / v2），日期分片、按 `updatedAt` 合并，恢复时只写发生变化的行。

## 目录结构

```
harmony-app/   鸿蒙版前端 + harmony/（ArkTS 壳工程）
android-app/   安卓版前端 + android/（Capacitor + Gradle 工程）
docs/          隐私政策和应用截图
```

两份前端按「每个发行工程自带一份」组织，各自维护：`harmony-app` 由鸿蒙端负责，`android-app` 由安卓端负责。平台差异集中在 `src/lib/platform/`、`main.tsx` 和个别组件里；共享逻辑的移植由安卓端自己完成（见「协作与分工」）。

## 本地运行

### 网页端（最快）

```bash
cd harmony-app
npm install
npm run dev
```

### 安卓

```bash
cd android-app
npm install
npm run android:sync          # 构建前端 + 同步进 android 工程
npm run android:release       # 生成 release APK（需 Android SDK / JDK）
```

签名：把 `android-app/android/gradle.properties.example` 复制成 `gradle.properties`，填自己的 keystore；`local.properties.example` 同理。**keystore 和密码不要提交。**

### 鸿蒙

1. 用 DevEco Studio 打开 `harmony-app/harmony`（工程路径不要带空格或中文，否则报 `Invalid path`；放不下就先挪到 `D:\dev\...` 再做目录联接）。
2. `npm run harmony:sync` 把前端产物写进 `entry/src/main/resources/rawfile`。
3. DevEco 里 `assembleHap`；真机调试要先配自动签名（签名材料在 DevEco 自己生成，不入库）。

## 测试

```bash
cd harmony-app
npm test        # 16 组纯逻辑用例：解析、优先级、完成态、合并、备份、分片、提醒、随感、记录、返回键、背景裁剪、越界缓冲、日程详情、备忘详情
npm run build   # tsc --noEmit + vite build
```

CI 在 `.github/workflows/ci.yml`，推上去会自动跑两个工程的类型检查和测试。

## 数据与隐私

- App 内没有任何网络请求；不上报、不采集、无账号体系。
- 数据存在本机 IndexedDB，随系统备份或卸载一起消失；**请自己定期导出备份**。
- 备份是你手动保存的 JSON 文件，导入支持一次选多个分片合并，同一份重复导入不会产生重复数据。
- 完整政策见 [`docs/隐私政策.md`](docs/隐私政策.md)。

## 版本

源码当前为鸿蒙 `1.5.1` / `versionCode 1501`（`AppScope/app.json5`，开发中；1.4.1 / 1401 已提审）、安卓 `1.4.1` / `versionCode 1401`（`android/app/build.gradle`）。安卓安装包单独发布。[GitHub Releases](https://github.com/ripplestar815/jinian/releases)

## 已知限制

- 网页版没有系统提醒和原生文件保存（到点提醒只在 App 里有）。
- 鸿蒙的「后台代理提醒」是受限能力，已于 2026-12-10 审批通过，1.5.1 起声明 `ohos.permission.PUBLISH_AGENT_REMINDER`；能力未生效时自动降级为 App 运行时的本地通知。
- iOS 暂未适配。前端可直接套 Capacitor iOS 壳，提醒改用 `UNUserNotificationCenter` 即可（本地通知上限 64 条，够用），但编译需要 macOS。

## 协作与分工

- **安卓端**（`android-app/`，Capacitor + Java 原生桥）：@fangx0226-hub
- **鸿蒙端**（`harmony-app/`，ArkTS + ArkWeb 壳）：@ripplestar815

`main` 分支受保护：不接受直接 push，改动要走 PR；PR 需要**至少 1 人批准**（新提交会作废旧批准），并且 `harmony-app` / `android-app` / `path-guard` 三个检查全绿才能合并。

**改动范围由 CI 强制**（`.github/workflows/path-guard.yml`）：安卓端开发者的 PR 只能改 `android-app/`，碰到 `harmony-app/`、`docs/`、`.github/` 会直接让检查失败；仓库所有者不受限制。

两份前端是复制关系。**分工调整（2026-12-09 起）：鸿蒙端只维护 `harmony-app/`，不再回灌 `android-app/`。** 安卓端共享文件的移植、对齐由安卓端负责人自行完成；鸿蒙端的 PR 只应包含 `harmony-app/`（涉及文档时另算），保持改动面干净，方便 review 和归因。

如果鸿蒙端的改动确实需要安卓侧跟进，在 PR 描述里写清楚「安卓侧待移植：<文件清单>」，不要直接改 `android-app/`。

PR 的检查项：`harmony-app`、`android-app`、`path-guard`，三个都绿才能合并。

## 许可

本项目采用[记念非商业源码许可 1.0](LICENSE)。允许非商业使用、复制和修改。分发原版或衍生作品时，须按相同条款向接收者免费提供对应的完整源码。商业使用须另行取得授权。

已按 MIT 许可发布的版本仍可按其原许可使用。第三方组件适用各自的许可。
