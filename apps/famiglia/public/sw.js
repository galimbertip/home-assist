// La notifica arriva vuota: qui c'è solo un testo generico, senza foto, nomi o dettagli.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('push', (e) => {
  e.waitUntil(self.registration.showNotification('T.A.L.I.A.', {
    body: 'C’è una richiesta per lei. Apra l’app.', icon: '/icon-192.png', tag: 'request', renotify: true, requireInteraction: true,
  }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then((list) => (list[0] ? list[0].focus() : self.clients.openWindow('/'))))
})
