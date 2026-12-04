const CACHE_NAME = 'rwanda-justice-shell-v4';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon.svg', './vendor/react.production.min.js', './vendor/react-dom.production.min.js', './vendor/supabase.js'];
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('rwanda-justice-') && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    if (request.mode === 'navigate') {
      event.respondWith((async () => {
        try {
          const response = await fetch(request);
          const cache = await caches.open(CACHE_NAME);
          cache.put('./index.html', response.clone());
          return response;
        } catch (_) {
          return (await caches.match('./index.html')) || new Response('RWANDA JUSTICE is offline. Reconnect to use sign-in, case submission, live case tracking and Ask Unai.', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        }
      })());
      return;
    }
    event.respondWith(caches.match(request).then(cached => cached || fetch(request)));
    return;
  }
});