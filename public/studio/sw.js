// Enhance Studio service worker (scope /studio/). The app shell and the Standard tier work offline.
const VERSION = 'enhance-studio-v1.1.1';
const ROOT = new URL('./', self.location).href; // .../studio/
const FILES = [
  './',
  'css/studio.css',
  'fonts/inter-latin-400-normal.woff2',
  'fonts/inter-latin-500-normal.woff2',
  'fonts/inter-latin-600-normal.woff2',
  'fonts/space-grotesk-latin-500-normal.woff2',
  'fonts/space-grotesk-latin-700-normal.woff2',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/icon.svg',
  'js/app.js',
  'js/autotune-ui.js',
  'js/engine/analyze.js',
  'js/engine/autotune.js',
  'js/engine/chain.js',
  'js/engine/fft.js',
  'js/engine/presets.js',
  'js/engine/stages.js',
  'js/io/encoders-core.js',
  'js/io/io.js',
  'js/vendor/lame.mjs',
  'js/vendor/rnnoise.js',
  'js/vendor/rnnoise.wasm',
  'js/workers/job-worker.js',
  'js/workers/mic-worklet.js',
  'manifest.webmanifest',
];
// A response that came through a redirect (Vercel "cleanUrls" turns /studio/index.html into /studio/) is refused by
// the browser when it is later used to answer a page navigation. Rebuild it as a plain response first.
async function plain(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}
self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => Promise.all(FILES.map(async (u) => {
  const r = await fetch(u, { cache: 'reload' });
  if (!r.ok) throw new Error('precache failed: ' + u);
  await c.put(new URL(u, self.location).href, await plain(r));
}))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('enhance-studio') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return; const url = new URL(req.url); if (url.origin !== location.origin) return;
  // Page navigations: network first (redirects and updates work), cached Studio page as the offline fallback
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok && res.status === 200 && url.pathname.startsWith(new URL(ROOT).pathname)) { const copy = await plain(res.clone()); e.waitUntil(caches.open(VERSION).then((c) => c.put(req, copy))); }
        return res;
      } catch {
        const c = await caches.open(VERSION);
        return (await c.match(req, { ignoreSearch: true })) || (await c.match(ROOT)) || Response.error();
      }
    })());
    return;
  }
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then(async (r) => { if (r.ok && r.status === 200 && url.pathname.startsWith(new URL(ROOT).pathname)) c.put(req, await plain(r.clone())); return r; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    return (await net) || Response.error();
  }));
});
