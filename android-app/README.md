# 记念 · Android

Android 版使用 Capacitor 承载 React 前端。已发布的 APK 可在 [GitHub Releases](https://github.com/ripplestar815/jinian/releases/latest) 下载。

## 构建

需要 Node.js 22 或更新版本、JDK 21 和 Android SDK。用 Android Studio 打开 `android/`，让 IDE 生成本机 SDK 路径，或参考 `android/local.properties.example` 配置。

```bash
npm ci
npm test
npm run android:apk
```

调试 APK 位于 `android/app/build/outputs/apk/debug/`。配置好本地发布签名后，可运行 `npm run android:release`，生成 `android/app/build/outputs/apk/release/` 下的 APK。

共享前端改动请参照[仓库协作说明](../README.md#协作与分工)同步到鸿蒙。两端支持通过 JSON 备份迁移数据。
