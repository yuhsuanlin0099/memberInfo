/**
 * Service worker：讓網站可以加到手機主畫面，沒有網路時也能打開外框。
 *
 * 規則：
 * - 只處理本網站的 GET 請求（HTML、CSS、JS、圖片）；Firebase、Google 的請求一律不碰、不快取。
 * - 先用網路拿最新版，失敗（沒網路）才用快取，避免新舊程式混在一起。
 * - 不快取任何會員或財務資料（那些來自 Firestore，不經過這裡）；網址的查詢字串（搜尋字）也不存。
 */
const CACHE = 'memberInfo-shell-v3';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(['./', './index.html', './css/style.css'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const sameOrigin = new URL(request.url).origin === self.location.origin;
  if (request.method !== 'GET' || !sameOrigin) {
    return;
  }
  event.respondWith(fetch(request).then((response) => {
    if (response.ok && response.type === 'basic') {
      const copy = response.clone();
      // 網址的查詢字串（例如搜尋的姓名）不存進快取
      const key = request.url.split('?')[0];
      void caches.open(CACHE).then((cache) => cache.put(key, copy));
    }
    return response;
  }).catch(() => caches.match(request.url.split('?')[0])
    .then((hit) => hit ?? caches.match('./index.html'))
    .then((hit) => hit ?? new Response('目前沒有網路。', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))));
});
