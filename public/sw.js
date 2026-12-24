/* Service Worker — شاشة عدم الاتصال المخصصة عند فتح الموقع بدون إنترنت.
   استراتيجية: تنقّلات network-first مع رجوع للذاكرة المؤقتة، أصول cache-first،
   وكل ما عدا ذلك (Firebase/Auth/خطوط جوجل) يمر دون تدخل. */
const CACHE_NAME = 's1v1-shell-v1';
const NAV_TIMEOUT_MS = 4000;

function extractShellAssets(html) {
  // الأصول المُهيّشة الاسم (JS/CSS) تُستخرج من الشل ويُخزَّن معه ليعمل الموقع offline من أول زيارة تالية
  return [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]))];
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE_NAME);
      const response = await fetch('/');
      if (response && response.ok) {
        await cache.put('/', response.clone());
        const assets = extractShellAssets(await response.text());
        await Promise.all(assets.map(url =>
          fetch(url)
            .then(r => (r && r.ok ? cache.put(url, r) : null))
            .catch(() => {})
        ));
      }
    } catch (err) {
      // فشل التخزين الأولي غير قاتل: التخزين يحدث أثناء التصفح
    }
  })());
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(n => n !== CACHE_NAME).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

function isCacheableAsset(pathname) {
  return pathname.startsWith('/assets/')
    || pathname === '/favicon.ico'
    || pathname === '/manifest.json';
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return; // Firebase/Auth/Google Fonts: تمر مباشرة

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cached = await caches.match('/');
      try {
        const timer = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('nav-timeout')), NAV_TIMEOUT_MS));
        const response = await Promise.race([fetch(request), timer]);
        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          cache.put('/', response.clone()).catch(() => {});
        }
        return response;
      } catch (err) {
        // بدون إنترنت: الشل المحفوظ يشغّل التطبيق الذي يعرض شاشة عدم الاتصال المخصصة
        return cached
          || await caches.match('/index.html')
          || await caches.match(request)
          || Response.error(); // أول زيارة بدون إنترنت: صفحة المتصفح الافتراضية (مستحيل تخطّيها)
      }
    })());
    return;
  }

  if (isCacheableAsset(new URL(request.url).pathname)) {
    event.respondWith((async () => {
      const cached = await caches.match(request);
      const network = fetch(request).then(response => {
        if (response && response.ok) {
          caches.open(CACHE_NAME)
            .then(cache => cache.put(request, response.clone()))
            .catch(() => {});
        }
        return response;
      }).catch(() => null);
      if (cached) return cached; // أصول مُهيّشة الاسم: تُحدَّث في الخلفية
      const response = await network;
      return response || Response.error();
    })());
  }
  // أي GET آخر (باستثناء التنقّلات والأصول): أفضل جهد دون حجب — لا نتحكم به
});
