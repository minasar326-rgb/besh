const CACHE_PREFIX = 'masareef-shell-';
const CACHE_NAME = `${CACHE_PREFIX}__PWA_BUILD_ID__`;
const APP_BASE = new URL('./', self.registration.scope);
const APP_INDEX = new URL('index.html', APP_BASE);
const APP_ROOT = APP_BASE;
const APP_MANIFEST = new URL('precache-manifest.json', APP_BASE);
const APP_SHELL = [
  'manifest.webmanifest',
  'wallet.svg',
  'wallet-180.png',
  'wallet-192.png',
  'wallet-512.png',
].map((path) => new URL(path, APP_BASE));

const isResponse = (value) => value instanceof Response;

function offlineResponse() {
  return new Response('غير متصل بالإنترنت، وهذا المورد غير محفوظ على الجهاز.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const manifestResponse = await fetch(APP_MANIFEST, { cache: 'no-store' });
    if (!manifestResponse.ok) throw new Error('Unable to fetch PWA precache manifest.');

    const manifestCacheResponse = manifestResponse.clone();
    const manifest = await manifestResponse.json();
    if (
      !/^[a-f0-9]{12}$/.test(manifest.buildId)
      || typeof manifest.indexHtml !== 'string'
      || !Array.isArray(manifest.assets)
    ) {
      throw new Error('Invalid PWA precache manifest.');
    }

    const assetPrefix = new URL('assets/', APP_BASE).pathname;
    const assetUrls = manifest.assets.map((asset) => {
      const url = new URL(asset, self.location.origin);
      if (url.origin !== self.location.origin || !url.pathname.startsWith(assetPrefix)) {
        throw new Error(`Invalid PWA asset URL: ${asset}`);
      }
      return url.href;
    });

    const cache = await caches.open(CACHE_NAME);
    await cache.addAll([...APP_SHELL, ...assetUrls]);
    await cache.put(
      APP_MANIFEST,
      manifestCacheResponse,
    );

    const indexResponse = new Response(manifest.indexHtml, {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
    await cache.put(APP_INDEX, indexResponse.clone());
    await cache.put(APP_ROOT, indexResponse);
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      ),
    ),
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    try {
      const cache = await caches.open(CACHE_NAME);

      if (request.mode === 'navigate') {
        const indexResponse = await cache.match(APP_INDEX)
          || await cache.match(APP_ROOT);
        if (isResponse(indexResponse)) return indexResponse;

        const response = await fetch(request);
        if (!(response instanceof Response) || !response.ok) {
          const fallback = await cache.match(APP_INDEX)
            || await cache.match(APP_ROOT);
          return isResponse(fallback) ? fallback : offlineResponse();
        }
        return response;
      }

      const cachedResponse = await cache.match(request);
      if (isResponse(cachedResponse)) return cachedResponse;

      const response = await fetch(request);
      if (!(response instanceof Response)) return offlineResponse();
      if (response.ok) {
        try {
          await cache.put(request, response.clone());
        } catch (error) {
          console.error('Unable to cache successful response:', error);
        }
      }
      return response;
    } catch (error) {
      if (request.mode === 'navigate') {
        try {
          const indexResponse = await caches.match(APP_INDEX)
            || await caches.match(APP_ROOT);
          if (isResponse(indexResponse)) return indexResponse;
        } catch (cacheError) {
          console.error('Unable to read cached app shell:', cacheError);
        }
      } else {
        try {
          const cachedResponse = await caches.match(request);
          if (isResponse(cachedResponse)) return cachedResponse;
        } catch (cacheError) {
          console.error('Unable to read cached response:', cacheError);
        }
      }
      return offlineResponse();
    }
  })());
});
