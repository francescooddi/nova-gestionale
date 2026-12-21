'use strict';
/* Nova Gestionale (PC) — parla solo col Worker Nova. */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// l'accesso (token, utente, ultima attività) sta solo nella scheda: chiudendo scheda, finestra o browser sparisce e al riavvio si rifà il login.
// L'indirizzo del server e l'ultimo utente restano memorizzati per comodità.
const SESS = new Set(['key', 'user', 'act']), IDLE_MS = 60 * 60 * 1000;   // inattività massima: 1 ora
const stor = k => SESS.has(k) ? sessionStorage : localStorage;
const g = k => { try { return stor(k).getItem('gest_' + k) || ''; } catch { return ''; } };
const sv = (k, v) => { try { v ? stor(k).setItem('gest_' + k, v) : stor(k).removeItem('gest_' + k); } catch {} };
try { for (const k of ['key', 'user']) localStorage.removeItem('gest_' + k); } catch {}      // l'accesso lasciato dalle versioni precedenti non vale più
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const pD = x => { const [y, m, d] = x.split('-').map(Number); return new Date(y, m - 1, d); };
const addD = (x, n) => { const d = pD(x); d.setDate(d.getDate() + n); return iso(d); };
const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const fData = x => { const d = pD(x); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
const fh = h => String(Math.round(h * 100) / 100).replace('.', ',');
const dimen = n => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
const ultimo = p => p.split('/').filter(Boolean).pop() || '';

// ---------- server ----------
const url = () => g('url') || 'https://nova-gateway.francesco-oddi-lavoro.workers.dev';
async function api(path, o = {}) {
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), o.timeout || 30000);
  try {
    const r = await fetch(url() + path, { method: o.method || (o.json !== undefined ? 'POST' : 'GET'), signal: ctl.signal, body: o.json !== undefined ? JSON.stringify(o.json) : o.body,
      headers: { ...(g('key') ? { Authorization: 'Bearer ' + g('key') } : {}), ...(o.json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(o.headers || {}) } });
    if (!r.ok) {
      let m = ''; try { m = (await r.json()).error; } catch {}
      if (r.status === 401 && g('key')) { sv('key', ''); sv('user', ''); setTimeout(avvio, 0); throw new Error('Accesso scaduto: entra di nuovo.'); }
      throw new Error(m || 'Errore ' + r.status);
    }
    return r;
  } catch (e) { if (e.name === 'AbortError' || /Failed to fetch|Load failed|NetworkError/i.test(e.message)) throw new Error('Server non raggiungibile'); throw e; }
  finally { clearTimeout(to); }
}
const aj = async (p, o) => (await api(p, o)).json();
const toast = (t, ms = 3200) => { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => e.hidden = true, ms); };
const copiaTesto = async t => { try { await navigator.clipboard.writeText(t); return true; } catch { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); const ok = document.execCommand('copy'); a.remove(); return ok; } };

// ---------- colori dei tecnici ----------
const PALETTE = ['#1c7ed6', '#e8590c', '#7048e8', '#d6336c', '#0c8599', '#f08c00', '#364fc7', '#a61e4d', '#c92a2a', '#5c940d', '#845ef7', '#e64980', '#868e96', '#099268'];
const VERDE_BOSCO = '#228b22';
let COL = {};
function assegnaColori(tec) {
  const hash = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
  COL = {}; const usati = new Set();
  for (const t of tec) if (t.username === 'foddi') { COL[t.username] = VERDE_BOSCO; usati.add(VERDE_BOSCO); }
  for (const t of [...tec].sort((a, b) => a.username.localeCompare(b.username))) {
    if (COL[t.username]) continue;
    let i = hash(t.username) % PALETTE.length; while (usati.has(PALETTE[i]) && usati.size < PALETTE.length + 1) i = (i + 1) % PALETTE.length;
    COL[t.username] = PALETTE[i]; usati.add(PALETTE[i]);
  }
}
const colTec = u => COL[u] || '#868e96';
function sfondoTrasf(t) {
  const c = (t.tecnici || []).map(colTec); if (!c.length) return '';
  if (c.length === 1) return `background:${c[0]}`;
  const w = 12; return `background:repeating-linear-gradient(135deg,${c.map((x, i) => `${x} ${i * w}px ${(i + 1) * w}px`).join(',')})`;
}

// ---------- stato ----------
const S = { tr: [], tec: [], mese: (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })(), tecSel: '', tab: 'rapporti', arch: '', archQ: '', pcDir: null };

// ---------- ora locale del tecnico (fuso orario del suo telefono, nessuna posizione) ----------
function oraLocale(tz, ts) {
  if (!tz) return null;
  try {
    const f = new Intl.DateTimeFormat('it-IT', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' }).formatToParts(new Date());
    const P = k => (f.find(x => x.type === k) || {}).value || '', h = +P('hour') % 24;
    return { ora: String(h).padStart(2, '0') + ':' + P('minute'), giorno: P('weekday'), cls: (h >= 8 && h < 20) ? 'ok' : (h >= 22 || h < 6) ? 'no' : 'mid', tz, ts, vecchio: !!(ts && Date.now() - ts > 36 * 3600 * 1000) };
  } catch { return null; }
}
const COL_ORA = { ok: '#22c55e', mid: '#f59e0b', no: '#ef4444' };
const TXT_ORA = { ok: 'giorno: di norma raggiungibile', mid: 'sera o primo mattino: meglio valutare', no: 'notte: meglio non chiamare' };
function oraHtml(t, breve) {
  const o = oraLocale(t.tz, t.tz_ts), at = `data-tz="${esc(t.tz || '')}" data-ts="${t.tz_ts || 0}" data-b="${breve ? 1 : 0}"`;
  if (!o) return `<span class="oraL" ${at}>${breve ? '' : '<span class="mut small">ora locale non ancora comunicata</span>'}</span>`;
  const c = COL_ORA[o.cls], ic = `<svg width="11" height="17" viewBox="0 0 12 18" style="vertical-align:-3px;margin-right:3px" aria-hidden="true"><rect x="1" y="1" width="10" height="16" rx="2.2" fill="none" stroke="${c}" stroke-width="1.6"/><rect x="3" y="3.5" width="6" height="9" fill="${c}" opacity=".85"/><circle cx="6" cy="14.6" r=".9" fill="${c}"/></svg>`;
  const nome = o.tz.split('/').pop().replace(/_/g, ' ');
  return `<span class="oraL small" ${at} title="${esc(TXT_ORA[o.cls])}">${ic}<b>${o.ora}</b>${breve ? '' : ' ' + esc(o.giorno) + ' · ' + esc(nome) + (o.vecchio ? ' · ultima rilevazione ' + new Date(o.ts).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' }) : '')}</span>`;
}
setInterval(() => document.querySelectorAll('.oraL[data-tz]').forEach(e => { if (e.dataset.tz) e.outerHTML = oraHtml({ tz: e.dataset.tz, tz_ts: +e.dataset.ts }, e.dataset.b === '1'); }), 30000);
const nomeTec = u => (S.tec.find(t => t.username === u) || { name: u }).name;
const nomeTrasf = t => t.senza_nome ? `Trasferta ${fData(t.inizio).slice(0, 5)}–${fData(t.fine).slice(0, 5)}` : t.nome;
async function carica() {
  const [a, b] = await Promise.all([aj('/api/trasferte?tutte=1'), aj('/api/tecnici')]);
  S.tr = a.trasferte || []; S.tec = b.tecnici || []; assegnaColori(S.tec); S.meet = null;      // i meeting si rileggono col calendario
  try { S.dst = (await aj('/api/docstato')).v || {}; } catch { S.dst = S.dst || {}; }
  try { S.ric = (await aj('/api/richieste')).richieste || []; } catch { S.ric = S.ric || []; }
  try { S.ore = (await aj('/api/ore/stato')).stato || {}; } catch { S.ore = S.ore || {}; }
  try { S.chi = (await aj('/api/trasferte/chiusura')).stato || {}; } catch { S.chi = S.chi || {}; }
}
// trasferta chiusa dai tecnici + file (scontrini e report ore) già su OneDrive
function etiChi(t) {
  const c = (S.chi || {})[t.uid]; if (!c) return '';
  let e = '';
  if (c.tutteChiuse) e = '🔒 Trasferta chiusa · ' + (c.fileOk ? '📂 File su OneDrive' : '⏳ File non ancora caricati');
  else if (c.chiuse) e = `🔒 Chiusa da ${c.chiuse} di ${c.tot} tecnici`;
  return c.inviato ? (e ? e + ' · ' : '') + '✉ Inviati al cliente' : e;
}
// casella di spunta per Lorenzo: i file della trasferta sono stati mandati al cliente?
function spuntaCli(t) {
  const c = (S.chi || {})[t.uid], on = !!(c && c.inviato);
  return `<br><span class="spunta${on ? ' on' : ''}" data-act="cliinv" data-u="${esc(t.uid)}" title="${on ? 'Inviati' + (c.inviatoDa ? ' da ' + esc(c.inviatoDa) : '') + ' il ' + new Date(c.inviatoTs).toLocaleDateString('it-IT') + ' — clic per togliere la spunta' : 'Spunta quando hai mandato i file della trasferta al cliente'}">${on ? '☑' : '☐'} File inviati al cliente</span>`;
}
function warnChi(t) {
  const c = (S.chi || {})[t.uid], e = etiChi(t);
  const pill = e && c && c.tecnici.length ? `<br><span class="pill ${c.tutteChiuse && c.fileOk ? 'g' : 'w'}" title="${esc(c.tecnici.map(x => x.nome + ': ' + (x.chiusa ? 'chiusa' : 'ancora aperta') + ', ' + (x.fileOk ? 'file su OneDrive' : 'file non ancora caricati')).join('\n'))}">${esc(c.tutteChiuse ? e.split(' · ✉')[0] : e.split(' · ✉')[0])}</span>` : '';
  return pill + (c && c.tutteChiuse ? spuntaCli(t) : (c && c.inviato ? spuntaCli(t) : ''));
}
// avviso: trasferta con più tecnici dove qualcuno non ha ancora salvato il report ore (serve per il report unico)
function warnOre(t) {
  const o = (S.ore || {})[t.uid]; if (!o || !o.mancanti || !o.mancanti.length) return '';
  return `<br><span class="pill w" title="Senza i loro orari il report unico non si può creare">⚠ Report ore mancanti: ${o.mancanti.map(m => esc(m.cognome || m.nome)).join(', ')}</span>`;
}
// avviso: nella cartella della trasferta manca «Documentazione» (o «Documentazione tecnica») oppure è vuota — solo trasferte non finite
function warnDoc(t) {
  const d = (S.dst || {})[t.uid]; if (!t.cartella || !d || d.n > 0 || t.fine < new Date().toISOString().slice(0, 10)) return '';
  return `<br><span class="pill w" title="I tecnici assegnati non hanno documenti tecnici da consultare">⚠ ${d.esiste ? 'Documentazione vuota' : 'Manca la cartella Documentazione'}</span>`;
}

// ---------- modale ----------
const modal = (html, wide) => { $('#mbox').className = 'mbox' + (wide ? ' wide' : ''); $('#mbox').innerHTML = html; $('#modal').hidden = false; };
const chiudi = () => { $('#modal').hidden = true; $('#mbox').innerHTML = ''; };
$('#modal').addEventListener('mousedown', e => { if (e.target.id === 'modal') chiudi(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').hidden) chiudi(); });

// ---------- accesso ----------
function schermataLogin(msg = '') {
  $('#shell').hidden = true; $('#login').hidden = false;
  $('#login').innerHTML = `<div class="lb"><img src="icon-192.png" alt=""><h2 style="text-align:center;margin:4px 0 16px;letter-spacing:.15em">NOVA GESTIONALE</h2>
    <label class="f"><span>Indirizzo del server Nova</span><input type="text" id="l_url" value="${esc(url())}" placeholder="https://nova-gateway….workers.dev"></label>
    <label class="f"><span>Utente</span><input type="text" id="l_user" value="${esc(g('lastuser'))}" autocomplete="username"></label>
    <label class="f"><span>PIN</span><input type="password" id="l_pin" inputmode="numeric" autocomplete="current-password"></label>
    ${msg ? `<div class="err">${esc(msg)}</div>` : ''}<button class="btn" style="width:100%" data-act="login">Entra</button></div>`;
  $('#l_pin').addEventListener('keydown', e => { if (e.key === 'Enter') azioni.login(); });
}
async function login() {
  let u = $('#l_url').value.trim().replace(/\/+$/, ''); if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u;
  sv('url', u);
  try {
    const r = await fetch(u + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: $('#l_user').value.trim(), pin: $('#l_pin').value }) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Errore ' + r.status);
    if (j.user.role !== 'titolare' && !j.user.admin) throw new Error('Questo gestionale è riservato al titolare e agli amministratori.');
    sv('key', j.token); sv('user', JSON.stringify(j.user)); sv('act', String(Date.now())); sv('lastuser', $('#l_user').value.trim()); avvio();
  } catch (e) { schermataLogin(e.message === 'Failed to fetch' ? 'Server non raggiungibile: controlla l\'indirizzo.' : e.message); }
}
async function avvio() {
  if (!g('key')) return schermataLogin();
  $('#login').hidden = true; $('#shell').hidden = false;
  let u = {}; try { u = JSON.parse(g('user')); } catch {}
  $('#who').textContent = u.name || u.username || '';
  try { await carica(); } catch (e) { toast(e.message, 6000); }
  route();
}
async function esci(msg = '') {
  const era = !!g('key');
  try { if (era) await api('/api/logout', { method: 'POST', timeout: 4000 }); } catch {}
  sv('key', ''); sv('user', ''); sv('act', ''); { const m = $('#modal'); if (m) m.hidden = true; }
  schermataLogin(msg);
}
$('#logout').onclick = () => esci('Uscita eseguita.');
// inattività: dopo 1 ora senza usare il gestionale si esce da soli (controllo anche al ritorno sulla scheda, ad es. dopo la sospensione del PC)
let ultimoAtt = 0;
const attivita = () => { const n = Date.now(); if (n - ultimoAtt > 5000 && g('key')) { ultimoAtt = n; sv('act', String(n)); } };
['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click'].forEach(e => window.addEventListener(e, attivita, { passive: true, capture: true }));
function controllaInattivita() { if (!g('key')) return; const a = +g('act') || 0; if (a && Date.now() - a > IDLE_MS) esci('Sessione terminata: nessuna attività per 1 ora. Accedi di nuovo.'); }
setInterval(controllaInattivita, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) controllaInattivita(); });
window.addEventListener('focus', controllaInattivita);

// ---------- navigazione ----------
const VOCI = [['cal', '📅', 'Calendario'], ['trasf', '🧳', 'Trasferte'], ['tec', '👷', 'Tecnici'], ['arch', '🗂', 'Archivio OneDrive'], ['log', '🔐', 'Accessi'], ['imp', '⚙️', 'Impostazioni']];
function route() {
  const k = (location.hash.slice(2) || 'cal').split('/')[0], pag = VOCI.find(v => v[0] === k) ? k : 'cal';
  $('#nav').innerHTML = VOCI.map(v => `<a class="${v[0] === pag ? 'on' : ''}" href="#/${v[0]}"><i>${v[1]}</i><span>${v[2]}</span></a>`).join('');
  ({ cal: pCal, trasf: pTrasf, tec: pTec, arch: pArch, log: pLog, imp: pImp })[pag]().catch(e => { $('#view').innerHTML = `<div class="card err">${esc(e.message)}</div>`; });
}
window.addEventListener('hashchange', route);
const intest = (titolo, extra = '') => { $('#top').innerHTML = `<h1>${titolo}</h1>${extra}<button class="btn sec" id="esci2" title="Esci dal gestionale">⏻ Esci</button>`; $('#esci2').onclick = () => esci('Uscita eseguita.'); };

// ---------- presenza dei tecnici e sovrapposizioni ----------
const perDi = (t, u) => (t.periodi && t.periodi[u]) || { dal: t.inizio, al: t.fine };
// la trasferta si divide in tratti in cui è presente lo stesso gruppo di tecnici (senza periodi: un tratto solo)
function segmenti(t) {
  const us = t.tecnici || [];
  if (!t.periodi || !us.some(u => t.periodi[u])) return [{ da: t.inizio, a: t.fine, tec: us }];
  let lo = t.inizio, hi = t.fine; for (const u of us) { const p = perDi(t, u); if (p.dal < lo) lo = p.dal; if (p.al > hi) hi = p.al; }
  const pt = new Set([lo, addD(hi, 1)]); for (const u of us) { const p = perDi(t, u); pt.add(p.dal); pt.add(addD(p.al, 1)); }
  const o = [...pt].filter(d => d >= lo && d <= addD(hi, 1)).sort(), out = [];
  for (let i = 0; i < o.length - 1; i++) {
    const da = o[i], a = addD(o[i + 1], -1), tec = us.filter(u => { const p = perDi(t, u); return p.dal <= da && p.al >= da; });
    const l = out[out.length - 1]; if (l && l.tec.join() === tec.join()) l.a = a; else out.push({ da, a, tec });
  }
  return out;
}
// stesso tecnico in due trasferte diverse negli stessi giorni (non blocca nulla: serve solo a segnalare)
function conflitti() {
  const per = {}, out = [];
  for (const t of S.tr) for (const u of t.tecnici || []) { const p = perDi(t, u); (per[u] = per[u] || []).push({ t, dal: p.dal, al: p.al }); }
  for (const [u, l] of Object.entries(per)) for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
    const a = l[i], b = l[j]; if (a.dal <= b.al && b.dal <= a.al) out.push({ u, a: a.t, b: b.t, dal: a.dal > b.dal ? a.dal : b.dal, al: a.al < b.al ? a.al : b.al });
  }
  return out.sort((x, y) => x.dal < y.dal ? -1 : 1);
}
const testoConf = c => `<b>${esc(nomeTec(c.u))}</b>: «${esc(nomeTrasf(c.a))}» e «${esc(nomeTrasf(c.b))}» ${c.dal === c.al ? 'il ' + fData(c.dal).slice(0, 5) : 'dal ' + fData(c.dal).slice(0, 5) + ' al ' + fData(c.al).slice(0, 5)}`;
const testoPer = (t, u) => { const p = t.periodi && t.periodi[u]; return p ? ` <small>(${fData(p.dal).slice(0, 5)}–${fData(p.al).slice(0, 5)})</small>` : ''; };

