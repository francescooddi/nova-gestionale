const V = 'nova-tecnico-v12';
const FILES = ['./', './index.html', './app.js', './ore.js', './mensile.js', './auth.js', './nserver.js', './notifiche.js', './pdf-lib.min.js', './modello_fosber.pdf', './modello_nova.pdf', './manifest.webmanifest', './sfondo.jpg', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// rete prima (così gli aggiornamenti arrivano), cache se sei offline
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(V).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});

// notifiche push dal server Nova
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Nova Tecnici', body: e.data ? e.data.text() : '' }; }
  const urg = !!d.urgent;
  e.waitUntil(self.registration.showNotification(d.title || 'Nova Tecnici', {
    body: d.body || '', icon: './icon-192.png', badge: './icon-192.png', tag: d.tag || 'nova', renotify: true,
    requireInteraction: urg || d.kind === 'trasferta', vibrate: urg ? [500, 200, 500, 200, 900, 200, 900] : [200, 100, 200],
    data: { kind: d.kind || '' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow('./');
  }));
});
