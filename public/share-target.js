// Part of the service worker (vite.config.ts): takes in pictures that another app shares with the installed web app.
// They stay on the device, in a cache, until the page has asked what to do with them (src/ui/arrive.ts).
self.addEventListener('fetch', (e) => {
  const scope = self.registration.scope;
  if (e.request.method !== 'POST' || e.request.url.split(/[?#]/)[0] !== new URL('share', scope).href) return;
  e.respondWith((async () => {
    try {
      const files = (await e.request.formData()).getAll('photos').filter((f) => typeof f !== 'string' && f.size).slice(0, 50);
      await caches.delete('wm-shared');
      const cache = await caches.open('wm-shared');
      await Promise.all(files.map((f, i) => cache.put(new URL(`shared/${i}`, scope).href, new Response(f, { headers: { 'content-type': f.type } }))));
    } catch {
      /* the page says that nothing came */
    }
    return Response.redirect(new URL('#/add/shared', scope).href, 303);
  })());
});
