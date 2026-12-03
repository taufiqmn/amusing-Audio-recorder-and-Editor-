// Takeflow service worker: the app works offline after the first visit.
const VERSION = 'takeflow-v2.1.1';
const ROOT = new URL('./', self.location).href; // the site root, e.g. https://example.com/
const APP = [
  './', 'classic.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/engine.js', 'js/waveform.js', 'js/player.js', 'js/recorder.js', 'js/storage.js',
  'js/dsp.js', 'js/enhance.js', 'js/presets.js', 'js/encoders.js',
  'js/worklets/recorder-worklet.js', 'js/workers/enhance-worker.js', 'js/workers/export-worker.js',
  'js/vendor/rnnoise.js', 'js/vendor/rnnoise.wasm', 'js/vendor/lame.min.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];

// A response that came through a redirect (Vercel "cleanUrls" turns /index.html into /) is refused by the browser
// when it is later used to answer a page navigation. Rebuild it as a plain response before it is stored or served.
async function plain(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all(APP.map(async (u) => {
    const r = await fetch(u, { cache: 'reload' });
    if (!r.ok) throw new Error('precache failed: ' + u);
    await c.put(new URL(u, self.location).href, await plain(r));
  }))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k.startsWith('takeflow')).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Google Fonts: cache-first
  if (url.hostname.endsWith('fonts.googleapis.com') || url.hostname.endsWith('fonts.gstatic.com')) {
    e.respondWith(caches.open(VERSION + '-fonts').then(async (c) => {
      const hit = await c.match(req); if (hit) return hit;
      try { const res = await fetch(req); if (res.ok || res.type === 'opaque') c.put(req, res.clone()); return res; }
      catch { return hit || Response.error(); }
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  // Page navigations: network first, so redirects and updates work; the cached home page is the offline fallback
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok && res.status === 200) { const copy = await plain(res.clone()); e.waitUntil(caches.open(VERSION).then((c) => c.put(req, copy))); }
        return res;
      } catch {
        const c = await caches.open(VERSION);
        const path = url.pathname.replace(/\/+$/, '');
        const hit = await c.match(req, { ignoreSearch: true })
          || (/\/classic(\.html)?$/.test(path) ? await c.match(new URL('classic.html', ROOT).href) : null)
          || await c.match(ROOT);
        return hit || Response.error();
      }
    })());
    return;
  }
  // Other app files: serve from cache immediately, refresh in the background
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then(async (res) => { if (res.ok && res.status === 200) c.put(req, (await plain(res.clone()))); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    return (await net) || Response.error();
  }));
});
