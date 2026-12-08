import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { applyBackground, readBackground } from './lib/background';
import { isNativePlatform } from './lib/platform/env';
import { applyTheme, initialTheme } from './lib/theme';
import './styles/tokens.css';
import './styles.css';

applyTheme(initialTheme());
applyBackground(readBackground());

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

// 安卓返回键 / 侧滑由 MainActivity 拦下后调 window.__qdBack 决定（见 App.tsx）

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
            if (installing.state === 'installed') notify();
          });
        });
      })
      .catch(() => {
        /* 离线能力不可用时不影响使用 */
      });
  });
}