// ---------- calendario ----------
const PROV = { google: { nome: 'Google', titolo: '🗓 Google Calendar' }, outlook: { nome: 'Outlook', titolo: '📨 Outlook Calendar' }, motion: { nome: 'Motion', titolo: '⚡ Motion' } };
async function pCal() {
  if (!S.gcfg) { try { S.gcfg = (await aj('/api/gcal/config')).cal || []; } catch { S.gcfg = []; } }
  if (!S.mcfg) { try { S.mcfg = await aj('/api/motion/config'); } catch { S.mcfg = { configurato: false }; } }      // Worker vecchio: niente Motion
  if (!S.meet) { try { S.meet = (await aj('/api/meeting')).meeting || []; } catch { S.meet = []; } }
  const provs = ['google', 'outlook', 'motion'].filter(p => p === 'motion' ? S.mcfg.configurato : S.gcfg.some(c => c.prov === p)), aperte = S.src || [];
  const y = S.mese.getFullYear(), m = S.mese.getMonth();
  intest(`${MESI[m]} ${y}`, `<button class="btn sec" data-act="cprev">◀</button><button class="btn sec" data-act="coggi">Oggi</button><button class="btn sec" data-act="cnext">▶</button>${provs.length ? provs.map(p => `<button class="btn sec" data-act="gsplit" data-p="${p}">${aperte.includes(p) ? '✕ Chiudi' : '🗓 Affianca'} ${PROV[p].nome}</button>`).join('') : '<button class="btn sec" data-act="gnoncoll">🗓 Calendari esterni</button>'}<button class="btn" data-act="tnuova">+ Nuova trasferta</button>`);
  const primo = new Date(y, m, 1), inizio = new Date(y, m, 1 - ((primo.getDay() + 6) % 7)), ultimoG = iso(new Date(y, m + 1, 0)), oggi = iso(new Date());
  let h = '', d0 = inizio; const CONF = conflitti();
  while (iso(d0) <= ultimoG) {
    const giorni = [...Array(7)].map((_, i) => addD(iso(d0), i)), a = giorni[0], b = giorni[6];
    const ts = S.tr.map(t => ({ ...t, _t: t })).filter(t => t.inizio <= b && t.fine >= a).sort((p, q) => p.inizio < q.inizio ? -1 : p.inizio > q.inizio ? 1 : (q.fine > p.fine ? 1 : -1));
    const lanes = []; let barre = '';
    for (const t of ts) {
      const c0 = Math.max(0, giorni.indexOf(t.inizio < a ? a : t.inizio)), c1 = giorni.indexOf(t.fine > b ? b : t.fine), nc = c1 - c0 + 1;
      const multi = segmenti(t).length > 1 && (t.tecnici || []).length > 1, k = multi ? (t.tecnici.length <= 3 ? 2 : 3) : 1;      // la trasferta resta UNA barra; se i tecnici hanno presenze diverse sotto compaiono le loro righe
      let l = 0; for (;; l++) { let libero = true; for (let q = l; q < l + k; q++) if ((lanes[q] ?? -1) >= c0) { libero = false; break; } if (libero) break; }
      for (let q = l; q < l + k; q++) lanes[q] = c1;
      const g0 = giorni[c0], g1 = giorni[c1];
      const tn = (t.tecnici || []).map(u => nomeTec(u).split(' ').pop()).join(', '), cl = CONF.some(c => (c.a === t._t || c.b === t._t) && c.dal <= g1 && c.al >= g0);
      const eti = etiChi(t), chiusa = !!(S.chi && S.chi[t.uid] && S.chi[t.uid].tutteChiuse);
      const testa = `${cl ? '⚠ ' : ''}${eti ? esc(eti) + ' · ' : ''}${t.cartella ? '' : '⚠ '}${esc(nomeTrasf(t))}${t.luogo ? ' · ' + esc(t.luogo) : ''}${tn ? ' · ' + esc(tn) : ''}`;
      const pos = (d1, d2) => { const s0 = d1 > g0 ? d1 : g0, e0 = d2 < g1 ? d2 : g1; if (s0 > e0) return ''; const i0 = giorni.indexOf(s0), i1 = giorni.indexOf(e0); return `left:${(i0 - c0) / nc * 100}%;width:${(i1 - i0 + 1) / nc * 100}%`; };
      const righe = multi ? `<div class="pr">${t.tecnici.map(u => { const p = perDi(t, u), ps = pos(p.dal, p.al); return `<div class="ln" title="${esc(nomeTec(u))}: ${fData(p.dal).slice(0, 5)}–${fData(p.al).slice(0, 5)}">${ps ? `<i style="background:${colTec(u)};${ps}"></i>` : ''}${CONF.filter(c => c.u === u && (c.a === t._t || c.b === t._t)).map(c => { const px = pos(c.dal, c.al); return px ? `<i class="x" style="${px}"></i>` : ''; }).join('')}</div>`; }).join('')}</div>` : '';
      const pres = multi ? ' — presenze: ' + t.tecnici.map(u => { const p = perDi(t, u); return nomeTec(u) + ' ' + fData(p.dal).slice(0, 5) + '–' + fData(p.al).slice(0, 5); }).join('; ') : '';
      barre += `<div class="bar ${t.tecnici.length ? '' : 'nu'}${multi ? ' multi' : ''}${chiusa ? ' chiusa' : ''}${cl ? ' clash' : ''}${t.inizio < a ? ' cs' : ''}${t.fine > b ? ' ce' : ''}" data-act="tapri" data-u="${esc(t.uid)}" style="grid-column:${c0 + 1}/${c1 + 2};grid-row:${l + 1}/span ${k};${multi ? '' : sfondoTrasf(t)}" title="${esc(nomeTrasf(t))} — ${esc(t.luogo || '')} — ${esc(tn || 'nessun tecnico')}${esc(pres)}${cl ? ' — ⚠ SOVRAPPOSTA' : ''}${eti ? ' — ' + esc(eti) : ''}">${multi ? `<div class="hd" style="${sfondoTrasf(t)}">${testa}</div>${righe}` : testa}</div>`;
    }
    for (const mt of (S.meet || []).filter(x => x.data >= a && x.data <= b).sort((p, q) => (p.data + p.dalle) < (q.data + q.dalle) ? -1 : 1)) {      // categoria Meeting (v37): etichetta di un giorno
      const c0 = giorni.indexOf(mt.data); let l = 0; while ((lanes[l] ?? -1) >= c0) l++; lanes[l] = c0;
      const tr = mt.uid ? S.tr.find(t => t.uid === mt.uid) : null;
      barre += `<div class="bar meet" data-act="mapri" data-m="${esc(mt.id)}" style="grid-column:${c0 + 1}/${c0 + 2};grid-row:${l + 1}" title="🤝 Meeting ${fData(mt.data)} ${esc(mt.dalle)}${mt.alle ? '–' + esc(mt.alle) : ''} — ${esc(mt.titolo)}${tr ? ' — trasferta «' + esc(nomeTrasf(tr)) + '»' : ' — nessuna trasferta collegata'}">🤝 ${esc(mt.dalle)} ${esc(mt.titolo)}</div>`;
    }
    h += `<div class="wk" style="min-height:${Math.max(104, 36 + lanes.length * 28)}px"><div class="bg">${giorni.map((x, i) => `<div class="${pD(x).getMonth() !== m ? 'out' : ''} ${i > 4 ? 'we' : ''} ${x === oggi ? 'oggi' : ''}" data-act="tgiorno" data-d="${x}"><b>${pD(x).getDate()}</b></div>`).join('')}</div><div class="ov">${barre}</div></div>`;
    d0 = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + 7);
  }
  const senzaCart = S.tr.filter(t => !t.cartella).length, vis = CONF.filter(c => c.dal <= ultimoG && c.al >= iso(primo));
  const novaH = `<div class="leg">${S.tec.map(t => `<span><i class="dot" style="background:${colTec(t.username)}"></i>${esc(t.name)}</span>`).join('') || '<span class="mut">Nessun tecnico: aggiungili dalla pagina Tecnici.</span>'}<span><i class="dot" style="background:repeating-linear-gradient(45deg,#8a949c,#8a949c 3px,#aab3ba 3px,#aab3ba 6px)"></i>senza tecnico</span>${(S.meet || []).length ? '<span><i class="dot" style="background:#0b8fbf"></i>🤝 meeting</span>' : ''}<span class="mut">⚠ cartella non associata${senzaCart ? ` (${senzaCart})` : ''}</span></div>
    ${vis.length ? `<div class="warnbox">⚠ <b>${vis.length} ${vis.length === 1 ? 'sovrapposizione' : 'sovrapposizioni'}</b> in questo mese (le trasferte coinvolte lampeggiano). Non blocca nulla: puoi lasciare tutto così finché non le sistemi.<br>${vis.map(c => `<a class="cl" style="cursor:pointer" data-act="tapri" data-u="${esc(c.a.uid)}">${testoConf(c)}</a>`).join('<br>')}</div>` : ''}
    <div class="cal"><div class="dow">${['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'].map(x => `<div>${x}</div>`).join('')}</div>${h}</div>`;
  const srcs = provs.filter(p => (S.src || []).includes(p));        // ordine fisso: Google a sinistra, Outlook a destra
  if (!srcs.length) { $('#view').innerHTML = novaH; return; }
  const anim = S.splitAnim || ''; S.splitAnim = ''; const dual = srcs.length > 1, nuovo = anim.startsWith('new:') ? anim.slice(4) : (anim === 'single' && srcs[0]) || '';
  $('#view').innerHTML = `<div class="gsplit${dual ? ' dual' : ''}${srcs.length > 2 ? ' tri' : ''}${anim === 'single' && !dual ? ' ini' : ''}${anim ? ' enter' : ''}${anim === 'rel' ? ' rel' : ''}">${srcs.map(p => `<div class="gcol${p === nuovo ? ' gnew' : ''}"><h3 class="sth">${PROV[p].titolo} <small class="mut">— sola lettura · clic su un evento per importarlo</small>${p === 'motion' ? ' <button class="btn sec sm" data-act="maggiorna" title="Rilegge Motion (al massimo una volta al minuto)">↻ Aggiorna</button>' : ''}</h3><div id="col_${p}"><div class="card mut">Carico ${PROV[p].nome}…</div></div></div>`).join('')}<div class="ncol"><h3 class="sth">📅 Calendario Nova</h3>${novaH}</div></div>`;
  if (anim === 'single' && !dual) requestAnimationFrame(() => requestAnimationFrame(() => { const sp = document.querySelector('.gsplit'); if (sp) sp.classList.remove('ini'); }));
  S.gev = {};
  await Promise.all(srcs.map(async p => { const h2 = await gcalGrid(y, m, p, p === 'motion' && S.mForza), cg = document.getElementById('col_' + p); if (cg) cg.innerHTML = h2; })); S.mForza = false;
}
// calendario Google affiancato (sola lettura): gli eventi si importano come trasferte NON assegnate
async function gcalGrid(y, m, prov, forza) {
  const primo = new Date(y, m, 1), inizio = new Date(y, m, 1 - ((primo.getDay() + 6) % 7)), ultimoG = iso(new Date(y, m + 1, 0)), oggi = iso(new Date());
  const mo = prov === 'motion';      // Motion (v37): attività + meeting del calendario sincronizzato con Motion, letti dal Worker con la chiave API
  let r; try { r = await aj(mo ? '/api/motion/eventi?da=' + iso(inizio) + '&a=' + addD(ultimoG, 7) + (forza ? '&forza=1' : '') : '/api/gcal/eventi?prov=' + prov + '&da=' + iso(inizio) + '&a=' + addD(ultimoG, 7)); } catch (e) { return `<div class="card err">${esc(e.message)}</div>`; }
  if (!r.configurato) return `<div class="card">${mo ? 'Motion non è collegato' : 'Nessun calendario ' + PROV[prov].nome + ' collegato'}. Vai in <a href="#/imp">Impostazioni → Calendari esterni</a>.</div>`;
  const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const simili = (ne, n2) => ne.length > 2 && n2.length > 2 && (n2.includes(ne) || ne.includes(n2));
  for (const e of r.eventi) {                                                   // assoc = abbinato a una trasferta Nova; sovr = si sovrappone a trasferte Nova non abbinate
    if (e.meeting) { e.gia = 'meet'; continue; }                                 // già importato come meeting
    if (e.importata) {                                                           // abbinato: «associata» se le date coincidono con la trasferta Nova (o con quelle già accettate), altrimenti «modificata»
      const tr = S.tr.find(t => t.uid === e.importata); e.tr = tr || null; e.giaNome = nomeTrasf(tr || {});
      const uguale = !tr || (tr.inizio === e.inizio && tr.fine === e.fine) || (e.ack && e.ack.inizio === e.inizio && e.ack.fine === e.fine);
      e.gia = uguale ? 'assoc' : 'mod'; continue;
    }
    if (e.tipo === 'meeting') continue;                                          // i meeting non sono trasferte: niente avviso di sovrapposizione
    const ne = norm(e.titolo);
    e.cands = S.tr.filter(t => !(t.ext && t.ext[e.prov]) && t.inizio <= e.fine && t.fine >= e.inizio && ((t.inizio === e.inizio && t.fine === e.fine) || simili(ne, norm(nomeTrasf(t))) || (e.tec || []).some(u => (t.tecnici || []).includes(u))))
      .sort((p, q) => ((q.inizio === e.inizio && q.fine === e.fine) - (p.inizio === e.inizio && p.fine === e.fine)) || (simili(ne, norm(nomeTrasf(q))) - simili(ne, norm(nomeTrasf(p)))));
    if (e.cands.length) e.gia = 'sovr';
  }
  Object.assign(S.gev, Object.fromEntries(r.eventi.map(e => [e.id, e])));
  let h = '', d0 = inizio;
  while (iso(d0) <= ultimoG) {
    const giorni = [...Array(7)].map((_, i) => addD(iso(d0), i)), a = giorni[0], b = giorni[6], lanes = []; let barre = '';
    for (const e of r.eventi.filter(e => e.inizio <= b && e.fine >= a)) {
      const c0 = Math.max(0, giorni.indexOf(e.inizio < a ? a : e.inizio)), c1 = giorni.indexOf(e.fine > b ? b : e.fine);
      let l = 0; while ((lanes[l] ?? -1) >= c0) l++; lanes[l] = c1;
      const cls = e.gia === 'assoc' || e.gia === 'meet' ? ' assoc' : e.gia === 'sovr' ? ' ovl' : e.gia === 'mod' ? ' modif' : '', et = e.gia === 'meet' ? '<b class="okl">✓ meeting</b> ' : e.gia === 'assoc' ? '<b class="okl">✓ associata</b> ' : e.gia === 'sovr' ? '<b class="lamp">⚠ sovrapposta</b> ' : e.gia === 'mod' ? '<b class="lampo">⚠ trasferta modificata</b> ' : '';
      const ora = e.h1 ? `${esc(e.h1)}${e.h2 ? '–' + esc(e.h2) : ''} ` : '', ico = e.tipo === 'meeting' ? '🤝 ' : '', chi = (e.chi || []).length ? ' · ' + esc(e.chi.join(', ')) : '';
      barre += `<div class="bar gbar ${prov}${e.tipo === 'meeting' ? ' mmeet' : ''}${cls}${e.inizio < a ? ' cs' : ''}${e.fine > b ? ' ce' : ''}" data-act="gimp" data-g="${esc(e.id)}" style="grid-column:${c0 + 1}/${c1 + 2};grid-row:${l + 1}" title="${ico}${ora}${esc(e.titolo)}${chi} — ${esc(e.cal.join(', '))}${e.stato ? ' — stato: ' + esc(e.stato) : ''}${e.scadenza ? ' — scadenza ' + fData(e.scadenza) : ''}${e.gia === 'meet' ? ' — già importato come meeting' : e.gia === 'mod' ? ' — date cambiate rispetto alla trasferta «' + esc(e.giaNome) + '»' : e.gia === 'assoc' ? ' — associata a «' + esc(e.giaNome) + '»' : e.gia === 'sovr' ? ' — si sovrappone a «' + esc(e.cands[0] ? nomeTrasf(e.cands[0]) : '') + '»' : ''}">${et}${ico}${ora}${esc(e.titolo)}${chi}</div>`;
    }
    h += `<div class="wk" style="min-height:${Math.max(104, 36 + lanes.length * 28)}px"><div class="bg">${giorni.map((x, i) => `<div class="${pD(x).getMonth() !== m ? 'out' : ''} ${i > 4 ? 'we' : ''} ${x === oggi ? 'oggi' : ''}" style="cursor:default"><b>${pD(x).getDate()}</b></div>`).join('')}</div><div class="ov">${barre}</div></div>`;
    d0 = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + 7);
  }
  if (mo) {
    const av = [...(r.errori || []).map(x => '⚠ ' + esc(x)), !r.meetingCal ? 'I meeting non si vedono: in <a href="#/imp">Impostazioni → Motion</a> scegli il calendario Google/Outlook sincronizzato con Motion.' : '', !r.eventi.length ? 'Nessuna attività o meeting in questo periodo.' : ''].filter(Boolean);
    return `${av.length ? `<div class="warnbox">${av.join('<br>')}</div>` : ''}<div class="cal"><div class="dow">${['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'].map(x => `<div>${x}</div>`).join('')}</div>${h}</div><p class="mut small">Attività di Motion non completate (dal primo all'ultimo giorno in cui Motion le ha programmate, con chi le fa) e 🤝 meeting${r.meetingCal ? ' del calendario «' + esc(r.meetingCal) + '»' : ''} con l'orario. Clic per importare: come <b>trasferta</b> oppure, con la spunta <b>🤝 È un meeting</b>, come meeting collegato a una trasferta (i tecnici ricevono l'avviso). Motion si rilegge ogni 10 minuti circa; «↻ Aggiorna» per farlo subito. <b class="okl">✓ meeting</b> / <b class="okl">✓ associata</b> = già importato.</p>`;
  }
  const dg = r.diag || {}, riep =`Letti nel calendario: ${dg.interi ?? 0} eventi a giorno intero o su più giorni (in tutte le date), ${dg.orari ?? 0} appuntamenti orari (esclusi per riservatezza), ${r.ricorrenti_ignorati || 0} ricorrenti (ignorati).`;
  const av = [...(r.errori || []).map(x => '⚠ ' + esc(x)), !r.eventi.length ? 'Nessun evento a giorno intero in questo periodo. ' + esc(riep) : '', r.ricorrenti_ignorati && r.eventi.length ? `${r.ricorrenti_ignorati} eventi ricorrenti ignorati` : ''].filter(Boolean);
  return `${av.length ? `<div class="warnbox">${av.join('<br>')}</div>` : ''}<div class="cal"><div class="dow">${['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'].map(x => `<div>${x}</div>`).join('')}</div>${h}</div><p class="mut small">Si vedono solo eventi a giorno intero o su più giorni (gli appuntamenti orari restano privati). Gli eventi uguali in più calendari compaiono una volta sola. <b class="okl">✓ associata</b> = già abbinata a una trasferta Nova · <b class="lampo">⚠ trasferta modificata</b> = abbinata ma le date dell'evento sono cambiate: allinea Nova o segna come ok · grigio con <b class="lamp">⚠ sovrapposta</b> = c'è già qualcosa di simile in Nova: aprilo per abbinarla o importarla comunque.<br>${esc(riep)}</p>`;
}

