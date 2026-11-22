// The deployment workflow replaces this token on every push, which makes the
// browser install a fresh worker and removes stale application/data caches.
const CACHE_VERSION = 'yzu-class-schedule-__DEPLOY_VERSION__';
const APP_CACHE = `${CACHE_VERSION}-app`;
const DATA_CACHE = `${CACHE_VERSION}-data`;

function appUrl(path = '') {
  return new URL(path, self.registration.scope).toString();
}

async function preCacheApp() {
  const cache = await caches.open(APP_CACHE);
  await cache.addAll([
    appUrl(),
    appUrl('manifest.webmanifest'),
    appUrl('version.json'),
    appUrl('data/current_term.json'),
    appUrl('data/available_terms.json'),
  ]);

  const readJson = async (path) => {
    try {
      const response = await fetch(appUrl(path));
      return response.ok ? response.json() : null;
    } catch {
      return null;
    }
  };
  const isValidTerm = (term) => /^\d{3}$/.test(String(term?.academicYear))
    && /^[1-3]$/.test(String(term?.semester));
  const [configuredTerm, termCatalog] = await Promise.all([
    readJson('data/current_term.json'),
    readJson('data/available_terms.json'),
  ]);
  const terms = [configuredTerm, ...(termCatalog?.terms || [])]
    .filter(isValidTerm)
    .filter((term, index, all) => all.findIndex((candidate) => (
      candidate.academicYear === term.academicYear && candidate.semester === term.semester
    )) === index);

  await cache.addAll(terms.flatMap((term) => {
    const suffix = `${term.academicYear}_${term.semester}`;
    return [
      appUrl(`data/courses_${suffix}.json`),
      appUrl(`data/course_metadata_${suffix}.json`),
      appUrl(`data/course_changes_${suffix}.json`),
    ];
  }));
}

self.addEventListener('install', (event) => {
  event.waitUntil(preCacheApp().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith('yzu-class-schedule-') && !key.startsWith(CACHE_VERSION))
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw new Error('Network and cache are unavailable');
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(APP_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  return cached || network;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/__/') || url.pathname.startsWith('/catalog/') || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, APP_CACHE).catch(() => caches.match(appUrl())));
    return;
  }

  // Version checks must reach the network whenever it is available.  The
  // cached response is only a fallback for offline use.
  if (url.pathname.endsWith('/version.json')) {
    event.respondWith(networkFirst(request, APP_CACHE));
    return;
  }

  if (url.pathname.includes('/data/')) {
    event.respondWith(networkFirst(request, DATA_CACHE));
    return;
  }

  event.respondWith(staleWhileRevalidate(request));
});

// ---------- 網頁推播：有名額通知 ----------
// 只開啟本站或元智選課系統的網址，其他網址一律改開本站首頁。
const PUSH_OPEN_ORIGINS = ['https://isdna1.yzu.edu.tw'];

function pushTarget(raw) {
  try {
    const url = new URL(raw || '/', self.location.origin);
    if (url.origin === self.location.origin || PUSH_OPEN_ORIGINS.includes(url.origin)) return url.href;
  } catch {
    // 格式錯誤時改開首頁
  }
  return new URL('/', self.location.origin).href;
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = String(data.title || 'YZU Classes').slice(0, 120);
  event.waitUntil(self.registration.showNotification(title, {
    body: String(data.body || '').slice(0, 300),
    tag: String(data.tag || 'yzu-seats'),
    renotify: true,
    icon: appUrl('favicon.svg'),
    data: { url: pushTarget(data.url) },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = pushTarget(event.notification.data?.url);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => client.url === target);
    if (existing) return existing.focus();
    return self.clients.openWindow(target);
  })());
});
