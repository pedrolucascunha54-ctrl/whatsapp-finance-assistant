// Guarda só a casca do app para abrir rápido; os dados da conta sempre vêm da API e nunca ficam em cache.
const CASCA = 'cf-painel-v3';
self.addEventListener('install', e => { e.waitUntil(caches.open(CASCA).then(c => c.addAll(['/', '/app.css', '/app.js', '/manifest.webmanifest', '/icons/icon-192.png']))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CASCA).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(CASCA).then(k => k.put(e.request, c)); } return r; }).catch(() => caches.match(e.request)));
});