// ---------- meeting (v37): importazione con spunta «È un meeting» e scheda del meeting ----------
// finestra d'importazione di un evento esterno: la spunta passa da «nuova trasferta» a «meeting collegato a una trasferta»
function modalImp(e, html) {
  const def = !!(e.h1 || e.tipo === 'meeting'), i = html.indexOf('</h2>') + 5;          // appuntamenti con orario: proposti già come meeting
  modal(`${html.slice(0, i)}<label class="row mtog"><input type="checkbox" id="g_meet" data-act="gmeettog"${def ? ' checked' : ''}> 🤝 <b>È un meeting</b> <span class="mut small">— lo colleghi a una trasferta invece di crearne una nuova</span></label>
    <div id="g_tr"${def ? ' hidden' : ''}>${html.slice(i)}</div><div id="g_me"${def ? '' : ' hidden'}>${formMeeting(null, e)}</div>`);
}
function formMeeting(m, e) {
  const data = m ? m.data : e.inizio, dalle = m ? m.dalle : (e.h1 || '09:00'), alle = m ? m.alle : (e.h2 || ''), titolo = m ? m.titolo : e.titolo, oggi = iso(new Date());
  const dentro = t => t.inizio <= data && t.fine >= data;
  const tr = S.tr.filter(t => t.fine >= oggi || dentro(t) || (m && t.uid === m.uid)).sort((p, q) => (dentro(q) - dentro(p)) || (p.inizio < q.inizio ? -1 : 1));      // prima le trasferte che comprendono quel giorno
  const sel = m ? m.uid : (tr[0] && dentro(tr[0]) ? tr[0].uid : '');
  const opz = tr.map(t => `<option value="${esc(t.uid)}"${t.uid === sel ? ' selected' : ''}>${esc(nomeTrasf(t))} · ${fData(t.inizio).slice(0, 5)}–${fData(t.fine).slice(0, 5)} · ${(t.tecnici || []).length ? esc(t.tecnici.map(u => nomeTec(u).split(' ').pop()).join(', ')) : 'senza tecnici'}</option>`).join('');
  return `<label class="f"><span>Titolo</span><input type="text" id="m_tit" value="${esc(titolo)}"></label>
    <div style="display:grid;grid-template-columns:1.4fr 1fr 1fr;gap:10px"><label class="f"><span>Giorno</span><input type="date" id="m_data" value="${esc(data)}"></label><label class="f"><span>Dalle</span><input type="time" id="m_dalle" step="300" value="${esc(dalle)}"></label><label class="f"><span>Alle (facoltativo)</span><input type="time" id="m_alle" step="300" value="${esc(alle)}"></label></div>
    <label class="f"><span>Trasferta collegata</span><select id="m_uid">${opz}<option value=""${sel ? '' : ' selected'}>— nessuna trasferta (solo nel calendario Nova) —</option></select></label>
    <label class="row small" style="margin:-4px 0 12px"><input type="checkbox" id="m_avv" checked> Avvisa con una notifica i tecnici della trasferta${m ? ' (solo se cambiano giorno, orario, titolo o trasferta)' : ''}</label>
    <div class="mfoot">${m ? `<button class="btn red" data-act="mdel" data-m="${esc(m.id)}">Elimina</button>` : ''}<span class="sp"></span><button class="btn sec" data-act="chiudi">Annulla</button><button class="btn" data-act="msalva" data-m="${m ? esc(m.id) : ''}" data-g="${e ? esc(e.id) : ''}">${m ? 'Salva' : '🤝 Importa meeting'}</button></div>`;
}

// ---------- trasferta (crea / modifica) ----------
function bozzaDa(t, d) { return t ? { uid: t.uid, nome: t.senza_nome ? '' : t.nome, inizio: t.inizio, fine: t.fine, luogo: t.luogo || '', tecnici: [...t.tecnici], periodi: JSON.parse(JSON.stringify(t.periodi || {})), cartella: t.cartella || '', cartMod: false, mode: t.cartella ? 'resta' : 'dopo' }
  : { uid: '', nome: '', inizio: d, fine: d, luogo: '', tecnici: [], periodi: {}, cartella: '', cartMod: false, mode: 'dopo' }; }
