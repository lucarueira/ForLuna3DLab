// Service worker do app de chat: guarda em cache SO os arquivos estaticos (app.css, app.js, icones).
// Nunca intercepta a API nem dados de clientes (nada de conversas, pedidos ou imagens enviadas fica em cache).
const V = 'fl-chat-v1-r3';
const STATIC = /\/chat\/(app\.(css|js)|icon-\d+\.png)$/;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(['app.css', 'app.js', 'icon-192.png'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !STATIC.test(u.pathname)) return; // resto: direto da rede
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => {
    const net = fetch(e.request).then(r => { if (r.ok) { const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(l => { for (const c of l) if ('focus' in c) return c.focus(); return self.clients.openWindow('./'); }));
});
