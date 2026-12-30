// Conserva solo i file dell'app (stessa origine), mai dati o risposte del backend.
const CACHE = 'shell-v1'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone()
        if (res.ok) e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy)))
        return res
      })
      .catch(async () => (await caches.match(e.request)) ?? Response.error()),
  )
})