function formTrasf(b) {
  const nuova = !b.uid;
  modal(`<h2>${nuova ? 'Nuova trasferta' : 'Trasferta'}</h2>
    <div class="grid2"><label class="f"><span>Dal</span><input type="date" id="t_i" value="${b.inizio}"></label><label class="f"><span>Al</span><input type="date" id="t_f" value="${b.fine}"></label></div>
    <div class="grid2"><label class="f"><span>Luogo</span><input type="text" id="t_l" value="${esc(b.luogo)}" placeholder="es. Lione"></label><label class="f"><span>Nome (facoltativo)</span><input type="text" id="t_n" value="${esc(b.nome)}" placeholder="es. Fosber Francia"></label></div>
    <label class="f"><span>Tecnici assegnati</span></label>
    <div class="chips" style="margin:-6px 0 14px">${S.tec.map(t => `<span class="chip${b.tecnici.includes(t.username) ? ' on' : ''}" style="--c:${colTec(t.username)}" data-act="ttog" data-u="${esc(t.username)}">${esc(t.name)}</span>`).join('') || '<span class="mut">Nessun tecnico</span>'}</div>
    ${b.tecnici.length ? `<label class="f"><span>Presenza di ciascun tecnico <small class="mut">— di partenza hanno le date della trasferta: cambia "dal" se arriva dopo e/o "al" se parte prima</small></span></label>
    <div style="margin:-6px 0 14px">${b.tecnici.map(u => { const p = (b.periodi || {})[u] || {}; return `<div class="row" style="gap:8px;margin:4px 0"><span style="width:190px;color:${colTec(u)};font-weight:600">${esc(nomeTec(u))}</span>dal <input type="date" class="pp" data-u="${esc(u)}" data-k="dal" value="${esc(p.dal || b.inizio)}"> al <input type="date" class="pp" data-u="${esc(u)}" data-k="al" value="${esc(p.al || b.fine)}"></div>`; }).join('')}</div>` : ''}
    <label class="f"><span>Cartella su OneDrive</span></label>
    <div style="margin:-6px 0 4px">
      ${!nuova && b.cartella ? `<label class="row"><input type="radio" name="cm" value="resta" ${b.mode === 'resta' ? 'checked' : ''}> Resta: <code>${esc(b.cartella)}</code></label>` : ''}
      <label class="row"><input type="radio" name="cm" value="dopo" ${b.mode === 'dopo' ? 'checked' : ''}> Da associare dopo</label>
      <label class="row"><input type="radio" name="cm" value="auto" ${b.mode === 'auto' ? 'checked' : ''}> Crea automatica: Trasferte / anno / mese / nome</label>
      <label class="row"><input type="radio" name="cm" value="scelta" ${b.mode === 'scelta' ? 'checked' : ''}> Scegli su OneDrive ${b.mode === 'scelta' && b.cartella ? `<code>${esc(b.cartella)}</code>` : ''} <button class="btn sec sm" data-act="tpick">Sfoglia…</button></label>
    </div>
    ${!nuova && b.cartella ? `<div style="margin:8px 0 0;padding:8px 10px;border:1px solid #ff4d4d55;border-radius:8px"><label class="row"><input type="checkbox" id="t_delcart"> <span>Se elimini la trasferta, <b>elimina anche la cartella su OneDrive</b> <code>${esc(b.cartella)}</code> con tutto ciò che contiene (va nel cestino di SharePoint, recuperabile per circa 93 giorni)</span></label></div>` : ''}
    <div class="mfoot">${nuova ? '' : '<button class="btn red" data-act="tdel">Elimina</button>'}<span class="sp"></span><button class="btn sec" data-act="chiudi">Annulla</button><button class="btn" data-act="tsalva">${nuova ? 'Crea trasferta' : 'Salva'}</button></div>`);
  window.BOZ = b;
  // le date dei tecnici seguono quelle della trasferta finché non le cambi a mano
  const ti = $('#t_i'), tf = $('#t_f');
  document.querySelectorAll('.pp').forEach(e => { if (e.value !== (e.dataset.k === 'dal' ? b.inizio : b.fine)) e.dataset.t = '1'; e.addEventListener('input', () => { e.dataset.t = '1'; }); });
  if (ti) ti.addEventListener('change', () => document.querySelectorAll('.pp[data-k=dal]').forEach(e => { if (!e.dataset.t) e.value = ti.value; }));
  if (tf) tf.addEventListener('change', () => document.querySelectorAll('.pp[data-k=al]').forEach(e => { if (!e.dataset.t) e.value = tf.value; }));
}
function leggiForm() {
  const b = window.BOZ; b.inizio = $('#t_i').value; b.fine = $('#t_f').value; b.luogo = $('#t_l').value.trim(); b.nome = $('#t_n').value.trim();
  b.periodi = {}; for (const e of document.querySelectorAll('.pp')) { const u = e.dataset.u; if (!e.value || e.value === (e.dataset.k === 'dal' ? b.inizio : b.fine)) continue; (b.periodi[u] = b.periodi[u] || {})[e.dataset.k] = e.value; }
  for (const u of Object.keys(b.periodi)) b.periodi[u] = { dal: b.periodi[u].dal || b.inizio, al: b.periodi[u].al || b.fine };
  const r = document.querySelector('input[name=cm]:checked'); if (r) b.mode = r.value; return b;
}
async function salvaTrasf() {
  const b = leggiForm();
  if (!b.inizio || !b.fine || b.fine < b.inizio) return toast('Controlla le date.');
  const body = { uid: b.uid, nome: b.nome, inizio: b.inizio, fine: b.fine, luogo: b.luogo, tecnici: b.tecnici, periodi: b.periodi || {} };
  if (b.mode === 'auto') body.cartella = 'auto'; else if (b.mode === 'dopo') body.cartella = b.uid && b.cartella ? undefined : ''; else if (b.mode === 'scelta') { if (!b.cartella) return toast('Scegli la cartella.'); body.cartella = b.cartella; }
  if (b.mode === 'dopo' && b.uid && b.cartella) body.cartella = '';   // tolgo l'associazione solo se l'hai chiesto
  try { const rs = await aj('/api/assegna', { json: body }); chiudi(); await carica(); route(); const cf = conflitti().filter(c => c.a.uid === rs.uid || c.b.uid === rs.uid); toast(cf.length ? '⚠ Trasferta salvata, ma c\'è una sovrapposizione: ' + cf.map(c => nomeTec(c.u)).join(', ') + ' (lampeggia nel calendario). Puoi lasciare così.' : 'Trasferta salvata: i tecnici sono già aggiornati.', cf.length ? 7000 : undefined); } catch (e) { toast(e.message, 5000); }
}

// ---------- selettore cartelle OneDrive ----------
async function sceglieCartella({ base = '', titolo = 'Scegli la cartella', minDepth = 1, daDove, ritorna }) {
  let p = base || (daDove || '');
  const mostra = async () => {
    let items = [], err = '';
    try { items = (await aj('/api/list?path=' + encodeURIComponent(p))).items.filter(i => i.dir); } catch (e) { if (p !== base) { p = base; return mostra(); } err = e.message; }
    const parti = p.split('/').filter(Boolean), bparti = base.split('/').filter(Boolean);
    modal(`<h2>${esc(titolo)}</h2><div class="crumb">${bparti.length ? '' : '<a data-pk="">OneDrive</a>'}${parti.map((s, i) => (i >= bparti.length - 1 ? `${i || !bparti.length ? '<span class="mut">/</span>' : ''}<a data-pk="${esc(parti.slice(0, i + 1).join('/'))}">${esc(s)}</a>` : '')).join('')}</div>
      ${err ? `<div class="err">${esc(err)}</div>` : ''}<div class="fl" style="max-height:340px;overflow:auto;border:1px solid var(--line);border-radius:8px">${items.map(i => `<a class="it" data-pk="${esc((p ? p + '/' : '') + i.name)}">📁 ${esc(i.name)}</a>`).join('') || '<div class="mut" style="padding:14px">Nessuna sottocartella.</div>'}</div>
      <div class="mfoot"><button class="btn sec" data-pknew>+ Nuova cartella</button><span class="sp"></span><button class="btn sec" data-pkno>Annulla</button><button class="btn" data-pkok ${parti.length < minDepth ? 'disabled' : ''}>Scegli questa: ${esc(parti.slice(-1)[0] || '…')}</button></div>`);
    $('#mbox').querySelectorAll('[data-pk]').forEach(a => a.onclick = () => { p = a.dataset.pk; mostra(); });
    $('#mbox').querySelector('[data-pkno]').onclick = () => ritorna(null);
    $('#mbox').querySelector('[data-pkok]').onclick = () => ritorna(p);
    $('#mbox').querySelector('[data-pknew]').onclick = async () => {
      const n = prompt('Nome della nuova cartella:'); if (!n || !n.trim() || !parti.length) return toast(parti.length ? '' : 'Entra prima in una cartella.');
      try { await api('/api/mkdir?path=' + encodeURIComponent(p + '/' + n.trim()), { method: 'POST' }); p = p + '/' + n.trim(); mostra(); } catch (e) { toast(e.message, 5000); }
    };
  };
  mostra();
}

// ---------- pagina trasferte ----------
async function pTrasf() {
  intest('Trasferte', '<button class="btn" data-act="tnuova">+ Nuova trasferta</button>');
  const l = [...S.tr].sort((a, b) => a.inizio < b.inizio ? 1 : -1);
  $('#view').innerHTML = `<div class="card"><table><tr><th>Periodo</th><th>Trasferta</th><th>Luogo</th><th>Tecnici</th><th>Cartella</th></tr>
    ${l.map(t => `<tr class="cl" data-act="tapri" data-u="${esc(t.uid)}"><td>${fData(t.inizio)} → ${fData(t.fine)}</td><td><b>${esc(nomeTrasf(t))}</b></td><td>${esc(t.luogo || '')}</td>
      <td>${t.tecnici.map(u => `<span class="pill" style="background:${colTec(u)};color:#fff">${esc(nomeTec(u))}${testoPer(t, u)}</span>`).join(' ') || '<span class="mut">—</span>'}</td>
      <td>${t.cartella ? `<span class="small">${esc(t.cartella.replace(/^Trasferte\//, ''))}</span>` : '<span class="pill w">⚠ cartella non associata</span>'}${warnDoc(t)}${warnOre(t)}${warnChi(t)}</td></tr>`).join('') || '<tr><td colspan=5 class="mut">Nessuna trasferta.</td></tr>'}</table></div>`;
}

