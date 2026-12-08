/* 记念 的应用外壳缓存：首次访问后离线可打开、可查看与编辑本机数据 */
// 每次发布把 VERSION 加一，activate 时才会清掉上一版缓存。
// 只用缓存名做版本控制，所以「改代码但忘了改这一行」时客户端仍会拿到新 index.html（导航是网络优先），
// 旧资源只是暂时留在缓存里，不会导致功能错乱。
const VERSION = 'v5';
const CACHE = `quick-do-${VERSION}`;
const SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-512-maskable.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(
        SHELL.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined),
        ),
      ),
    ),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('quick-do-') && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 导航：网络优先，成功才刷新外壳；离线时退回缓存的 index.html
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (!res.ok) return res;
          const copy = res.clone();
          return caches
            .open(CACHE)
            .then((cache) => cache.put('/index.html', copy))
            .catch(() => {})
            .then(() => res);
        })
        .catch(() =>
          caches
            .match('/index.html')
            .then((hit) => hit || caches.match('/'))
            .then(
              (hit) =>
                hit ||
                new Response('离线状态下没有可用的缓存页面', {
                  status: 503,
                  headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                }),
            ),
        ),
    );
    return;
  }

  // 静态资源：缓存优先；成功响应才写入，避免把错误页缓存成资源
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (!res.ok || res.type !== 'basic') return res;
        const copy = res.clone();
        return caches
          .open(CACHE)
          .then((cache) => cache.put(req, copy))
          .catch(() => {})
          .then(() => res);
      });
    }),
  );
});