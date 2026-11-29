/* Notas de Pedido · Service Worker (Etapa 5)
   Qué hace:
   · Guarda la aplicación en el teléfono para que abra SIN conexión.
   · Abre al instante desde la copia guardada y revisa en segundo plano si hay una versión nueva;
     si la hay, la descarga y avisa a la app para que ofrezca «Actualizar».
   · Guarda las librerías externas (CDN) la primera vez que se usan.
   · NO guarda nada de Supabase (datos, sesión, tiempo real): eso siempre va por la red.
   Debe estar en la MISMA carpeta que el HTML de la aplicación. */
const APP_CACHE = 'np-app-v1', LIB_CACHE = 'np-lib-v1';
const CDN = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'unpkg.com'];
const SCOPE = self.registration.scope;
const APP_KEY = new URL('__app__', SCOPE).href, SIG_KEY = new URL('__sig__', SCOPE).href, PATH_KEY = new URL('__path__', SCOPE).href, CHK_KEY = new URL('__chk__', SCOPE).href;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('np-') && k !== APP_CACHE && k !== LIB_CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

const sigOf = r => r.headers.get('etag') || r.headers.get('last-modified') || r.headers.get('content-length') || '';
const norm = u => { let p = u.pathname; if (p.endsWith('/index.html')) p = p.slice(0, -10); return p; };
const txt = async (c, k) => { const r = await c.match(k); return r ? r.text() : ''; };

async function storeApp(c, res) {
  await c.put(APP_KEY, res.clone());
  await c.put(SIG_KEY, new Response(sigOf(res)));
}
async function notify() {
  for (const cl of await self.clients.matchAll({ type: 'window' })) cl.postMessage({ t: 'update' });
}
// Busca una versión nueva (primero una consulta liviana HEAD; descarga completa solo si cambió)
async function refreshApp(url) {
  const c = await caches.open(APP_CACHE);
  const last = +(await txt(c, CHK_KEY)) || 0;
  let changed = false, oldSig = await txt(c, SIG_KEY);
  try {
    const h = await fetch(url, { method: 'HEAD', cache: 'no-cache' });
    if (!h.ok) return;
    const s = sigOf(h);
    changed = s ? s !== oldSig : Date.now() - last > 6 * 3600e3;
  } catch (e) { return; }
  await c.put(CHK_KEY, new Response(String(Date.now())));
  if (!changed) return;
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) return;
  await storeApp(c, res);
  if (oldSig) await notify();
}
async function cacheApp(url, libs) {
  const c = await caches.open(APP_CACHE), p = norm(new URL(url));
  if ((await txt(c, PATH_KEY)) !== p || !(await c.match(APP_KEY))) {
    const res = await fetch(url);
    if (res.ok) { await storeApp(c, res); await c.put(PATH_KEY, new Response(p)); await c.put(CHK_KEY, new Response(String(Date.now()))); }
  }
  const lc = await caches.open(LIB_CACHE);
  for (const l of libs || []) {
    try {
      if (!CDN.includes(new URL(l).hostname) || await lc.match(l)) continue;
      const res = await fetch(l, { mode: 'cors', credentials: 'omit' });
      if (res.ok) await lc.put(l, res);
    } catch (e) { /* se reintenta cuando la app lo pida */ }
  }
}
self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.t === 'cache') e.waitUntil(cacheApp(d.url, d.libs).then(() => refreshApp(d.url)).catch(() => {}));
});

async function navResp(e) {
  const r = e.request, c = await caches.open(APP_CACHE);
  const stored = await txt(c, PATH_KEY);
  if (stored && norm(new URL(r.url)) === stored) {
    const hit = await c.match(APP_KEY);
    if (hit) { e.waitUntil(refreshApp(r.url).catch(() => {})); return hit; }
  }
  try { return await fetch(r); }
  catch (err) {
    return new Response('Sin conexión, y la aplicación aún no está guardada en este teléfono. Ábrela una vez con internet.',
      { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
}
async function libResp(r) {
  const c = await caches.open(LIB_CACHE), hit = await c.match(r.url);
  if (hit) return hit;
  let res;
  try { res = await fetch(r.url, { mode: 'cors', credentials: 'omit' }); } catch (e) { res = await fetch(r); }
  if (res && res.ok) c.put(r.url, res.clone()).catch(() => {});
  return res;
}
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (r.mode === 'navigate' && u.origin === self.location.origin && r.url.startsWith(SCOPE)) { e.respondWith(navResp(e)); return; }
  if (u.origin !== self.location.origin && CDN.includes(u.hostname)) { e.respondWith(libResp(r)); return; }
  // todo lo demás (Supabase, mapas, WhatsApp…) va directo a la red
});

// ---- Notificaciones push (etapa 1)
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  const icon = new URL('icon-192.png', SCOPE).href;
  e.waitUntil(self.registration.showNotification(d.title || 'Notas de Pedido', {
    body: d.body || '', icon, badge: icon, tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || './' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const u = new URL((e.notification.data && e.notification.data.url) || './', SCOPE).href;
  e.waitUntil((async () => {
    for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
      if (c.url.startsWith(SCOPE)) { await c.focus(); c.postMessage({ t: 'open', url: u }); return; }
    }
    await self.clients.openWindow(u);
  })());
});
