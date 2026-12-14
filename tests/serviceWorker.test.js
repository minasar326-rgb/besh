import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const workerTemplate = readFileSync(new URL('../src/pwa/sw.js', import.meta.url), 'utf8');

function createWorker(buildId, options = {}) {
  const origin = 'https://masareef.test';
  const basePath = options.basePath || '/';
  const listeners = new Map();
  const storedCaches = options.storedCaches || new Map();
  let online = true;

  const fetchMock = vi.fn(async (input) => {
    if (!online) throw new TypeError('Network unavailable');
    const url = new URL(input instanceof Request ? input.url : input, origin);
    if (url.pathname === `${basePath}precache-manifest.json`) {
      return Response.json({
        buildId,
        indexHtml: `<!doctype html><html data-build="${buildId}"></html>`,
        assets: [`${basePath}assets/app-${buildId}.js`],
      });
    }
    return new Response(`response for ${url.pathname}`, {
      status: url.pathname.endsWith('not-found.js') ? 404 : 200,
      headers: { 'Content-Type': url.pathname.endsWith('.js') ? 'text/javascript' : 'text/plain' },
    });
  });

  const caches = {
    async open(name) {
      if (!storedCaches.has(name)) storedCaches.set(name, new Map());
      const entries = storedCaches.get(name);
      return {
        async addAll(urls) {
          for (const input of urls) {
            const url = new URL(input, origin);
            const response = await fetchMock(new Request(url));
            if (!response.ok) throw new Error(`Failed to precache ${url.pathname}`);
            entries.set(url.href, response.clone());
          }
        },
        async put(input, response) {
          const value = input instanceof URL ? input.href : input instanceof Request ? input.url : input;
          const url = new URL(value, origin);
          entries.set(url.href, response.clone());
        },
        async match(input) {
          const value = input instanceof URL ? input.href : input instanceof Request ? input.url : input;
          const url = new URL(value, origin);
          return entries.get(url.href)?.clone();
        },
        async keys() {
          return Array.from(entries.keys(), (url) => new Request(url));
        },
      };
    },
    async keys() {
      return [...storedCaches.keys()];
    },
    async delete(name) {
      return storedCaches.delete(name);
    },
    async match(input) {
      for (const name of storedCaches.keys()) {
        const response = await this.open(name).then((cache) => cache.match(input));
        if (response) return response;
      }
      return undefined;
    },
  };

  const self = {
    location: { origin },
    registration: { scope: `${origin}${basePath}` },
    clients: { claim: vi.fn() },
    skipWaiting: vi.fn(),
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
  };

  const source = workerTemplate.replace('__PWA_BUILD_ID__', buildId);
  vm.runInNewContext(source, { self, caches, fetch: fetchMock, URL, Request, Response, console });

  return {
    listeners,
    storedCaches,
    fetchMock,
    setOnline(value) {
      online = value;
    },
    async dispatch(type, event) {
      let pending;
      listeners.get(type)({
        ...event,
        waitUntil(value) {
          pending = value;
        },
        respondWith(value) {
          pending = Promise.resolve(value);
        },
      });
      if (pending) return pending;
    },
  };
}

describe('PWA service worker', () => {
  it('pre-caches an index and assets from the same build and removes old app caches', async () => {
    const worker = createWorker('0123456789ab', {
      storedCaches: new Map([
        ['masareef-shell-oldbuild', new Map()],
        ['unrelated-cache', new Map()],
      ]),
    });
    await worker.dispatch('install', {});
    await worker.dispatch('activate', {});

    expect(worker.storedCaches.has('masareef-shell-0123456789ab')).toBe(true);
    expect(worker.storedCaches.has('masareef-shell-oldbuild')).toBe(false);
    expect(worker.storedCaches.has('unrelated-cache')).toBe(true);
    const entries = worker.storedCaches.get('masareef-shell-0123456789ab');
    expect(await entries.get('https://masareef.test/index.html').text()).toContain('data-build="0123456789ab"');
    expect(await entries.get('https://masareef.test/assets/app-0123456789ab.js').text()).toContain('app-0123456789ab');
  });

  it('pre-caches the app shell under the GitHub Pages project subpath', async () => {
    const worker = createWorker('0123456789ab', { basePath: '/besh/' });
    await worker.dispatch('install', {});

    const entries = worker.storedCaches.get('masareef-shell-0123456789ab');
    expect(entries.has('https://masareef.test/besh/index.html')).toBe(true);
    expect(entries.has('https://masareef.test/besh/assets/app-0123456789ab.js')).toBe(true);
    expect(entries.has('https://masareef.test/index.html')).toBe(false);
  });

  it('ignores non-GET, cross-origin, and extension-scheme requests', async () => {
    const worker = createWorker('0123456789ab');
    const requestWith = (method, url) => ({ method, url, mode: 'cors' });
    for (const request of [
      requestWith('POST', 'https://masareef.test/write'),
      requestWith('GET', 'https://other.test/script.js'),
      requestWith('GET', 'chrome-extension://abcdefghijklmnop/script.js'),
    ]) {
      let responded = false;
      worker.listeners.get('fetch')({
        request,
        respondWith() {
          responded = true;
        },
      });
      expect(responded).toBe(false);
    }
  });

  it('serves the matching cached index for deep-link refresh while offline', async () => {
    const worker = createWorker('0123456789ab');
    await worker.dispatch('install', {});
    worker.setOnline(false);

    const assetResponse = await worker.dispatch('fetch', {
      request: new Request('https://masareef.test/assets/app-0123456789ab.js'),
    });
    const response = await worker.dispatch('fetch', {
      request: { url: 'https://masareef.test/transactions', method: 'GET', mode: 'navigate' },
    });

    expect(assetResponse).toBeInstanceOf(Response);
    expect(assetResponse.status).toBe(200);
    expect(assetResponse.headers.get('content-type')).toBe('text/javascript');
    expect(response).toBeInstanceOf(Response);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('data-build="0123456789ab"');
  });

  it('caches successful responses only and always returns a Response on network failure', async () => {
    const worker = createWorker('0123456789ab');
    await worker.dispatch('install', {});
    const cache = worker.storedCaches.get('masareef-shell-0123456789ab');

    const success = await worker.dispatch('fetch', {
      request: new Request('https://masareef.test/assets/new.js'),
    });
    const notFound = await worker.dispatch('fetch', {
      request: new Request('https://masareef.test/assets/not-found.js'),
    });
    worker.setOnline(false);
    const offline = await worker.dispatch('fetch', {
      request: new Request('https://masareef.test/assets/not-cached.js'),
    });

    expect(success.status).toBe(200);
    expect(notFound.status).toBe(404);
    expect(cache.has('https://masareef.test/assets/new.js')).toBe(true);
    expect(cache.has('https://masareef.test/assets/not-found.js')).toBe(false);
    expect(offline).toBeInstanceOf(Response);
    expect(offline.status).toBe(503);
  });
});
