import { readFileSync } from 'node:fs';
import JSON5 from 'json5';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * 两套产物：
 * - 默认（web）：base '/'，产物 dist/，继续给 PWA 用；
 * - --mode native：base './'，产物 dist-native/，交给鸿蒙 ArkWeb 的 rawfile 加载。
 *   鸿蒙壳用拦截 https://app.local/* 的方式映射 rawfile，相对路径才能落到同一个 origin。
 */
export default defineConfig(({ mode }) => {
  const appScope = new URL('./harmony/AppScope/app.json5', import.meta.url);
  const { app } = JSON5.parse(readFileSync(appScope, 'utf8'));
  if (!app?.versionName) throw new Error('缺少鸿蒙应用版本号 versionName');
  const native = mode === 'native';
  return {
    define: { __APP_VERSION__: JSON.stringify(app.versionName) },
    base: native ? './' : '/',
    plugins: [react()],
    // harmony/ 是同步过去的产物目录（junction 到真实工程），dev 时不用监听，
    // 否则每次 harmony:sync / hvigor 构建都会触发整页刷新
    server: {
      host: true,
      port: 5173,
      watch: {
        ignored: [
          '**/harmony/**',
          '**/dist-native/**',
          '**/.shots/**',
          // 编辑器的原子写入会先建临时目录，Vite 监听它可能 EBUSY 直接把 dev 干掉
          '**/*.tmpdir/**',
        ],
      },
    },
    build: {
      target: 'es2019',
      outDir: native ? 'dist-native' : 'dist',
      emptyOutDir: true,
    },
  };
});
