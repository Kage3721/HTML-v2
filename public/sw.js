'use strict';

/* 光影調色實驗室 Service Worker
   更新策略（避免新舊版本混雜）：
   - HTML / JS / CSS / manifest 一律 network-first：一般重新整理（F5）就拿到最新版，
     離線時才回退快取。絕不先給舊 JS 再背景更新，否則新 HTML 配舊 JS 會出錯
     （例如舊 JS 去綁已被移除的元素而中斷初始化，功能就不動了）。
   - 圖示等不常變的靜態檔用 stale-while-revalidate。
   - 新版 SW 安裝後 skipWaiting + clients.claim 立即接管，頁面收到
     controllerchange 後自動重新整理一次，確保整頁都是同一版本。
   - API 與登入資料一律走網路（network-only），絕不快取。
   改版時同步提高 CACHE_NAME 版本，並更新 index.html 裡 css/js 的 ?v= 版本號。 */

const CACHE_NAME = 'palette-lab-shell-v15';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/css/style.css?v=15',
  '/js/app.js?v=15',
  '/js/photo-lab.js?v=15',
  '/js/admin.js?v=15',
  '/js/vue-dynamic.js?v=15',
  '/manifest.webmanifest',
  '/vendor/bootstrap.min.css',
  '/vendor/bootstrap.bundle.min.js',
  '/vendor/gsap.min.js',
  '/vendor/ScrollTrigger.min.js',
  '/vendor/vue.global.prod.js',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

// 這些是「程式外殼」，必須同版本一起更新，一律先走網路
function isShellCode(url) {
  return url.pathname === '/'
    || url.pathname.endsWith('.html')
    || url.pathname.endsWith('.js')
    || url.pathname.endsWith('.css')
    || url.pathname.endsWith('.webmanifest');
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // cache: 'reload' 繞過瀏覽器 HTTP 快取，確保抓到的是伺服器上的最新版
      .then((cache) => cache.addAll(
        SHELL_ASSETS.map((asset) => new Request(asset, { cache: 'reload' })),
      ))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // API、非 GET、跨網域（CDN）一律走網路，不進快取
  if (event.request.method !== 'GET'
    || url.origin !== self.location.origin
    || url.pathname.startsWith('/api/')) {
    return;
  }

  // 程式外殼與頁面導覽：network-first，一般重新整理就套用新版；離線回退快取
  if (event.request.mode === 'navigate' || isShellCode(url)) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => caches.match(event.request, { ignoreSearch: true })
          .then((cached) => cached || caches.match('/index.html'))),
    );
    return;
  }

  // 圖示等靜態檔：stale-while-revalidate（先給快取、背景更新）
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
