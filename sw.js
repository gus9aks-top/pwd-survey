// 오프라인 지원 서비스워커
// - 앱 파일(index.html·사용법 등): 네트워크 우선(4초 안에 안 오면 저장본) → 통신되면 항상 최신 화면
// - 라이브러리(cdnjs, 버전 고정 주소): 캐시 우선
// - 지도 타일: 네트워크 우선, 실패하면 캐시 (본 적 있는 타일만 오프라인 표시)
// - ?fresh= 붙은 요청(업데이트 확인용)은 서비스워커를 거치지 않음
const APP = 'pwd-app-v5';
const TILES = 'pwd-tiles-v1';
const MAX_TILES = 4000;
const NET_WAIT = 4000;
const SHELL = [
  './', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './사용법.md',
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

  if (url.origin === self.location.origin) {
    if (url.searchParams.has('fresh')) return;
    e.respondWith((async () => {
      const c = await caches.open(APP);
      // 브라우저 HTTP 캐시도 재확인(no-cache)해서 GitHub에 올린 최신본을 받는다
      const net = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
        .then(res => { if (res.ok) c.put(req, res.clone()); return res; });
      try {
        return await Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), NET_WAIT))]);
      } catch (err) {
        const hit = (await c.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? await c.match('./index.html') : null);
        if (hit) { e.waitUntil(net.catch(() => null)); return hit; }
        try { return await net; } catch (e2) { return Response.error(); }
      }
    })());
    return;
  }

  if (url.hostname !== 'cdnjs.cloudflare.com') return;
  e.respondWith((async () => {
    const c = await caches.open(APP);
    const hit = await c.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok || res.type === 'opaque') c.put(req, res.clone());
    return res;
  })());
});
