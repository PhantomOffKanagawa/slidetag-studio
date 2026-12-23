// Offline shell: network first so updates show up immediately, cache as fallback.
const CACHE = 'slidetag-v21';
const SHELL = [
  'sounds.html', 'src/sound/ble.js', 'src/sound/prototype.js', 'src/sound/prototype.wasm', 'src/sound/convert.js', 'src/sound/page.js',
  'firmware.html', 'src/firmware/recovery.js', 'src/firmware/version-filter.js', 'src/firmware/page.js', 'src/firmware/provider.js', 'src/firmware/bluetooth.js', 'src/firmware/dfu.js',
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
