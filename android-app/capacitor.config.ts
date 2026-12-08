import type { CapacitorConfig } from '@capacitor/cli';

/**
 * 安卓套壳配置。
 *
 * - appId 同时是 APK 的 applicationId：同包名 + 同签名才能覆盖升级并保留数据，
 *   上架/分享之前定下来就不要再改。
 * - webDir 是 `npm run build` 的产物；`npx cap sync android` 会把它拷进 android/app/src/main/assets/public。
 * - 不要开 server.url（那会变成远程加载，断网白屏，也过不了应用市场审核）。
 */
const config: CapacitorConfig = {
  appId: 'com.jinian.app',
  appName: '记念',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#FBF6EA',
  },
};

export default config;