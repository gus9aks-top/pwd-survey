// 오프라인 지원 서비스워커
// - 앱 파일·라이브러리: 먼저 캐시에서 (없으면 네트워크)
// - 지도 타일: 네트워크 우선, 실패하면 캐시 (본 적 있는 타일만 오프라인 표시)
const APP = 'pwd-app-v4';
const TILES = 'pwd-tiles-v1';
const MAX_TILES = 4000;
const SHELL = [
  './', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js'
];
const TILE_HOSTS = ['tile.openstreetmap.org', 'server.arcgisonline.com', 'api.vworld.kr', 'xdworld.vworld.kr'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== APP && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

let tileCount = 0;
async function trimTiles() {
  const c = await caches.open(TILES);
  const keys = await c.keys();
  if (keys.length > MAX_TILES) {
    for (const k of keys.slice(0, keys.length - MAX_TILES)) await c.delete(k);
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (TILE_HOSTS.some(h => url.hostname.endsWith(h)) && !url.pathname.startsWith('/req/data') && !url.pathname.startsWith('/req/address')) {
    e.respondWith((async () => {
      const c = await caches.open(TILES);
      try {
        const res = await fetch(req);
        // 불투명(opaque) 응답은 저장 용량을 크게 차지하므로 CORS 응답만 저장
        if (res.ok && res.type !== 'opaque') {
          c.put(req, res.clone());
          if (++tileCount % 200 === 0) trimTiles();
        }
        return res;
      } catch (err) {
        const hit = await c.match(req);
        if (hit) return hit;
        throw err;
      }
    })());
    return;
  }

  const isApp = url.origin === self.location.origin || url.hostname === 'cdnjs.cloudflare.com';
  if (!isApp) return;
  e.respondWith((async () => {
    const c = await caches.open(APP);
    const hit = await c.match(req, { ignoreSearch: true });
    // 앱 파일은 캐시를 즉시 보여주고, 뒤에서 최신본으로 갱신
    const net = fetch(req).then(res => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net;
    if (res) return res;
    if (req.mode === 'navigate') return (await c.match('./index.html')) || Response.error();
    return Response.error();
  })());
});
