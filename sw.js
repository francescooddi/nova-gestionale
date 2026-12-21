const V = 'nova-gestionale-v34';
const FILES = ['./', './index.html', './offline.js', './app.js', './sistema.js', './style.css', './manifest.webmanifest', './icon-192.png', './icon-512.png', './sfondo.jpg'];
// senza questi la versione nuova non si installa: resta quella vecchia, completa
const ESSENZIALI = ['./index.html', './app.js'];
self.addEventListener('install', e => {
  // ogni file è salvato da solo; se uno non si scarica (rete debole) si prende dalla copia della versione precedente
  e.waitUntil((async () => {
    const c = await caches.open(V), vecchie = (await caches.keys()).filter(k => k !== V);
    const daVecchia = async f => { for (const k of vecchie) { const r = await (await caches.open(k)).match(f); if (r) { await c.put(f, r); return true; } } return false; };
    const esito = await Promise.all(FILES.map(async f => { try { await c.add(new Request(f, { cache: 'reload' })); return true; } catch (x) { return daVecchia(f); } }));
    if (ESSENZIALI.some(f => !esito[FILES.indexOf(f)])) throw new Error('copia offline incompleta: resta la versione precedente');
    // i file presi durante l'uso (es. visualizzatore PDF) passano alla versione nuova invece di essere cancellati
    for (const k of vecchie) { const vc = await caches.open(k); for (const req of await vc.keys()) { if (!(await c.match(req))) { const r = await vc.match(req); if (r) await c.put(req, r); } } }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// pagina di ripiego se l'app non è ancora salvata nel telefono
const OFFLINE_HTML = '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a1a24;color:#e6f0f5;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><h2>Nova Automation</h2><p>L\'app non è ancora salvata su questo telefono.</p><p>Aprila una volta con la rete accesa e aspetta la scritta "Pronta per l\'uso offline": poi funzionerà anche senza rete.</p></div>';
// rete al massimo per ATTESA ms: con rete debole (una tacca, roaming, Wi-Fi senza internet) si usa subito la copia nel telefono
// e la rete, se risponde dopo, aggiorna la copia per la volta successiva
const ATTESA = 3000;
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const copia = async () => (await caches.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' ? (await caches.match('./index.html') || await caches.match('./')) : null);
    const rete = fetch(e.request, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const cp = res.clone(); caches.open(V).then(c => c.put(e.request, cp)).catch(() => {}); }
      return res;
    });
    let timer;
    const tempo = new Promise(ok => { timer = setTimeout(ok, ATTESA, 'tempo'); });
    try {
      const primo = await Promise.race([rete, tempo]);
      if (primo !== 'tempo') { clearTimeout(timer); return primo; }
      const r = await copia();
      if (r) { e.waitUntil(rete.catch(() => {})); return r; }
      return await rete;                                     // nessuna copia nel telefono: si aspetta la rete
    } catch (x) {
      clearTimeout(timer);
      const r = await copia(); if (r) return r;
      if (e.request.mode === 'navigate') return new Response(OFFLINE_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      return new Response('', { status: 504 });
    }
  })());
});
// la pagina chiede se la copia offline è completa; se manca qualcosa e c'è rete, la completa
self.addEventListener('message', e => {
  if (!e.data || e.data.tipo !== 'stato') return;
  e.waitUntil((async () => {
    const c = await caches.open(V); let ok = true;
    for (const f of FILES) { if (!(await c.match(f))) { try { await c.add(new Request(f, { cache: 'reload' })); } catch (x) { ok = false; } } }
    if (e.source) e.source.postMessage({ tipo: 'stato', ok, v: V });
  })());
});
