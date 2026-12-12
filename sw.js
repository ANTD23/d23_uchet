// Club D23. В кэше хранятся файлы программы. База открывается из хранилища браузера.
const RELEASE = '284';
const CACHE = 'd23-app-v' + RELEASE;
const TRANSITION_CACHE = 'd23-transition';
const ROOT = new URL('./', self.registration.scope).href;
const INDEX = new URL('index.html', ROOT).href;
const ASSETS = new Set(['manifest.webmanifest', 'icon-192.png', 'icon-512.png'].map(name => new URL(name, ROOT).href));
const MARKER = '<meta name="d23-release" content="' + RELEASE + '">';

async function download(url, signal) {
  const response = await fetch(url, { cache: 'reload', redirect: 'error', signal });
  if (!response.ok || response.type !== 'basic' || response.url !== url || response.status === 206) {
    throw new Error('Не удалось получить файл выпуска');
  }
  return response;
}

async function checkPage(response) {
  const html = await response.clone().text();
  if (!/^text\/html(?:\s*;|$)/i.test(response.headers.get('content-type') || '') ||
      !html.slice(0, 2048).includes(MARKER) || !html.includes('id="d23-app-code"') ||
      html.match(/const APP_VER = '[^']*\(v([1-9]\d*)\)'/)?.[1] !== RELEASE || !html.trimEnd().endsWith('</body></html>')) {
    throw new Error('HTML и service worker относятся к разным выпускам');
  }
  return response;
}

async function installRelease() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const [, index] = await Promise.all([ROOT, INDEX].map(url => download(url, controller.signal).then(checkPage)));
    const cache = await caches.open(CACHE);
    await cache.put(INDEX, index);
    await Promise.allSettled([...ASSETS].map(async url => cache.put(url, await download(url, controller.signal))));
  } finally {
    clearTimeout(timer);
  }
  await self.skipWaiting();
}

self.addEventListener('install', event => event.waitUntil(installRelease()));
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const previous = (await caches.keys()).filter(name => name === TRANSITION_CACHE ||
      (/^d23-app-v[1-9]\d*$/.test(name) && name !== CACHE));
    await Promise.allSettled(previous.map(name => caches.delete(name)));
  })());
});

self.addEventListener('message', event => {
  const port = event.ports[0];
  if (event.data !== 'd23-release' || !port) return;
  event.waitUntil(caches.open(CACHE).then(cache => cache.match(INDEX))
    .then(response => port.postMessage({ release: RELEASE, cached: !!response }))
    .catch(() => port.postMessage({ release: RELEASE, cached: false })));
});

async function servePage() {
  const cache = await caches.open(CACHE);
  const response = await cache.match(INDEX);
  if (response) return response;
  // Восстановление после очистки хранилища также принимает только согласованный HTML.
  try {
    const current = await checkPage(await download(INDEX, AbortSignal.timeout(8000)));
    await cache.put(INDEX, current.clone());
    return current;
  } catch {
    return new Response('Согласованная версия программы временно недоступна. Откройте эту страницу снова после восстановления связи.', {
      status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

async function serveAsset(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request.url);
  if (cached) return cached;
  try {
    const response = await download(request.url, AbortSignal.timeout(8000));
    await cache.put(request.url, response.clone()).catch(() => {});
    return response;
  } catch {
    return Response.error();
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const page = url.origin + url.pathname;
  if (request.mode === 'navigate' && (page === ROOT || page === INDEX)) {
    event.respondWith(servePage());
  } else if (ASSETS.has(request.url)) {
    event.respondWith(serveAsset(request));
  }
});