// ---------- file: apri / scarica / copie ----------
const blobDi = async p => (await api('/api/file?path=' + encodeURIComponent(p), { timeout: 120000 })).blob();
async function apriFile(p, n) { const b = await blobDi(p); const t = /\.pdf$/i.test(n) ? 'application/pdf' : b.type; window.open(URL.createObjectURL(new Blob([b], { type: t })), '_blank'); }
async function scaricaFile(p, n) { const b = await blobDi(p), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = n; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
async function copiaOD(p) { const r = await aj('/api/copia', { json: { path: p } }); toast('Copia su OneDrive: ' + r.saved, 5000); }
// cartella del PC (File System Access API: Chrome / Edge)
const idb = () => new Promise((ok, ko) => { const r = indexedDB.open('nova-gest', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => ok(r.result); r.onerror = ko; });
const idbGet = async k => { const d = await idb(); return new Promise(ok => { const q = d.transaction('k').objectStore('k').get(k); q.onsuccess = () => ok(q.result); q.onerror = () => ok(null); }); };
const idbSet = async (k, v) => { const d = await idb(); return new Promise(ok => { const t = d.transaction('k', 'readwrite'); v ? t.objectStore('k').put(v, k) : t.objectStore('k').delete(k); t.oncomplete = ok; }); };
async function copiaPC(p, n) {
  const dir = await idbGet('dir');
  if (!dir) { toast('Cartella del PC non impostata: la scegli in Impostazioni. Scarico il file normalmente.', 5000); return scaricaFile(p, n); }
  if ((await dir.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await dir.requestPermission({ mode: 'readwrite' })) !== 'granted') return toast('Permesso negato sulla cartella del PC.');
  const b = await blobDi(p); let nome = n, i = 1;
  for (;;) { try { await dir.getFileHandle(nome); const m = /^(.*?)(\.[^.]+)?$/.exec(n); nome = `${m[1]} (${++i})${m[2] || ''}`; } catch { break; } }
  const w = await (await dir.getFileHandle(nome, { create: true })).createWritable(); await w.write(b); await w.close();
  toast(`Copia sul PC: ${dir.name}/${nome}`, 5000);
}
const bottoniFile = (p, n) => `<button class="btn sec sm" data-act="fapri" data-p="${esc(p)}" data-n="${esc(n)}">Apri</button> <button class="btn sec sm" data-act="fscarica" data-p="${esc(p)}" data-n="${esc(n)}">Scarica</button> <button class="btn sm" data-act="fcod" data-p="${esc(p)}" title="Copia nella cartella OneDrive impostata">⧉ OneDrive</button> <button class="btn sm" data-act="fcpc" data-p="${esc(p)}" data-n="${esc(n)}" title="Copia nella cartella del PC impostata">⧉ PC</button>`;

// ---------- tecnici ----------
async function pTec() {
  intest('Tecnici', '<button class="btn" data-act="tecnuovo">+ Nuovo tecnico</button>');
  if (!S.tecSel && S.tec.length) S.tecSel = S.tec[0].username;
  const t = S.tec.find(x => x.username === S.tecSel);
  $('#view').innerHTML = `<div class="split"><div class="card lst" style="padding:0">${S.tec.map(x => `<a class="${x.username === S.tecSel ? 'on' : ''}" data-act="tecsel" data-u="${esc(x.username)}"><i class="dot" style="background:${colTec(x.username)}"></i><span style="flex:1">${esc(x.name)}</span>${oraHtml(x, true)}${x.notifiche ? '' : '<span class="pill w" title="Nessun telefono con notifiche attive">🔕</span>'}</a>`).join('') || '<div class="mut" style="padding:14px">Nessun tecnico. Usa “+ Nuovo tecnico”.</div>'}</div>
    <div id="scheda">${t ? '' : ''}</div></div>`;
  if (t) await scheda(t);
}
async function scheda(t) {
  const el = $('#scheda');
  el.innerHTML = `<div class="card"><div class="row"><i class="dot" style="background:${colTec(t.username)};width:22px;height:22px"></i><div class="sp"><h3 style="margin:0">${esc(t.name)}</h3><span class="mut small">utente <b>${esc(t.username)}</b> · ${t.notifiche ? `🔔 ${t.notifiche} telefon${t.notifiche > 1 ? 'i' : 'o'} con notifiche` : '🔕 notifiche non attive'}${t.admin ? ' · amministratore' : ''}</span><br>${oraHtml(t)}</div>
    <button class="btn sec sm" data-act="tecpin" data-u="${esc(t.username)}">Nuovo PIN</button>${t.admin ? '' : `<button class="btn sec sm" data-act="tecrim" data-u="${esc(t.username)}">Rimuovi</button>`}</div></div>
    <div class="tabs">${[['rapporti', 'Rapporti mensili'], ['generale', 'Report generale'], ['saldi', 'Ferie e permessi'], ['trasf', 'Trasferte'], ['doc', 'Documenti']].map(([k, n]) => `<a class="${S.tab === k ? 'on' : ''}" data-act="tab" data-k="${k}">${n}</a>`).join('')}</div><div id="tabc"><div class="mut">Carico…</div></div>`;
  const c = $('#tabc');
  if (S.tab === 'doc') {
    let it = [], er = '';
    try { it = (await aj('/api/documenti?u=' + encodeURIComponent(t.username))).items || []; } catch (e) { er = e.message; }
    c.innerHTML = `<div class="card"><h3 style="margin-top:0">🪪 Documenti di ${esc(t.name)}</h3>${er ? `<div class="mut">⚠ ${esc(er)}</div>` : it.length ? `<table><tr><th>Documento</th><th>Caricato il</th><th></th></tr>${it.map(i => `<tr><td>${esc(i.name.replace(/\.[^.]+$/, '').replace(/_/g, ' '))}</td><td>${new Date(i.mtime * 1000).toLocaleDateString('it-IT')}</td><td><button class="btn sec sm" data-act="docapri" data-p="${esc(t.cartella + '/Documenti/' + i.name)}" data-n="${esc(i.name)}">Apri</button> <button class="btn sec sm" data-act="docscarica" data-p="${esc(t.cartella + '/Documenti/' + i.name)}" data-n="${esc(i.name)}">Scarica</button></td></tr>`).join('')}</table>` : '<div class="mut">Nessun documento caricato dal tecnico.</div>'}
      <div class="mut small" style="margin-top:10px">Visibili solo a titolare e amministratori. Ogni apertura viene registrata nel registro accessi.</div></div>
    <div class="card"><h3 style="margin-top:0">📨 Richiedi un documento a ${esc(t.name)}</h3>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:end">
        <label>Documento<select id="rqdoc"><option value="passaporto">Passaporto</option><option value="carta_identita">Carta d'identità</option><option value="altro">Altro…</option></select></label>
        <label>Se «Altro», quale<input type="text" id="rqnome" maxlength="40" placeholder="es. patente, visto"></label>
        <label>Pagine<select id="rqlati"><option value="fb">Fronte e retro</option><option value="1">Una pagina</option></select></label>
        <label style="flex:1;min-width:200px">Nota (facoltativa)<input type="text" id="rqnota" maxlength="200"></label>
        <button class="btn" data-act="ricinvia" data-u="${esc(t.username)}">Invia richiesta</button></div>
      <div class="mut small" style="margin-top:8px">Il tecnico riceve una notifica e nella sua app un avviso fisso che sparisce solo quando carica il documento.</div>
      ${(S.ric || []).filter(r => r.u === t.username).map(r => `<div style="margin-top:8px">${r.stato === 'aperta' ? '⏳' : '✅'} <b>${esc(r.label)}</b>${r.lati === 'fb' ? ' (fronte e retro)' : ''} · ${r.stato === 'aperta' ? 'chiesto il ' + new Date(r.ts).toLocaleDateString('it-IT') + ', ancora da caricare <button class="btn sec sm" data-act="ricann" data-id="' + esc(r.id) + '">Annulla</button>' : 'caricato il ' + new Date(r.ts_ev).toLocaleDateString('it-IT')}</div>`).join('')}</div>`;
    return;
  }
  if (S.tab === 'trasf') {
    const l = S.tr.filter(x => x.tecnici.includes(t.username)).sort((a, b) => a.inizio < b.inizio ? 1 : -1);
    c.innerHTML = `<div class="card"><table><tr><th>Periodo</th><th>Trasferta</th><th>Luogo</th><th>Cartella OneDrive</th></tr>${l.map(x => `<tr><td>${fData(x.inizio)} → ${fData(x.fine)}</td><td>${esc(nomeTrasf(x))}</td><td>${esc(x.luogo || '')}</td><td>${x.cartella ? `<button class="btn sec sm" data-act="vaicart" data-p="${esc(x.cartella)}">Apri cartella</button>` : '<span class="pill w">⚠ cartella non associata</span>'}</td></tr>`).join('') || '<tr><td colspan=4 class="mut">Nessuna trasferta assegnata.</td></tr>'}</table></div>`;
    return;
  }
  const dati = await rapportiTec(t);
  if (dati.err && S.tab === 'saldi') dati.mesi = [], dati.err = '';
  if (dati.err) { c.innerHTML = `<div class="card err">${esc(dati.err)}</div>`; return; }
  if (S.tab === 'rapporti') {
    c.innerHTML = dati.mesi.length ? dati.mesi.map(m => `<div class="card"><div class="row"><h3 style="margin:0" class="sp">${MESI[+m.k.slice(5) - 1]} ${m.k.slice(0, 4)} ${m.pdf ? '<span class="pill g">inviato</span>' : '<span class="pill w">in compilazione</span>'}</h3>${m.pdf ? bottoniFile(m.pdf.path, m.pdf.name) : ''}</div>
      <div class="row" style="gap:8px;margin-top:10px;justify-content:flex-end">${m.pdf ? `<button class="btn sec sm" data-act="oreriapri" data-u="${esc(t.username)}" data-m="${m.k}" title="Il tecnico può correggere le ore e inviare di nuovo il rapporto">↩ Riapri compilazione</button>` : ''}<button class="btn sec sm" data-act="oreazzera" data-u="${esc(t.username)}" data-m="${m.k}" title="Cancella il mese: il tecnico riparte da zero">🗑 Azzera mese</button></div>
      ${m.sum ? `<div class="kpi" style="margin:12px 0 0"><div><b>${m.sum.gg.lavoro + m.sum.gg.viaggio}</b><span>giornate (${fh(m.sum.lav)} h)</span></div><div><b>${m.sum.gg.lavoro}</b><span>giornate di lavoro</span></div><div><b>${m.sum.gg.viaggio}</b><span>giornate di viaggio</span></div>${Object.entries(m.sum.gg.luoghi).map(([l, v]) => `<div><b>${v.lavoro + v.viaggio}</b><span>${esc(l)}<br>lav. ${v.lavoro} · viag. ${v.viaggio}</span></div>`).join('')}</div>` : '<div class="mut small">Dati non disponibili.</div>'}</div>`).join('') : '<div class="card mut">Nessun rapporto presente per questo tecnico.</div>';
    return;
  }
  if (S.tab === 'saldi') {
    let sa = {}; try { sa = (await aj('/api/saldi')).saldi[t.username] || null; } catch (e) { c.innerHTML = `<div class="card err">${esc(e.message)}</div>`; return; }
    const oggiM = iso(new Date()).slice(0, 7), dal = sa ? sa.dal : oggiM;
    const inv = dati.mesi.filter(m => m.pdf && m.sum && m.k >= dal).sort((a, b) => a.k < b.k ? -1 : 1), att = dati.mesi.filter(m => !m.pdf && m.sum && m.k >= dal);
    const usa = (m, v) => (m.sum.altre[v] || 0), uF = inv.reduce((a, m) => a + usa(m, 'Ferie'), 0), uP = inv.reduce((a, m) => a + usa(m, 'Hr di permesso'), 0);
    const aF = att.reduce((a, m) => a + usa(m, 'Ferie'), 0), aP = att.reduce((a, m) => a + usa(m, 'Hr di permesso'), 0);
    const kp = (tit, ini, us, att0) => { const res = ini - us; return `<div class="card" style="flex:1;margin:0"><h3>${tit}</h3><div class="kpi" style="margin:0"><div><b style="color:${res < 0 ? 'var(--rosso)' : 'var(--vd)'}">${fh(res)} h</b><span>residuo attuale · ${fh(res / 8)} gg</span></div><div><b>${fh(ini)} h</b><span>di partenza</span></div><div><b>${fh(us)} h</b><span>già scalate</span></div></div>${att0 ? `<p class="mut small" style="margin:8px 0 0">In compilazione (non ancora scalate): ${fh(att0)} h</p>` : ''}</div>`; };
    c.innerHTML = `${sa ? `<div class="row" style="align-items:stretch;gap:16px;margin-bottom:16px">${kp('🏖 Ferie', sa.ferie, uF, aF)}${kp('⏱ Permessi (Hr di permesso)', sa.permessi, uP, aP)}</div>
      <div class="card"><h3>Come sono state scalate</h3><table><tr><th>Mese</th><th>Ferie (h)</th><th>Permessi (h)</th></tr>${inv.map(m => `<tr><td>${MESI[+m.k.slice(5) - 1]} ${m.k.slice(0, 4)}</td><td>${fh(usa(m, 'Ferie'))}</td><td>${fh(usa(m, 'Hr di permesso'))}</td></tr>`).join('') || '<tr><td colspan=3 class="mut">Nessun rapporto inviato dal mese di partenza.</td></tr>'}</table></div>` : '<div class="warnbox">Saldi non ancora impostati per questo tecnico.</div>'}
      <div class="card"><h3>${sa ? 'Aggiorna i saldi' : 'Imposta i saldi'}</h3><p class="mut small">Scrivi le ore residue a inizio del mese indicato: da quel mese in poi le ferie e i permessi segnalati nei rapporti <b>inviati</b> vengono scalati da soli. Per correggere il saldo (es. nuovo anno) inserisci i nuovi valori e il mese da cui valgono.</p>
        <div class="grid2" style="grid-template-columns:1fr 1fr 1fr"><label class="f"><span>Ferie residue (ore)</span><input type="text" id="s_f" inputmode="decimal" value="${sa ? fh(sa.ferie) : ''}" placeholder="es. 120"></label><label class="f"><span>Permessi residui (ore)</span><input type="text" id="s_p" inputmode="decimal" value="${sa ? fh(sa.permessi) : ''}" placeholder="es. 40"></label>
        <label class="f"><span>Valgono dal mese</span><input type="month" id="s_d" value="${dal}" style="width:100%"></label></div>
        <button class="btn" data-act="salvasaldi" data-u="${esc(t.username)}">Salva i saldi</button> <span class="mut small">1 giornata = 8 ore</span></div>`;
    return;
  }
  // generale
  const anni = [...new Set(dati.mesi.filter(m => m.pdf && m.sum).map(m => m.k.slice(0, 4)))].sort().reverse(), anno = S.anno && anni.includes(S.anno) ? S.anno : '';
  const ms = dati.mesi.filter(m => m.pdf && m.sum && (!anno || m.k.startsWith(anno)));
  const lu = {}, altre = {}; let tot = 0;
  for (const m of ms) { for (const [l, v] of Object.entries(m.sum.gg.luoghi)) { lu[l] = lu[l] || { lavoro: 0, viaggio: 0 }; lu[l].lavoro += v.lavoro; lu[l].viaggio += v.viaggio; } for (const [v, h] of Object.entries(m.sum.altre)) altre[v] = (altre[v] || 0) + h; tot += m.sum.tot; }
  const ordine = ['Ufficio', 'Trasferta Italia', 'Trasferta EU', 'Trasferta Extra EU'], chiavi = [...ordine.filter(k => lu[k]), ...Object.keys(lu).filter(k => !ordine.includes(k))];
  const max = Math.max(1, ...chiavi.map(k => lu[k].lavoro + lu[k].viaggio));
  const lavOre = chiavi.reduce((a, k) => a + lu[k].lavoro, 0), viaOre = chiavi.reduce((a, k) => a + lu[k].viaggio, 0), assOre = Object.values(altre).reduce((a, b) => a + b, 0);
  c.innerHTML = `<div class="card"><div class="row"><h3 class="sp" style="margin:0">Report generale — ${esc(t.name)}</h3><select data-act="anno" style="width:auto"><option value="">Tutti gli anni</option>${anni.map(a => `<option${a === anno ? ' selected' : ''}>${a}</option>`).join('')}</select></div>
    <p class="mut small">Somma dei rapporti mensili inviati su OneDrive (${ms.length} mes${ms.length === 1 ? 'e' : 'i'}). Lavoro e viaggio a giornate intere (1 giorno impegnato = 1 giornata, qualunque sia il numero di ore); assenze: 8 ore = 1 giornata.${dati.mesi.some(m => !m.pdf) ? ' I mesi ancora in compilazione non sono inclusi.' : ''}</p>
    <div class="kpi"><div><b>${lavOre}</b><span>giornate di lavoro</span></div><div><b>${viaOre}</b><span>giornate di viaggio</span></div><div><b>${fh(assOre / 8)}</b><span>assenze (ferie, permessi…)</span></div><div><b>${fh(lavOre + viaOre + assOre / 8)}</b><span>giornate totali</span></div></div>
    <table><tr><th>Destinazione</th><th>Lavoro (gg)</th><th>Viaggio (gg)</th><th>Totale (gg)</th></tr>${chiavi.map(k => `<tr><td><b>${esc(k)}</b></td><td>${lu[k].lavoro}</td><td>${lu[k].viaggio}</td><td><b>${lu[k].lavoro + lu[k].viaggio}</b></td></tr>`).join('') || '<tr><td colspan=4 class="mut">Nessun dato.</td></tr>'}</table>
    <div class="bars" style="margin-top:14px"><div class="r" style="font-size:12px"><span></span><i style="width:14px;height:10px"></i>&nbsp;lavoro&nbsp;&nbsp;<i class="v" style="width:14px;height:10px"></i>&nbsp;viaggio</div>${chiavi.map(k => `<div class="r"><span>${esc(k)}</span><i style="width:${Math.round(lu[k].lavoro / max * 340)}px"></i><i class="v" style="width:${Math.round(lu[k].viaggio / max * 340)}px"></i><b>${lu[k].lavoro} + ${lu[k].viaggio} gg</b></div>`).join('')}</div>
    ${Object.keys(altre).length ? `<h3 style="margin-top:18px">Assenze</h3><table>${Object.entries(altre).map(([v, h]) => `<tr><td>${esc(v)}</td><td>${fh(h)} h · ${fh(h / 8)} gg</td></tr>`).join('')}</table>` : ''}</div>`;
}
// Giornate FORFETTARIE: ogni giorno con Lavoro o Viaggio conta 1, qualunque sia il numero di ore.
// Se nello stesso giorno ci sono sia Lavoro sia Viaggio (raro) conta come Lavoro; con più destinazioni vince quella con più ore.
function giornateForf(righe) {
  const gg = {}; for (const r of righe) { const h = Number(r.ore); if (!(h > 0) || !r.data) continue; let v = r.voce, l = r.luogo || ''; if (v === 'Ufficio') { v = 'Lavoro'; l = 'Ufficio'; } if ((v !== 'Lavoro' && v !== 'Viaggio') || !l) continue; const g = gg[r.data] = gg[r.data] || { Lavoro: {}, Viaggio: {} }; g[v][l] = (g[v][l] || 0) + h; }
  const out = { lavoro: 0, viaggio: 0, luoghi: {} };
  for (const g of Object.values(gg)) { const v = Object.keys(g.Lavoro).length ? 'Lavoro' : 'Viaggio', ls = Object.entries(g[v]).sort((a, b) => b[1] - a[1]), l = ls[0][0]; out.luoghi[l] = out.luoghi[l] || { lavoro: 0, viaggio: 0 }; out.luoghi[l][v === 'Lavoro' ? 'lavoro' : 'viaggio']++; out[v === 'Lavoro' ? 'lavoro' : 'viaggio']++; }
  return out;
}
// PDF mensili: Report Mensili/<AAAA-MM Mese>/Ore_<Nome>_<Mese>_<anno>.pdf (+ vecchia posizione Tecnici/<Nome>/Ore mensili)
async function pdfMensili(t, vecchi) {
  const pre = 'Ore_' + String(t.name).replace(/[\\/:*?"<>|]/g, '_').trim().replace(/ /g, '_') + '_', out = vecchi.slice();
  let mesi = []; try { mesi = ((await aj('/api/list?path=' + encodeURIComponent('Report Mensili'))).items || []).filter(i => i.dir); } catch {}
  const liste = await Promise.all(mesi.map(async m => { try { return ((await aj('/api/list?path=' + encodeURIComponent('Report Mensili/' + m.name))).items || []).map(i => ({ ...i, path: 'Report Mensili/' + m.name + '/' + i.name })); } catch { return []; } }));
  for (const l of liste) for (const i of l) if (!i.dir && i.name.startsWith(pre)) out.push(i);
  return out;
}
const sumLV = sm => { let lavoro = 0, viaggio = 0; for (const v of Object.values(sm.luoghiV)) { lavoro += v.lavoro; viaggio += v.viaggio; } return { lavoro, viaggio }; };
const CACHE_RAPP = {};
async function rapportiTec(t) {
  const dir = t.cartella + '/Ore mensili';
  if (CACHE_RAPP[t.username] && Date.now() - CACHE_RAPP[t.username].ts < 60000) return CACHE_RAPP[t.username].v;
  let items; try { items = (await aj('/api/list?path=' + encodeURIComponent(dir))).items; } catch (e) { return { err: /inesistente|404/.test(e.message) ? 'Nessun rapporto: il tecnico non ha ancora inviato nulla.' : e.message }; }
  const MI = MESI.map(x => x.toLowerCase()), pdf = {}, js = new Set();
  const pdfTutti = await pdfMensili(t, items.filter(i => !i.dir && /\.pdf$/i.test(i.name)).map(i => ({ ...i, path: dir + '/' + i.name })));
  for (const i of [...items.filter(i => !i.dir && !/\.pdf$/i.test(i.name)), ...pdfTutti]) { if (i.dir) continue; const m = /^Ore_.*_([A-Za-zàèéìòù]+)_(\d{4})\.pdf$/i.exec(i.name); if (m) { const k = MI.indexOf(m[1].toLowerCase()); if (k >= 0) { const key = m[2] + '-' + pad(k + 1); if (!pdf[key] || i.mtime > pdf[key].mtime) pdf[key] = i; } continue; } const d = /^Ore_(\d{4}-\d{2})\.json$/.exec(i.name); if (d) js.add(d[1]); }
  const chiavi = [...new Set([...Object.keys(pdf), ...js])].sort().reverse();
  const mesi = await Promise.all(chiavi.map(async k => {
    let sum = null;
    if (js.has(k)) try {
      const d = await (await api('/api/file?path=' + encodeURIComponent(dir + '/Ore_' + k + '.json'))).json();
      sum = { tot: 0, lav: 0, luoghi: {}, luoghiV: {}, altre: {}, gg: giornateForf(d.righe || []) };
      for (const r of d.righe || []) {
        const h = Number(r.ore); if (!(h > 0)) continue; let v = r.voce, l = r.luogo || ''; if (v === 'Ufficio') { v = 'Lavoro'; l = 'Ufficio'; }
        sum.tot += h;
        if ((v === 'Lavoro' || v === 'Viaggio') && l) { sum.lav += h; sum.luoghi[l] = (sum.luoghi[l] || 0) + h; sum.luoghiV[l] = sum.luoghiV[l] || { lavoro: 0, viaggio: 0 }; sum.luoghiV[l][v === 'Lavoro' ? 'lavoro' : 'viaggio'] += h; }
        else if (v !== 'Lavoro' && v !== 'Viaggio') sum.altre[v] = (sum.altre[v] || 0) + h;
      }
    } catch {}
    return { k, pdf: pdf[k] || null, sum };
  }));
  const v = { dir, mesi }; CACHE_RAPP[t.username] = { ts: Date.now(), v }; return v;
}

// ---------- archivio ----------
async function pArch() {
  intest('Archivio OneDrive', `<input type="text" id="aq" placeholder="Cerca file…" value="${esc(S.archQ)}" style="width:240px"><button class="btn sec" data-act="acerca">Cerca</button>`);
  const p = S.arch; let items = [], err = '';
  try { items = S.archQ ? (await aj('/api/search?path=' + encodeURIComponent(p) + '&q=' + encodeURIComponent(S.archQ))).items : (await aj('/api/list?path=' + encodeURIComponent(p))).items; } catch (e) { err = e.message; }
  const parti = p.split('/').filter(Boolean);
  $('#view').innerHTML = `<div class="card"><div class="crumb"><a data-act="agoto" data-p="">OneDrive</a>${parti.map((s, i) => `<span class="mut">/</span><a data-act="agoto" data-p="${esc(parti.slice(0, i + 1).join('/'))}">${esc(s)}</a>`).join('')}
    <span class="sp"></span>${parti.length ? '<button class="btn sec sm" data-act="anew">+ Cartella</button> <label class="btn sec sm" style="margin:0">⬆ Carica<input type="file" id="aup" multiple hidden></label>' : ''}</div>
    ${S.archQ ? `<div class="warnbox">Risultati per “${esc(S.archQ)}” <a data-act="acerca0" style="cursor:pointer;color:var(--acc)">— chiudi ricerca</a></div>` : ''}${err ? `<div class="err">${esc(err)}</div>` : ''}
    <table>${items.map(i => { const pp = i.path || ((p ? p + '/' : '') + i.name); return `<tr><td>${i.dir ? `<a class="cl" style="cursor:pointer" data-act="agoto" data-p="${esc(pp)}">📁 <b>${esc(i.name)}</b></a>` : '📄 ' + esc(i.name)}</td><td class="mut small">${i.dir ? '' : dimen(i.size)}</td><td class="mut small">${i.mtime ? new Date(i.mtime * 1000).toLocaleDateString('it-IT') : ''}</td><td style="text-align:right">${i.dir ? '' : bottoniFile(pp, i.name)}</td></tr>`; }).join('') || '<tr><td class="mut">Cartella vuota.</td></tr>'}</table></div>`;
  const up = $('#aup'); if (up) up.onchange = async () => { for (const f of up.files) { try { await api('/api/upload?path=' + encodeURIComponent(p) + '&name=' + encodeURIComponent(f.name), { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream' }, timeout: 120000 }); toast('Caricato ' + f.name); } catch (e) { toast(e.message, 5000); } } pArch(); };
  const q = $('#aq'); if (q) q.addEventListener('keydown', e => { if (e.key === 'Enter') azioni.acerca(); });
}

// ---------- impostazioni ----------
// ---------- registro accessi ----------
const dispositivo = ua => /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'PC Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : (ua ? 'altro' : '');
async function pLog() {
  intest('Registro accessi');
  const j = await aj('/api/log?n=500'), f = S.logf || 'tutti', u = S.logu || '';
  const utenti = [...new Set(j.log.map(e => e.user).filter(Boolean))].sort();
  const l = j.log.filter(e => (f === 'tutti' || !e.ok) && (!u || e.user === u));
  const nStr = j.log.filter(e => !e.ok && Date.now() - e.t < 86400000).length;
  const fd = t => { const d = new Date(t); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  $('#view').innerHTML = `<div class="card"><div class="row" style="gap:10px;flex-wrap:wrap">
      <div class="sp"><b>Chi è entrato e quando</b><br><span class="mut small">Ultimi ${j.log.length} eventi · ${nStr ? `<span class="pill w">${nStr} anomalie nelle ultime 24 ore</span>` : 'nessuna anomalia nelle ultime 24 ore'}</span></div>
      <select id="logf"><option value="tutti"${f === 'tutti' ? ' selected' : ''}>Tutti gli eventi</option><option value="ko"${f === 'ko' ? ' selected' : ''}>Solo anomalie (PIN errati, blocchi)</option></select>
      <select id="logu"><option value="">Tutti gli utenti</option>${utenti.map(x => `<option${x === u ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
      <button class="btn sec sm" data-act="logrel">🔄 Aggiorna</button></div></div>
    <div class="card"><table><tr><th>Quando</th><th>Utente</th><th>Evento</th><th>Dispositivo</th><th>Indirizzo</th></tr>
    ${l.map(e => `<tr${e.ok ? '' : ' style="background:rgba(220,60,60,.12)"'}><td>${fd(e.t)}</td><td>${esc(e.user || '—')}</td><td>${e.ok ? '' : '⚠️ '}${esc(e.ev)}</td><td>${esc(dispositivo(e.ua))}</td><td class="mut small">${esc(e.ip || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="mut">Nessun evento.</td></tr>'}</table></div>`;
  $('#logf').onchange = ev => { S.logf = ev.target.value; pLog(); };
  $('#logu').onchange = ev => { S.logu = ev.target.value; pLog(); };
}
async function pImp() {
  intest('Impostazioni');
  let c = {}, ping = {}; try { c = await aj('/api/config'); } catch {} try { ping = await aj('/api/ping'); } catch {}
  const dir = await idbGet('dir').catch(() => null); let gc = [], mc = {}; try { gc = (await aj('/api/gcal/config')).cal; } catch {} try { mc = await aj('/api/motion/config'); } catch {}
  $('#view').innerHTML = `<div class="card"><h3>📁 Copie dei rapporti</h3><p class="mut small">I tasti “⧉ OneDrive” e “⧉ PC” nelle schede dei tecnici e nell'archivio copiano il file qui.</p>
    <div class="row" style="margin-bottom:10px"><div class="sp"><b>Cartella OneDrive:</b> ${c.copia_dest ? `<code>${esc(c.copia_dest)}</code>` : '<span class="pill w">non impostata</span>'}</div><button class="btn sec sm" data-act="idest">Scegli…</button>${c.copia_dest ? '<button class="btn sec sm" data-act="idestx">Togli</button>' : ''}</div>
    <div class="row"><div class="sp"><b>Cartella del PC:</b> ${dir ? `<code>${esc(dir.name)}</code>` : '<span class="pill w">non impostata</span>'} ${window.showDirectoryPicker ? '' : '<span class="mut small">(serve Chrome o Edge)</span>'}</div><button class="btn sec sm" data-act="ipc" ${window.showDirectoryPicker ? '' : 'disabled'}>Scegli…</button>${dir ? '<button class="btn sec sm" data-act="ipcx">Togli</button>' : ''}</div></div>
    <div class="card"><h3>📱 App tecnici</h3><p class="mut small">Indirizzo dell'app dei tecnici, scritto nel file di accesso che consegni a ogni nuovo tecnico.</p><div class="row"><input type="text" id="i_lat" value="${esc(c.url_app_tecnici || '')}" placeholder="https://francescooddi.github.io/nova-tecnico/"><button class="btn" data-act="ilat">Salva</button></div></div>
    <div class="card"><div class="row"><h3 class="sp" style="margin:0">🗓 Calendari esterni: Google e Outlook</h3><button class="btn" data-act="gcnuovo" title="Collega un calendario">＋ Aggiungi calendario</button></div>
      <p class="mut small">Puoi collegare <b>quanti calendari vuoi</b> (fino a 12), anche più calendari — Google e Outlook — per lo stesso tecnico. Nova li legge in <b>sola lettura</b> (non scrive mai su Google né su Outlook) e riconosce da solo se l'indirizzo è di Google o di Outlook. Per ogni calendario puoi scegliere il tecnico a cui appartiene: le trasferte importate da quel calendario vengono <b>assegnate in automatico a quel tecnico</b> (poi le modifichi come sempre). Con “nessuno” l'evento si importa senza tecnici. L'indirizzo segreto resta nel server e non viene più mostrato.</p>
      ${gc.map(c => `<div class="row" style="margin:8px 0;gap:10px"><div class="sp">✅ <b>${esc(c.nome)}</b> <span class="pill ${c.prov === 'outlook' ? 'w' : 'g'}">${c.prov === 'outlook' ? 'Outlook' : 'Google'}</span></div><select data-act="gcset" data-i="${esc(c.id)}" style="max-width:230px"><option value="">Nessun tecnico</option>${S.tec.map(t => `<option value="${esc(t.username)}"${c.tecnico === t.username ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select><button class="btn sec sm" data-act="gcmod" data-i="${esc(c.id)}" data-n="${esc(c.nome)}" data-t="${esc(c.tecnico || '')}" data-p="${esc(c.prov || 'google')}">✎ Modifica</button><button class="btn sec sm" data-act="gcdel" data-i="${esc(c.id)}" data-n="${esc(c.nome)}">Scollega</button></div>`).join('') || '<p class="mut small">Nessun calendario collegato.</p>'}</div>
    <div class="card"><div class="row"><h3 class="sp" style="margin:0">⚡ Motion <small class="mut">(prova)</small></h3>${mc.configurato ? '<span class="pill g">✅ collegato</span>' : '<span class="pill w">non collegato</span>'}</div>
      <p class="mut small">Nova legge da Motion, in <b>sola lettura</b>, le <b>attività non completate</b> (con chi le fa) e — dal calendario Google o Outlook sincronizzato con Motion — i <b>meeting con l'orario</b>. Si vedono nel calendario con «🗓 Affianca Motion», accanto a Google e Outlook. Cliccando un meeting lo puoi importare con la spunta «🤝 È un meeting» e collegarlo a una trasferta: i tecnici ricevono l'avviso.</p>
      <p class="mut small"><b>Come avere la chiave:</b> in Motion apri <i>Settings</i> → <i>API</i> → <b>Create API key</b>, copia la chiave (Motion la mostra <b>una volta sola</b>) e incollala qui sotto. La chiave resta nel server e non viene più mostrata.<br><b>Per i meeting:</b> collega prima, qui sopra con «＋ Aggiungi calendario», il calendario Google o Outlook che Motion usa (il suo indirizzo segreto iCal), poi sceglilo nell'elenco qui sotto. I suoi appuntamenti con orario compaiono <b>solo</b> nella colonna Motion.</p>
      <label class="f"><span>Chiave API di Motion</span><input type="text" id="mo_key" class="mask" name="motion-key" autocomplete="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore placeholder="${mc.configurato ? 'Vuoto = mantieni la chiave attuale' : 'Incolla qui la chiave di Motion'}"></label><label class="row small" style="margin:-4px 0 10px"><input type="checkbox" data-act="gmostra" data-t="mo_key"> Mostra la chiave incollata (per controllare)</label>
      <label class="f"><span>Calendario dei meeting (quello sincronizzato con Motion)</span><select id="mo_cal"><option value="">Nessuno: solo le attività</option>${gc.map(c => `<option value="${esc(c.id)}"${mc.cal === c.id ? ' selected' : ''}>${esc(c.nome)} (${c.prov === 'outlook' ? 'Outlook' : 'Google'})</option>`).join('')}</select></label>
      <div class="row" style="gap:8px"><button class="btn" data-act="mset">${mc.configurato ? 'Salva' : 'Collega Motion'}</button>${mc.configurato ? '<button class="btn sec" data-act="mscollega">Scollega</button>' : ''}</div></div>
    <div class="card"><h3>🔌 Connessione</h3><div class="small">Server: <code>${esc(url())}</code> · versione Worker ${esc(ping.v ?? '?')}</div><div style="margin-top:8px"><button class="btn sec sm" data-act="itest">Prova le notifiche sul mio telefono</button></div></div>
    <div class="card"><h3>🛠 Sistema e modifiche</h3><p class="mut small">Il resoconto completo di come funziona il sistema, da dare a Claude per chiedere modifiche alle app.</p><button class="btn" data-act="sismod">✏️ Modifica…</button> <button class="btn sec" data-act="sisvedi">Leggi il resoconto</button></div>`;
}
function popupSistema() {
  modal(`<h2>✏️ Chiedere una modifica al sistema</h2>
    <p>Per modificare le app serve Claude, l'assistente che le ha costruite. Il resoconto del sistema lo prepara questo gestionale; la richiesta la scrivi tu a Claude.</p>
    <ol style="line-height:1.9"><li><b>Copia il resoconto</b> (si salva negli appunti): <button class="btn" data-act="siscopia">1 · Copia il resoconto</button> <span id="sisok" class="pill g" hidden>✓ copiato</span></li>
    <li><b>Apri Claude</b>: <a class="btn sec" href="https://claude.ai/new" target="_blank" rel="noopener">2 · Apri Claude ↗</a> <span class="mut small">(oppure l'app Claude già aperta)</span></li>
    <li>Nella nuova chat <b>incolla</b> (Ctrl+V), poi <b>scrivi cosa vuoi cambiare</b> (es. “aggiungi la voce Corso di formazione alle ore”).</li>
    <li>Se serve, <b>allega i file</b> delle app interessate (zip o worker.js). Claude ti ridarà i file aggiornati: li ricarichi su GitHub (app) o li incolli su Cloudflare (Worker).</li></ol>
    <div class="mfoot"><button class="btn sec" data-act="sisscarica">Scarica il resoconto (.md)</button><span class="sp"></span><button class="btn sec" data-act="chiudi">Chiudi</button></div>`);
}

// ---------- azioni ----------
const azioni = {
  login, chiudi,
  gsplit(el) {
    const p = el.dataset.p || 'google', ap = S.src || [];
    if (!ap.includes(p)) { S.src = [...ap, p]; S.splitAnim = ap.length ? 'new:' + p : 'single'; return pCal(); }
    const resto = ap.filter(x => x !== p), sp = document.querySelector('.gsplit');
    if (resto.length && sp) {                                   // chiudo uno dei due affiancati: sfuma, poi il resto si riassesta
      const col = document.getElementById('col_' + p); if (col && col.parentElement) col.parentElement.classList.add('gout');
      setTimeout(() => { S.src = resto; S.splitAnim = 'rel'; pCal(); }, 320); return;
    }
    if (resto.length || !sp) { S.src = resto; return pCal(); }
    sp.classList.add('ini'); setTimeout(() => { S.src = []; pCal(); }, 360);          // chiusura: il calendario esterno scivola via, Nova torna a tutta larghezza
  },
  gnoncoll() { location.hash = '#/imp'; toast('Collega un calendario Google o Outlook da “Calendari esterni”.', 4500); },
  gimp(el) {
    const e = (S.gev || {})[el.dataset.g]; if (!e) return;
    if (e.gia === 'meet') return azioni.mapri({ dataset: { m: e.meeting } });          // già importato come meeting: si apre quello
    const per = `${e.inizio === e.fine ? `Il <b>${fData(e.inizio)}</b>` : `Dal <b>${fData(e.inizio)}</b> al <b>${fData(e.fine)}</b>`}${e.h1 ? ` · <b>${esc(e.h1)}${e.h2 ? '–' + esc(e.h2) : ''}</b>` : ''}${e.luogo ? ' · ' + esc(e.luogo) : ''}${(e.chi || []).length ? ' · ' + esc(e.chi.join(', ')) : ''}`, chi = `<p class="mut small">Presente nei calendari: ${esc(e.cal.join(', '))}</p>`;
    if (e.gia === 'mod') {
      const t = e.tr, ack = e.ack ? `${fData(e.ack.inizio)} → ${fData(e.ack.fine)}` : 'non registrate';
      return modal(`<h2>🗓 ${esc(e.titolo)}</h2><p>${per}</p>${chi}
        <div class="warnbox" style="background:#fff1de;border-color:#f0a24a"><b class="lampo">⚠ Trasferta modificata</b> — le date dell'evento non coincidono più con la trasferta in Nova.
        <table class="small" style="margin-top:8px"><tr><td class="mut">Quando le hai abbinate</td><td>${ack}</td></tr><tr><td class="mut">Evento ora</td><td><b>${fData(e.inizio)} → ${fData(e.fine)}</b></td></tr><tr><td class="mut">Trasferta in Nova «${esc(e.giaNome)}»</td><td><b>${fData(t.inizio)} → ${fData(t.fine)}</b>${(t.tecnici || []).length ? ' · ' + esc(t.tecnici.map(nomeTec).join(', ')) : ''}</td></tr></table></div>
        <p class="small">Allinea la trasferta Nova alle nuove date (o modificala tu come preferisci): quando le date coincidono l'evento torna <b class="okl">✓ associata</b> da solo. Se le date di Nova sono giuste così, puoi segnare la differenza come ok.</p>
        <div class="mfoot"><button class="btn" data-act="gallinea" data-u="${esc(t.uid)}" data-g="${esc(e.id)}">Allinea Nova alle nuove date</button><button class="btn sec" data-act="tapri" data-u="${esc(t.uid)}">Apri la trasferta</button><button class="btn sec" data-act="gokdiff" data-u="${esc(t.uid)}" data-g="${esc(e.id)}">Segna come ok</button><span class="sp"></span><button class="btn sec" data-act="chiudi">Chiudi</button></div>`);
    }
    if (e.gia === 'assoc') return modal(`<h2>🗓 ${esc(e.titolo)}</h2><p>${per}</p>${chi}<p><span class="pill g">✓ associata a «${esc(e.giaNome)}»</span></p>
      <div class="mfoot"><button class="btn sec" data-act="tapri" data-u="${esc(e.importata)}">Apri la trasferta</button><button class="btn sec" data-act="gsepara" data-u="${esc(e.importata)}" data-p="${esc(e.prov)}">Separa</button><span class="sp"></span><button class="btn sec" data-act="chiudi">Chiudi</button></div>`);
    if (e.gia === 'sovr') return modalImp(e, `<h2>🗓 ${esc(e.titolo)}</h2><p>${per}</p>${chi}
      <div class="warnbox"><b class="lamp">⚠ Si sovrappone a ${e.cands.length === 1 ? 'questa trasferta' : 'queste trasferte'} già in Nova:</b>
      ${e.cands.map(t => `<div class="row" style="gap:8px;margin:6px 0"><div class="sp"><b>${esc(nomeTrasf(t))}</b><br><span class="small mut">${fData(t.inizio)} → ${fData(t.fine)}${(t.tecnici || []).length ? ' · ' + esc(t.tecnici.map(nomeTec).join(', ')) : ' · senza tecnico'}</span></div><button class="btn sm" data-act="gabbina" data-u="${esc(t.uid)}" data-g="${esc(e.id)}">✔ Abbina</button><button class="btn sec sm" data-act="tapri" data-u="${esc(t.uid)}">Apri</button></div>`).join('')}</div>
      <p class="small"><b>Abbina</b> se è la stessa trasferta: nel calendario Google risulterà <b class="okl">✓ associata</b> e non verrà duplicata. Se è un'altra trasferta puoi <b>importarla comunque</b> come nuova.</p>
      <div class="mfoot"><button class="btn sec" data-act="gimpok" data-g="${esc(e.id)}">Importa comunque come nuova</button><span class="sp"></span><button class="btn sec" data-act="chiudi">Chiudi</button></div>`);
    modalImp(e, `<h2>🗓 ${esc(e.titolo)}</h2><p>${per}</p>${chi}
      <p>${(e.tec || []).length ? 'Verrà creata una trasferta <b>assegnata a ' + esc(e.tec.map(nomeTec).join(', ')) + '</b> (senza cartella): resta modificabile come sempre.' : 'Verrà creata una trasferta <b>non assegnata</b> (senza tecnici e senza cartella): poi la completi tu in Nova.'}</p>
      <div class="mfoot"><button class="btn" data-act="gimpok" data-g="${esc(e.id)}">Importa in Nova</button><span class="sp"></span><button class="btn sec" data-act="chiudi">Annulla</button></div>`);
  },
  async gabbina(el) {
    try { await aj('/api/gcal/abbina', { json: { uid: el.dataset.u, gid: el.dataset.g, prov: ((S.gev || {})[el.dataset.g] || {}).prov, ginizio: ((S.gev || {})[el.dataset.g] || {}).inizio, gfine: ((S.gev || {})[el.dataset.g] || {}).fine } }); chiudi(); await carica(); route(); toast('Abbinata: ora risulta “associata”.'); } catch (x) { toast(x.message, 6000); }
  },
  async gallinea(el) {
    const e = (S.gev || {})[el.dataset.g], t = e && e.tr; if (!t) return;
    if (!confirm('Cambiare le date della trasferta «' + nomeTrasf(t) + '» in ' + fData(e.inizio) + ' → ' + fData(e.fine) + '?\nI periodi dei tecnici fuori da queste date vengono accorciati.')) return;
    try {
      await aj('/api/assegna', { json: { uid: t.uid, nome: t.nome || '', inizio: e.inizio, fine: e.fine, luogo: t.luogo || '', tecnici: t.tecnici || [], gid: e.id, prov: e.prov } });
      chiudi(); await carica(); route(); toast('Date allineate: ora risulta “associata”.');
    } catch (x) { toast(x.message, 6000); }
  },
  async gokdiff(el) {
    const e = (S.gev || {})[el.dataset.g]; if (!e) return;
    try { await aj('/api/gcal/abbina', { json: { uid: el.dataset.u, gid: e.id, prov: e.prov, ginizio: e.inizio, gfine: e.fine } }); chiudi(); await carica(); route(); toast('Differenza accettata: ora risulta “associata”.'); } catch (x) { toast(x.message, 6000); }
  },
  async gsepara(el) {
    if (!confirm('Separare l\'evento esterno dalla trasferta? La trasferta in Nova non viene toccata.')) return;
    try { await aj('/api/gcal/separa', { json: { uid: el.dataset.u, prov: el.dataset.p } }); chiudi(); await carica(); route(); toast('Separata.'); } catch (x) { toast(x.message, 6000); }
  },
  async gimpok(el) {
    const e = (S.gev || {})[el.dataset.g]; if (!e) return;
    try { await aj('/api/assegna', { json: { nome: e.titolo, inizio: e.inizio, fine: e.fine, luogo: e.luogo, tecnici: (e.tec || []).filter(u => S.tec.some(t => t.username === u)), gid: e.id, prov: e.prov } }); chiudi(); await carica(); route(); toast((e.tec || []).length ? 'Importata e assegnata.' : 'Importata: trasferta non assegnata.'); } catch (x) { toast(x.message, 6000); }
  },
  // ---- meeting (v37) ----
  gmeettog(el) { const on = el.checked, a = document.getElementById('g_tr'), b = document.getElementById('g_me'); if (a) a.hidden = on; if (b) b.hidden = !on; setTimeout(() => { el.checked = on; }); },
  mapri(el) {
    const m = (S.meet || []).find(x => x.id === el.dataset.m); if (!m) return toast('Meeting non trovato: ricarica la pagina.');
    modal(`<h2>🤝 Meeting</h2>${formMeeting(m, null)}`);
  },
  async msalva(el) {
    const e = el.dataset.g ? (S.gev || {})[el.dataset.g] : null, titolo = $('#m_tit').value.trim(), data = $('#m_data').value, dalle = $('#m_dalle').value, alle = $('#m_alle').value, uid = $('#m_uid').value, avvisa = $('#m_avv').checked;
    if (!titolo || !data || !dalle) return toast('Scrivi titolo, giorno e ora di inizio.');
    if (alle && alle <= dalle) return toast('L\'ora di fine deve essere dopo quella di inizio.');
    const r = await aj('/api/meeting/salva', { json: { id: el.dataset.m || '', titolo, data, dalle, alle, uid, avvisa, ...(e ? { luogo: e.luogo || '', src: { prov: e.prov, gid: e.id } } : {}) } });
    chiudi(); S.meet = null; toast(r.avvisati ? `Meeting salvato: ${r.avvisati === 1 ? 'avvisato 1 tecnico' : 'avvisati ' + r.avvisati + ' tecnici'}.` : 'Meeting salvato.', 4500); return route();
  },
  async mdel(el) {
    if (!confirm('Eliminare il meeting? Se è collegato a una trasferta, i tecnici ricevono l\'avviso «meeting annullato».')) return;
    await aj('/api/meeting/del', { json: { id: el.dataset.m } }); chiudi(); S.meet = null; toast('Meeting eliminato.'); return route();
  },
  maggiorna() { S.mForza = true; return pCal(); },
  async mset() {
    const key = $('#mo_key').value.trim(), cal = $('#mo_cal').value;
    try { await aj('/api/motion/set', { json: { key, cal } }); S.mcfg = null; toast('Motion collegato.'); return pImp(); } catch (x) { toast(x.message, 7000); }
  },
  async mscollega() {
    if (!confirm('Scollegare Motion? La chiave viene cancellata dal server; i meeting già importati restano.')) return;
    await aj('/api/motion/del', { json: {} }); S.mcfg = null; S.src = (S.src || []).filter(x => x !== 'motion'); toast('Motion scollegato.'); return pImp();
  },
  gmostra(el) { const i = document.getElementById(el.dataset.t), on = el.checked; if (i) i.classList.toggle('mask', !on); setTimeout(() => { el.checked = on; }); },       // il gestore dei clic fa preventDefault: rimetto lo stato scelto
  gcnuovo() {
    modal(`<h2>＋ Collega un calendario Google o Outlook</h2>
      <p class="mut small"><b>Google Calendar:</b> Impostazioni → clic sul calendario → <i>Integra il calendario</i> → <b>Indirizzo segreto in formato iCal</b>.<br><b>Outlook:</b> Impostazioni → Calendario → Calendari condivisi → <i>Pubblica un calendario</i> → copia il link <b>ICS</b>.<br>Google e Outlook vengono riconosciuti in automatico dall'indirizzo. Non collegare calendari personali.</p>
      <label class="f"><span>Nome (come lo chiami tu)</span><input type="text" id="g_nome" placeholder="es. Lorenzo Pietrini"></label>
      <label class="f"><span>Indirizzo segreto iCal (.ics)</span><input type="text" id="g_url" class="mask" name="ical-addr" autocomplete="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore placeholder="https://calendar.google.com/…/basic.ics  oppure  https://outlook.office365.com/…/calendar.ics"></label><label class="row small" style="margin:-4px 0 10px"><input type="checkbox" data-act="gmostra" data-t="g_url"> Mostra l'indirizzo incollato (per controllare)</label>
      <label class="f"><span>Di chi è questo calendario?</span><select id="g_tec"><option value="">Nessun tecnico (le trasferte arrivano non assegnate)</option>${S.tec.map(t => `<option value="${esc(t.username)}">${esc(t.name)} (le trasferte arrivano assegnate a lui)</option>`).join('')}</select></label>
      <div class="mfoot"><span class="sp"></span><button class="btn sec" data-act="chiudi">Annulla</button><button class="btn" data-act="gcadd">Collega</button></div>`);
  },
  async gcadd() {
    const nome = $('#g_nome').value.trim(), url = $('#g_url').value.trim(), tecnico = $('#g_tec').value; if (!nome || !url) return toast('Scrivi nome e indirizzo.');
    try { await aj('/api/gcal/add', { json: { nome, url, tecnico } }); chiudi(); S.gcfg = null; toast('Calendario collegato.'); return pImp(); } catch (x) { toast(x.message, 6000); }
  },
  gcmod(el) {
    const n = el.dataset.n, t = el.dataset.t;
    modal(`<h2>✎ Modifica calendario</h2>
      <label class="f"><span>Nome</span><input type="text" id="m_nome" value="${esc(n)}"></label>
      <div class="warnbox" style="background:#eef7ee;border-color:#9cc99c;margin:0 0 12px">🔒 <b>Indirizzo già impostato</b> (${esc(el.dataset.p === 'outlook' ? 'Outlook' : 'Google')}). Per sicurezza non viene mai mostrato.<br><span class="small">Lascia il campo qui sotto <b>vuoto</b> per mantenerlo. Compilalo <b>solo</b> se vuoi sostituirlo con un nuovo indirizzo (per esempio se il link è stato rigenerato).</span></div>
      <label class="f"><span>Nuovo indirizzo iCal (facoltativo)</span><input type="text" id="m_url" class="mask" name="ical-addr2" autocomplete="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore placeholder="Vuoto = mantieni l'indirizzo attuale"></label><label class="row small" style="margin:-4px 0 10px"><input type="checkbox" data-act="gmostra" data-t="m_url"> Mostra l'indirizzo incollato (per controllare)</label>
      <label class="f"><span>Di chi è questo calendario?</span><select id="m_tec"><option value="">Nessun tecnico (le trasferte arrivano non assegnate)</option>${S.tec.map(x => `<option value="${esc(x.username)}"${t === x.username ? ' selected' : ''}>${esc(x.name)} (le trasferte arrivano assegnate a lui)</option>`).join('')}</select></label>
      <div class="mfoot"><span class="sp"></span><button class="btn sec" data-act="chiudi">Annulla</button><button class="btn" data-act="gcmodok" data-i="${esc(el.dataset.i)}">Salva</button></div>`);
  },
  async gcmodok(el) {
    const nuovo_nome = $('#m_nome').value.trim(), url = $('#m_url').value.trim(), tecnico = $('#m_tec').value; if (!nuovo_nome) return toast('Il nome non può essere vuoto.');
    try { await aj('/api/gcal/set', { json: { id: el.dataset.i, nuovo_nome, url, tecnico } }); chiudi(); S.gcfg = null; toast('Calendario aggiornato.'); return pImp(); } catch (x) { toast(x.message, 6000); }
  },
  async gcset(el) {
    try { await aj('/api/gcal/set', { json: { id: el.dataset.i, tecnico: el.value } }); S.gcfg = null; toast('Associazione salvata.'); } catch (x) { toast(x.message, 6000); return pImp(); }
  },
  async gcdel(el) {
    if (!confirm('Scollegare il calendario «' + el.dataset.n + '»?')) return;
    try { await aj('/api/gcal/del', { json: { id: el.dataset.i } }); S.gcfg = null; return pImp(); } catch (x) { toast(x.message, 6000); }
  },
  cprev() { S.mese = new Date(S.mese.getFullYear(), S.mese.getMonth() - 1, 1); return pCal(); },
  cnext() { S.mese = new Date(S.mese.getFullYear(), S.mese.getMonth() + 1, 1); return pCal(); },
  async cliinv(el) {
    const uid = el.dataset.u, nuovo = !((S.chi || {})[uid] && S.chi[uid].inviato);
    await api('/api/trasferte/inviato', { json: { uid, inviato: nuovo } });
    S.chi = (await aj('/api/trasferte/chiusura')).stato || {};
    toast(nuovo ? '✉ Segnato: file inviati al cliente' : 'Spunta tolta');
    return route();
  },
  coggi() { const d = new Date(); S.mese = new Date(d.getFullYear(), d.getMonth(), 1); return pCal(); },
  tnuova() { formTrasf(bozzaDa(null, iso(new Date()))); },
  tgiorno(el) { formTrasf(bozzaDa(null, el.dataset.d)); },
  tapri(el) { const t = S.tr.find(x => x.uid === el.dataset.u); if (t) formTrasf(bozzaDa(t)); },
  ttog(el) { const b = leggiForm(), u = el.dataset.u; b.tecnici = b.tecnici.includes(u) ? b.tecnici.filter(x => x !== u) : [...b.tecnici, u]; formTrasf(b); },
  tpick() {
    const b = leggiForm();
    sceglieCartella({ base: 'Trasferte', titolo: 'Cartella della trasferta su OneDrive', minDepth: 2, daDove: 'Trasferte/' + pD(b.fine).getFullYear(), ritorna: p => { if (p) { b.cartella = p; b.mode = 'scelta'; } formTrasf(b); } });
  },
  tsalva: salvaTrasf,
  async tdel() {
    const b = leggiForm(), cc = !!(document.getElementById('t_delcart') || {}).checked;
    if (!confirm('Eliminare la trasferta? Sparisce dalle app.' + (cc ? '' : ' La cartella e i file su OneDrive restano.'))) return;
    if (cc && !confirm('ATTENZIONE: verrà eliminata anche la cartella su OneDrive:\n' + b.cartella + '\ncon TUTTI i file dentro (finisce nel cestino di SharePoint).\n\nConfermi?')) return;
    try { const r = await aj('/api/trasferte/remove', { json: { uid: b.uid, cartella: cc } }); chiudi(); await carica(); route(); toast('Trasferta eliminata.' + (cc && r && r.cartella ? ' Cartella: ' + r.cartella + '.' : ''), 5000); } catch (e) { toast(e.message, 6000); }
  },
  logrel() { return pLog(); },
  tecsel(el) { S.tecSel = el.dataset.u; S.tab = 'rapporti'; return pTec(); },
  tab(el) { S.tab = el.dataset.k; return scheda(S.tec.find(x => x.username === S.tecSel)); },
  anno(el) { S.anno = el.value; return scheda(S.tec.find(x => x.username === S.tecSel)); },
  async salvasaldi(el) {
    try { await aj('/api/saldi', { json: { username: el.dataset.u, ferie: $('#s_f').value.trim() || '0', permessi: $('#s_p').value.trim() || '0', dal: $('#s_d').value } }); toast('Saldi salvati.'); await scheda(S.tec.find(x => x.username === S.tecSel)); } catch (e) { toast(e.message, 5000); }
  },
  vaicart(el) { S.arch = el.dataset.p; S.archQ = ''; location.hash = '#/arch'; },
  tecnuovo() { modal(`<h2>Nuovo tecnico</h2><label class="f"><span>Nome</span><input type="text" id="n_nome" placeholder="es. Mario" autofocus></label><label class="f"><span>Cognome</span><input type="text" id="n_cognome" placeholder="es. Rossi"></label><p class="mut small">Nome e cognome vanno scritti separati (anche se sono più parole). Utente e PIN vengono creati da soli. Il PIN lo vedi una volta sola: consegnalo al tecnico.</p><div class="mfoot"><button class="btn sec" data-act="chiudi">Annulla</button><button class="btn" data-act="tecok">Crea tecnico</button></div>`); $('#n_cognome').addEventListener('keydown', e => { if (e.key === 'Enter') azioni.tecok(); }); },
  async tecok() { const n = $('#n_nome').value.trim(), c = $('#n_cognome').value.trim(); if (!n || !c) return toast('Scrivi sia il nome sia il cognome.'); try { const r = await aj('/api/tecnici/add', { json: { nome: n, cognome: c } }); S.tecSel = r.username; await carica(); mostraAccesso(r); route(); } catch (e) { toast(e.message, 5000); } },
  async tecpin(el) { if (!confirm('Generare un nuovo PIN? Quello vecchio smette di funzionare.')) return; try { mostraAccesso(await aj('/api/tecnici/pin', { json: { username: el.dataset.u } })); } catch (e) { toast(e.message, 5000); } },
  async oreriapri(el) {
    const n = nomeTec(el.dataset.u), m = el.dataset.m, mn = MESI[+m.slice(5) - 1] + ' ' + m.slice(0, 4);
    if (!confirm(`Riaprire ${mn} di ${n}?\n\nIl rapporto già inviato viene tolto dalle cartelle (finisce nel cestino di SharePoint). Le ore compilate restano: il tecnico le corregge e reinvia il rapporto. Riceve una notifica.`)) return;
    const r = await aj('/api/ore/riapri', { json: { username: el.dataset.u, mese: m } }); delete CACHE_RAPP[el.dataset.u];
    toast(`${mn} riaperto per ${n}.`); return scheda(S.tec.find(x => x.username === S.tecSel));
  },
  async oreazzera(el) {
    const n = nomeTec(el.dataset.u), m = el.dataset.m, mn = MESI[+m.slice(5) - 1] + ' ' + m.slice(0, 4);
    if (!confirm(`Azzerare ${mn} di ${n}?\n\nVengono cancellati le ore e il rapporto del mese (finiscono nel cestino di SharePoint) e il tecnico riparte da zero. Le statistiche non lo contano più. Riceve una notifica.`)) return;
    await aj('/api/ore/riapri', { json: { username: el.dataset.u, mese: m, azzera: true } }); delete CACHE_RAPP[el.dataset.u];
    toast(`${mn} azzerato per ${n}.`); return scheda(S.tec.find(x => x.username === S.tecSel));
  },
  async tecrim(el) { const n = nomeTec(el.dataset.u); if (!confirm(`Rimuovere ${n}? Non potrà più entrare; i suoi file su OneDrive restano.`)) return; try { await aj('/api/tecnici/remove', { json: { username: el.dataset.u } }); S.tecSel = ''; await carica(); route(); toast(n + ' rimosso.'); } catch (e) { toast(e.message, 5000); } },
  async copiacred(el) { toast(await copiaTesto(window.CRED) ? 'Copiato negli appunti.' : 'Copia non riuscita: seleziona il testo.'); },
  agoto(el) { S.arch = el.dataset.p; S.archQ = ''; return pArch(); },
  acerca() { S.archQ = ($('#aq').value || '').trim(); return pArch(); },
  acerca0() { S.archQ = ''; return pArch(); },
  async anew() { const n = prompt('Nome della nuova cartella:'); if (!n) return; try { await api('/api/mkdir?path=' + encodeURIComponent(S.arch + '/' + n.trim()), { method: 'POST' }); pArch(); } catch (e) { toast(e.message, 5000); } },
  fapri: el => apriFile(el.dataset.p, el.dataset.n).catch(e => toast(e.message, 5000)),
  fscarica: el => scaricaFile(el.dataset.p, el.dataset.n).catch(e => toast(e.message, 5000)),
  fcod: el => copiaOD(el.dataset.p).catch(e => toast(e.message, 6000)),
  fcpc: el => copiaPC(el.dataset.p, el.dataset.n).catch(e => toast(e.message, 6000)),
  idest() { sceglieCartella({ titolo: 'Cartella OneDrive per le copie', minDepth: 1, ritorna: async p => { chiudi(); if (!p) return; try { await aj('/api/config', { json: { copia_dest: p } }); toast('Cartella copie impostata.'); pImp(); } catch (e) { toast(e.message, 5000); } } }); },
  async idestx() { await aj('/api/config', { json: { copia_dest: '' } }); pImp(); },
  async ipc() { try { const d = await window.showDirectoryPicker({ mode: 'readwrite' }); await idbSet('dir', d); pImp(); } catch {} },
  async ipcx() { await idbSet('dir', null); pImp(); },
  async ilat() { try { await aj('/api/config', { json: { url_app_tecnici: $('#i_lat').value.trim() } }); toast('Salvato.'); } catch (e) { toast(e.message, 5000); } },
  async itest() { try { const r = await aj('/api/push/test', { json: {} }); toast(r.inviate ? 'Notifica inviata.' : 'Nessun telefono iscritto per il tuo utente.'); } catch (e) { toast(e.message, 5000); } },
  sismod: popupSistema,
  async siscopia() { const ok = await copiaTesto(SISTEMA_TESTO); if (ok) $('#sisok').hidden = false; else toast('Copia non riuscita: usa “Scarica il resoconto”.'); },
  sisscarica() { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([SISTEMA_TESTO], { type: 'text/markdown' })); a.download = 'Resoconto sistema Nova.md'; a.click(); },
  sisvedi() { modal(`<h2>Resoconto del sistema</h2><textarea readonly style="height:60vh;font:12.5px/1.45 monospace">${esc(SISTEMA_TESTO)}</textarea><div class="mfoot"><button class="btn sec" data-act="chiudi">Chiudi</button></div>`, true); },
};
function mostraAccesso(r) {
  window.CRED = r.testo || `Utente: ${r.username}\nPIN: ${r.pin}`;
  modal(`<h2>Accesso di ${esc(r.name)}</h2><p>Consegna questi dati al tecnico. <b>Il PIN non sarà più visibile.</b></p><pre class="cred">${esc(window.CRED)}</pre><div class="mfoot"><button class="btn" data-act="copiacred">Copia</button><button class="btn sec" data-act="chiudi">Chiudi</button></div>`);
}
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el || el.tagName === 'SELECT') return;
  const f = azioni[el.dataset.act]; if (!f) return;
  if (el.tagName === 'A' && el.getAttribute('href')) return;
  e.preventDefault();
  try { await f(el); } catch (err) { toast(err.message, 5000); }
});
document.addEventListener('change', e => { const el = e.target; if (el.tagName === 'SELECT' && el.dataset.act && azioni[el.dataset.act]) azioni[el.dataset.act](el); });
avvio();
