import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { PrivacyGate } from './components/PrivacyGate';
import { applyBackground, readBackground } from './lib/background';
import { hasConsent, recordConsent } from './lib/consent';
import { restoreDynamicWallpaper } from './lib/dynamic-bg';
import { layoutModeOf } from './lib/layout';
import { POLICY_VERSION } from './lib/privacy';
import { isNativePlatform } from './lib/platform/env';
import { exitApp } from './lib/platform/native';
import { applyTheme, initialTheme } from './lib/theme';
import './styles/tokens.css';
import './styles.css';

/*
 * 首启隐私门禁（华为《审核指南》7.5）：未同意当前版本政策前不挂载 <App />，
 * 因此 IndexedDB 不会被打开，提醒不会被重排，通知也不会被提前申请。
 *
 * 主题属于本机偏好、不含个人信息，先应用到根节点避免首帧闪白；
 * 自定义背景是用户内容，要等同意之后再读。
 */
applyTheme(initialTheme());

// 首帧就按窗口宽度摆好布局和壁纸方向，避免平板先闪一下手机窄列
document.documentElement.dataset.layout = layoutModeOf(window.innerWidth);
document.documentElement.dataset.bgView =
  window.innerWidth > window.innerHeight ? 'wide' : 'tall';

/** 已同意过的老用户走原来的快速路径：先铺背景再挂载，避免闪一下 */
const initialConsent = hasConsent(POLICY_VERSION);
if (initialConsent) {
  applyBackground(readBackground());
}

function Root() {
  const [agreed, setAgreed] = useState<boolean>(initialConsent);

  // 首次同意后补上背景；已经同意过的在模块顶部就铺好了
  useEffect(() => {
    if (!agreed) return;
    applyBackground(readBackground());
    // 动态壁纸是用户内容，同样要等同意之后再读
    restoreDynamicWallpaper().catch(() => {});
  }, [agreed]);

  const handleAgree = useCallback(() => {
    const saved = recordConsent(POLICY_VERSION);
    if (saved) setAgreed(true);
    return saved;
  }, []);

  const handleExit = useCallback(() => exitApp(), []);

  if (!agreed) {
    return <PrivacyGate onAgree={handleAgree} onExit={handleExit} />;
  }
  return <App />;
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
}

// 安卓返回键 / 侧滑由 MainActivity 拦下后调 window.__qdBack 决定（见 App.tsx / PrivacyGate）

// 套壳里资源来自 App 包内，不需要 Service Worker；注册反而会在拦截 origin 上留下脏缓存
if (import.meta.env.PROD && 'serviceWorker' in navigator && !isNativePlatform()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        let notified = false;
        const notify = () => {
          if (notified || !navigator.serviceWorker.controller) return;
          notified = true;
          window.dispatchEvent(new Event('quick-do:update-ready'));
        };
        if (registration.waiting) notify();
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          installing?.addEventListener('statechange', () => {
            if (installing.state === 'installed') {
              notify();
            }
          });
        });
      })
      .catch(() => {
        /* 离线能力不可用时不影响使用 */
      });
  });
}
