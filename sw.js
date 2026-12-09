const CACHE = 'tawtheeq-v3';
const CORE = [
  './',
  './index.html',
  './css/app.css',
  './js/main.js',
  './js/state.js',
  './js/book.js',
  './js/render.js',
  './js/fonts.js',
  './js/editor.js',
  './js/panels.js',
  './js/pdfdoc.js',
  './js/pdfwriter.js',
  './js/textpdf.js',
  './js/export.js',
  './js/scanner.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './fonts/amiri-400.woff2',
  './fonts/amiri-700.woff2',
  './fonts/cairo-400.woff2',
  './fonts/cairo-700.woff2',
  // PDF النصّي: خطوط TTF للتضمين + HarfBuzz للتشكيل والتقليص (تتحمّل مرة وتشتغل أوفلاين)
  './fonts/pdf/amiri-400.ttf',
  './fonts/pdf/amiri-700.ttf',
  './fonts/pdf/cairo-400.ttf',
  './fonts/pdf/cairo-700.ttf',
  './vendor/harfbuzzjs/index.mjs',
  './vendor/harfbuzzjs/harfbuzz.js',
  './vendor/harfbuzzjs/harfbuzz.wasm',
  './vendor/harfbuzzjs/harfbuzz-subset.wasm',
  './vendor/pdfjs/pdf.min.mjs',
  './vendor/pdfjs/pdf.worker.min.mjs',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => Promise.all(CORE.map((url) => cache.add(url).catch(() => null)))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) cache.put(req, res.clone()).catch(() => null);
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
