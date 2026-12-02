'use strict';
// Keeps a copy of the app on the device so it opens with no signal.
// The copy is shown straight away and refreshed in the background, so an
// update to the app appears the second time you open it.

const CACHE = 'workout-log-v1';
const FILES = ['./', 'style.css', 'store.js', 'app.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(FILES.map(f => new Request(f, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter(k => k.startsWith('workout-log-') && k !== CACHE);
    await Promise.all(old.map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  // Every page address is the same single page.
  const url = request.mode === 'navigate' ? self.registration.scope : request.url;

  const refresh = (async () => {
    const response = await fetch(url, { cache: 'no-cache' });
    if (response.ok) await (await caches.open(CACHE)).put(url, response.clone());
    return response;
  })();
  event.waitUntil(refresh.catch(() => {})); // offline is fine
  event.respondWith((async () => (await (await caches.open(CACHE)).match(url)) ?? refresh)());
});
