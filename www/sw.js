// Offline shell: network first so updates show up immediately, cache as fallback.
const CACHE = 'slidetag-provider-1';
const SHELL = [
  'ring.html', 'src/ring/desk.css', 'src/ring/desk.js', 'src/ring/client.js', 'src/ring/score.js',
  'src/ring/roll.js','src/ring/library.js','src/ring/trim.js','src/ring/archive.js', 'src/ring/preview.js',
  'src/ring/BearSSL-LICENSE.txt', 'src/ring/pin.js','src/ring/p256.wasm','src/firmware/p2.js','src/firmware/personalize.js','src/firmware/packages.js',
  'firmware.html', 'src/firmware/battery.js', 'src/firmware/recovery.js', 'src/firmware/version-filter.js', 'src/firmware/page.js', 'src/firmware/provider.js', 'src/firmware/bluetooth.js', 'src/firmware/dfu.js',
  './', 'index.html', 'styles.css', 'v2.css', 'icon.svg', 'manifest.webmanifest',
  'src/app.js', 'src/session.js', 'src/tag.js', 'src/protocol.js', 'src/image.js', 'src/draw.js',
  'src/store.js', 'src/ui.js', 'src/errors.js', 'src/transport/web.js', 'src/shared.js', 'src/v2/kit.js', 'src/v2/home.js', 'src/v2/photo.js', 'src/v2/album.js',
  'src/v2/widgets.js', 'src/v2/tags.js', 'src/v2/designs.js', 'src/v2/picker.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Never cache user-supplied feeds, signed downloads or failed provider responses.
  if (event.request.method !== 'GET' || event.request.cache === 'no-store'
      || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request)),
  );
});
