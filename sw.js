// BG Radar 3D – service worker (офлайн приложение + кеш на картата)
const VER = 'v66';
const SHELL = 'bgr-shell-' + VER;
const TILES = 'bgr-tiles-v1';          // не се трие при нова версия
const MAX_TILE_ENTRIES = 9000;
const SHELL_URLS = [
  './', './index.html', './manifest.json', './icon.svg', './logo-watermark.png', './audio/manifest.json',
  './cameras.json', './marks.json', './limits-bg.json', './sections.json',
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js',
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css'
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await Promise.all(SHELL_URLS.map(async u => {
      try { await c.add(new Request(u, { cache: 'reload' })); } catch (_) {}
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('bgr-shell-') && k !== SHELL).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function trimTiles(c) {
  const keys = await c.keys();
  if (keys.length > MAX_TILE_ENTRIES) {
    for (const k of keys.slice(0, keys.length - MAX_TILE_ENTRIES)) await c.delete(k);
  }
}

function networkFirst(req, cacheName, timeoutMs) {
  return (async () => {
    const c = await caches.open(cacheName);
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeoutMs);
      const res = await fetch(req, { signal: ctl.signal });
      clearTimeout(t);
      if (res && res.ok) c.put(req, res.clone());
      return res;
    } catch (_) {
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      throw _;
    }
  })();
}

async function cacheFirst(req, cacheName, trim) {
  const c = await caches.open(cacheName);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && (res.ok || res.type === 'opaque')) {
    c.put(req, res.clone());
    if (trim) trimTiles(c);
  }
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // карта: плочките (.pbf/.png), стиловете и спрайтовете (/styles/...) се кешират,
  // за да работи картата офлайн; глифовете са .pbf и също се кешират
  if (url.hostname.endsWith('openfreemap.org')) {
    if (url.pathname.startsWith('/styles/')) {
      e.respondWith(cacheFirst(req, SHELL, false).catch(() => fetch(req)));
    } else if (/\.(pbf|png)$/i.test(url.pathname) && req.headers.get('range') === null) {
      e.respondWith(cacheFirst(req, TILES, true).catch(() => fetch(req)));
    }
    return;
  }
  // MapLibre от CDN
  if (url.hostname === 'unpkg.com') {
    e.respondWith(cacheFirst(req, SHELL, false).catch(() => new Response('', { status: 504 })));
    return;
  }
  if (url.origin !== location.origin) return;   // OSRM, Overpass, Firebase и т.н. – директно

  // cameras.json – най-новото при връзка, иначе кеш
  if (url.pathname.endsWith('/cameras.json')) {
    e.respondWith(networkFirst(req, SHELL, 8000).catch(() => new Response('[]', { headers: { 'Content-Type': 'application/json' } })));
    return;
  }
  // страница и файлове на приложението – мрежа с кратък таймаут, иначе кеш
  e.respondWith(networkFirst(req, SHELL, 10000).catch(async () => {
    const c = await caches.open(SHELL);
    return (await c.match('./index.html')) || new Response('Офлайн', { status: 503 });
  }));
});
