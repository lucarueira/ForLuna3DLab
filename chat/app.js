'use strict';
// App de chat do administrador (estilo iOS). Dados via ../admin/api.php (sessao por codigo de e-mail, escopo restrito ao chat).
const $ = (s, r = document) => r.querySelector(s);
const brl = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}

const S = { csrf: '', user: '', chats: [], cur: null, last: 0, orders: [], tList: 0, tThread: 0, prevUnread: null, q: '', mounted: false };
const root = () => $('#app');

async function api(a, body, qs = '') {
  const opt = { credentials: 'same-origin', headers: {} };
  if (S.csrf) opt.headers['X-CSRF'] = S.csrf;
  if (body instanceof FormData) { opt.method = 'POST'; opt.body = body; }
  else if (body) { opt.method = 'POST'; opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let r, j;
  try { r = await fetch('../admin/api.php?a=' + a + qs, opt); j = await r.json(); } catch (e) { throw new Error('Sem conexão'); }
  if (r.status === 401 && !/^(me|chatapp_)/.test(a)) { toLogin(); throw new Error('Sessão expirada'); }
  if (!r.ok || j.error) throw new Error(j.error || 'Erro');
  return j;
}

// ---------- utilidades ----------
function toast(t) { const e = h('div', { class: 'toast' }, t); root().append(e); setTimeout(() => e.remove(), 2800); }
const two = n => String(n).padStart(2, '0');
function fmtTime(ts) {
  const d = new Date(ts * 1000), n = new Date(), y = new Date(Date.now() - 864e5);
  if (d.toDateString() === n.toDateString()) return two(d.getHours()) + ':' + two(d.getMinutes());
  if (d.toDateString() === y.toDateString()) return 'Ontem';
  return two(d.getDate()) + '/' + two(d.getMonth() + 1);
}
function stampText(ts) {
  const d = new Date(ts * 1000), n = new Date(), hm = two(d.getHours()) + ':' + two(d.getMinutes());
  if (d.toDateString() === n.toDateString()) return 'Hoje ' + hm;
  if (d.toDateString() === new Date(Date.now() - 864e5).toDateString()) return 'Ontem ' + hm;
  return two(d.getDate()) + '/' + two(d.getMonth() + 1) + ' ' + hm;
}
const initials = n => ((n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('') || '?').toUpperCase();
const GRAD = [['#ff9d1c', '#ff6a1c'], ['#3da5ff', '#2b6bff'], ['#30d158', '#1f9d6b'], ['#bf5af2', '#7d3acf'], ['#ff6b81', '#e0344f'], ['#64d2ff', '#0a84ff']];
function avatar(name) {
  let x = 0; for (const c of name || '') x = (x * 31 + c.charCodeAt(0)) >>> 0;
  const g = GRAD[x % GRAD.length]; return h('div', { class: 'av', style: { background: `linear-gradient(135deg,${g[0]},${g[1]})` } }, initials(name));
}
function preview(c) {
  const b = (c.last_body || '').split('\n')[0];
  switch (c.last_type) {
    case 'image': return '📷 Foto';
    case 'file': return '📦 Arquivo 3D';
    case 'pix': return '⚡ Cobrança Pix';
    case 'link': return '💳 Link de pagamento';
    case 'order': return '🛒 ' + b;
    case 'paid': return /^\s*✅/.test(b) ? b : '✅ ' + b;
    default: return b || 'Nova conversa';
  }
}
let actx;
function unlockAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) {} }
document.addEventListener('touchstart', unlockAudio, { once: true, passive: true });
document.addEventListener('click', unlockAudio, { once: true });
function beep() { try { if (!actx) return; const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 880; g.gain.value = .06; o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + .12); } catch (e) {} }
function alertNew(title, body) {
  beep(); try { navigator.vibrate && navigator.vibrate(120); } catch (e) {}
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    const opt = { body, tag: 'fl-chat', icon: 'icon-192.png' };
    if (navigator.serviceWorker && navigator.serviceWorker.ready) navigator.serviceWorker.ready.then(r => r.showNotification(title, opt)).catch(() => { try { new Notification(title, opt); } catch (e) {} });
    else { try { new Notification(title, opt); } catch (e) {} }
  }
}
function setBadge(n) { try { if (n > 0) navigator.setAppBadge && navigator.setAppBadge(n); else navigator.clearAppBadge && navigator.clearAppBadge(); } catch (e) {} }
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
let qrP; const loadQR = () => qrP || (qrP = new Promise((ok, no) => { if (window.QRCode) return ok(); const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js'; s.onload = ok; s.onerror = no; document.head.append(s); }));

// ---------- login por codigo ----------
function toLogin(msg) {
  clearInterval(S.tList); clearInterval(S.tThread); S.csrf = ''; S.cur = null; S.mounted = false; S.prevUnread = null;
  const email = h('input', { type: 'email', inputmode: 'email', autocomplete: 'username', placeholder: 'seu@email.com', value: ls.get('fl_app_email', '') });
  const err = h('div', { class: 'err' }, msg || ''); const btn = h('button', { class: 'cta' }, 'Enviar código');
  btn.addEventListener('click', async () => {
    err.textContent = ''; const em = email.value.trim(); if (!em) { err.textContent = 'Informe seu e-mail'; return; }
    btn.disabled = true;
    try { await api('chatapp_code', { email: em }); ls.set('fl_app_email', em); askCode(em); } catch (e) { err.textContent = e.message; btn.disabled = false; }
  });
  email.addEventListener('keydown', e => { if (e.key === 'Enter') btn.click(); });
  root().replaceChildren(h('div', { class: 'screen' }, h('div', { class: 'login' },
    h('img', { class: 'logo', src: '../assets/logo.png?v=3', alt: 'For Luna 3D Lab' }), h('h1', {}, 'Entrar'),
    h('p', {}, 'Acesso exclusivo ao atendimento. Enviaremos um código de 6 dígitos para o seu e-mail.'), email, err, btn)));
}
function askCode(email) {
  const code = h('input', { class: 'code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, placeholder: '••••••' });
  const rem = h('input', { type: 'checkbox', checked: true });
  const err = h('div', { class: 'err' }), ok = h('div', { class: 'ok' });
  const go = h('button', { class: 'cta' }, 'Entrar');
  const resend = h('button', { class: 'lnk', type: 'button' }, 'Reenviar código');
  let left = 45; const tick = setInterval(() => { left--; if (!resend.isConnected) return clearInterval(tick); resend.disabled = left > 0; resend.textContent = left > 0 ? `Reenviar código (${left}s)` : 'Reenviar código'; if (left <= 0) clearInterval(tick); }, 1000);
  resend.disabled = true; resend.textContent = 'Reenviar código (45s)';
  resend.addEventListener('click', async () => { err.textContent = ''; ok.textContent = ''; try { await api('chatapp_code', { email }); ok.textContent = 'Se o e-mail estiver correto, enviamos um novo código.'; left = 45; resend.disabled = true; } catch (e) { err.textContent = e.message; } });
  const submit = async () => {
    err.textContent = ''; ok.textContent = ''; if (code.value.replace(/\D/g, '').length !== 6) { err.textContent = 'Digite os 6 dígitos'; return; }
    go.disabled = true;
    try { const r = await api('chatapp_verify', { email, code: code.value, remember: rem.checked }); S.csrf = r.csrf; S.user = r.user; start(); }
    catch (e) { err.textContent = e.message; go.disabled = false; code.value = ''; code.focus(); }
  };
  go.addEventListener('click', submit); code.addEventListener('input', () => { if (code.value.replace(/\D/g, '').length === 6) submit(); });
  root().replaceChildren(h('div', { class: 'screen' }, h('div', { class: 'login' },
    h('h1', {}, 'Digite o código'), h('p', {}, `Enviamos para ${email.replace(/^(.{2}).*(@.*)$/, '$1***$2')}. Vale por 10 minutos. Veja também o spam.`),
    code, h('label', { class: 'sw' }, h('span', {}, 'Lembrar neste aparelho'), rem), err, ok, go, resend,
    h('button', { class: 'lnk', type: 'button', onclick: () => toLogin() }, 'Usar outro e-mail'))));
  setTimeout(() => code.focus(), 100);
}

// ---------- app ----------
function start() {
  S.mounted = true;
  const search = h('input', { class: 'search', type: 'search', placeholder: 'Buscar', oninput: e => { S.q = e.target.value.toLowerCase(); renderList(); } });
  const bell = h('button', { class: 'btn', title: 'Avisos', onclick: askNotify }, '🔔');
  const list = h('div', { class: 'screen', id: 'sList' },
    h('div', { class: 'nav' }, h('div', { class: 'bar' }, h('button', { class: 'btn', onclick: logout }, 'Sair'), bell), h('div', { class: 'big' }, 'Conversas'), search),
    h('div', { class: 'rows', id: 'rows' }));
  const thread = h('div', { class: 'screen off', id: 'sThread' });
  const bg = h('div', { class: 'bg', id: 'bg', onclick: closeSheet });
  root().replaceChildren(list, thread, bg, h('div', { class: 'sheet', id: 'sheet' }), h('div', { class: 'viewer', id: 'viewer', onclick: () => $('#viewer').classList.remove('on') }));
  pullToRefresh($('#rows'));
  loadChats(true); S.tList = setInterval(() => { if (!S.cur) loadChats(); }, 8000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.mounted) { S.cur ? pollThread() : loadChats(); } });
  if (isIOS && !standalone() && !ls.get('fl_hint_off', false)) {
    const b = h('div', { class: 'banner' }, h('div', {}, 'Para instalar como app: toque em ', h('b', {}, 'Compartilhar'), ' e depois em ', h('b', {}, 'Adicionar à Tela de Início'), '.'), h('button', { 'aria-label': 'Fechar', onclick: () => { ls.set('fl_hint_off', true); b.remove(); } }, '×'));
    $('#rows').before(b);
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (window.visualViewport) { const fit = () => { document.documentElement.style.setProperty('--vh', window.visualViewport.height + 'px'); window.scrollTo(0, 0); }; window.visualViewport.addEventListener('resize', fit); fit(); }
}
async function logout() { if (!confirm('Sair do app neste aparelho?')) return; try { await api('logout', {}); } catch (e) {} toLogin(); }
function askNotify() {
  unlockAudio();
  if (!('Notification' in window)) { toast(isIOS && !standalone() ? 'Instale o app na Tela de Início para receber avisos' : 'Este navegador não suporta avisos'); return; }
  if (Notification.permission === 'granted') { toast('Avisos já estão ativos'); return; }
  Notification.requestPermission().then(p => toast(p === 'granted' ? 'Avisos ativados' : 'Avisos não permitidos')).catch(() => {});
}

async function loadChats(first) {
  try {
    const rows = await api('chats'); S.chats = rows;
    const unread = rows.reduce((a, c) => a + (+c.unread_admin || 0), 0);
    if (S.prevUnread !== null && unread > S.prevUnread) {
      const n = rows.filter(c => +c.unread_admin > 0).sort((a, b) => b.last_at - a.last_at)[0];
      if (n && !(S.cur && S.cur.id === n.id)) alertNew('Nova mensagem de ' + n.name, preview(n));
    }
    S.prevUnread = unread; setBadge(unread); renderList();
  } catch (e) { if (first) { const r = $('#rows'); if (r) r.replaceChildren(h('div', { class: 'empty' }, e.message)); } }
}
function renderList() {
  const rows = $('#rows'); if (!rows) return;
  const q = S.q, list = S.chats.filter(c => !q || ((c.name || '') + ' ' + (c.phone || '') + ' ' + (c.last_body || '')).toLowerCase().includes(q));
  const keep = rows.querySelector('.ptr');
  rows.replaceChildren(...(keep ? [keep] : []), ...(list.length ? list.map(rowEl) : [h('div', { class: 'empty' }, S.chats.length ? 'Nada encontrado.' : 'Nenhuma conversa ainda. Quando um cliente escrever no site, aparece aqui.')]));
}
function rowEl(c) {
  const un = +c.unread_admin || 0;
  return h('div', { class: 'row' + (un ? ' un' : '') + (+c.closed ? ' closed' : ''), onclick: () => openThread(c) }, avatar(c.name),
    h('div', { class: 'mid' }, h('div', { class: 'top' }, h('div', { class: 'nm' }, c.name || 'Cliente', +c.closed ? h('span', { class: 'tag' }, 'encerrada') : null), h('div', { class: 'tm' }, fmtTime(c.last_at))),
      h('div', { class: 'pv' }, h('span', {}, preview(c)), un ? h('div', { class: 'badge' }, un) : null)));
}
function pullToRefresh(el) {
  let y0 = null, dy = 0; const ind = h('div', { class: 'ptr' }, ''); el.prepend(ind);
  el.addEventListener('touchstart', e => { y0 = el.scrollTop <= 0 ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  el.addEventListener('touchmove', e => { if (y0 === null) return; dy = Math.max(0, e.touches[0].clientY - y0); if (dy > 0 && el.scrollTop <= 0) { el.style.transform = `translateY(${Math.min(dy / 2, 60)}px)`; ind.textContent = dy > 120 ? 'Solte para atualizar' : '↓ Puxe para atualizar'; } }, { passive: true });
  el.addEventListener('touchend', async () => { if (y0 === null) return; el.style.transition = 'transform .25s'; el.style.transform = ''; setTimeout(() => el.style.transition = '', 260); if (dy > 120) { ind.textContent = ''; await loadChats(); } y0 = null; dy = 0; });
}

// ---------- conversa ----------
function openThread(c) {
  S.cur = c; S.last = 0; S.orders = []; S.firstPoll = true;
  const msgs = h('div', { class: 'msgs', id: 'msgs' });
  const ta = h('textarea', { rows: 1, placeholder: 'Mensagem', 'aria-label': 'Mensagem' });
  const send = h('button', { class: 'send', 'aria-label': 'Enviar' }, '↑');
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 120) + 'px'; send.classList.toggle('on', ta.value.trim().length > 0); };
  ta.addEventListener('input', grow);
  const doSend = async () => {
    const t = ta.value.trim(); if (!t) return; ta.value = ''; grow();
    try { await api('chat_send', { id: c.id, body: t }); await pollThread(true); } catch (e) { toast(e.message); ta.value = t; grow(); }
  };
  send.addEventListener('click', doSend);
  file.addEventListener('change', async () => {
    const f = file.files[0]; if (!f) return; const fd = new FormData(); fd.append('id', c.id); fd.append('file', f); toast('Enviando foto…');
    try { await api('chat_upload', fd); await pollThread(true); } catch (e) { toast(e.message); } file.value = '';
  });
  const phone = (c.phone || '').replace(/[^\d+]/g, '');
  const chips = h('div', { class: 'chips', id: 'chips' });
  const nav = h('div', { class: 'nav tnav' }, h('div', { class: 'bar' }, h('button', { class: 'btn', onclick: closeThread }, '‹ Conversas'),
    h('div', { class: 'ttl' }, h('b', {}, c.name || 'Cliente'), h('small', {}, c.phone || 'sem telefone')), h('div', { class: 'r' }, phone ? h('a', { class: 'btn', href: 'tel:' + phone, 'aria-label': 'Ligar', style: { textDecoration: 'none' } }, '📞') : null)));
  const th = $('#sThread'); th.replaceChildren(nav, chips, msgs, h('div', { class: 'composer' }, h('button', { class: 'plus', 'aria-label': 'Anexar', onclick: () => file.click() }, '＋'), ta, send), file);
  drawChips();
  th.classList.remove('off'); $('#sList').classList.add('under');
  pollThread(true); clearInterval(S.tThread); S.tThread = setInterval(() => pollThread(), 3000);
}
function drawChips() {
  const c = S.cur, chips = $('#chips'); if (!chips || !c) return;
  chips.replaceChildren(
    h('button', { class: 'chip pri', onclick: pixSheet }, '⚡ Cobrar Pix'), h('button', { class: 'chip', onclick: linkSheet }, '💳 Link de pagamento'),
    h('button', { class: 'chip', onclick: ordersSheet }, '🛒 Pedidos' + (S.orders.length ? ` (${S.orders.length})` : '')),
    h('button', { class: 'chip', onclick: toggleClosed }, +c.closed ? '↩︎ Reabrir' : '✓ Encerrar'));
}
function closeThread() {
  clearInterval(S.tThread); S.cur = null; $('#sThread').classList.add('off'); $('#sList').classList.remove('under'); loadChats();
}
async function toggleClosed() {
  const c = S.cur; const closed = +c.closed ? 0 : 1;
  try { await api('chat_close', { id: c.id, closed }); c.closed = closed; drawChips(); toast(closed ? 'Conversa encerrada' : 'Conversa reaberta'); } catch (e) { toast(e.message); }
}
async function pollThread(force) {
  const c = S.cur; if (!c || (document.hidden && !force)) return;
  try {
    const r = await api('chat_messages', null, `&id=${c.id}&after=${S.last}`);
    if (!S.cur || S.cur.id !== c.id) return;
    S.orders = r.orders || []; const box = $('#msgs'); if (!box) return;
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 140; let incoming = false;
    for (const m of r.messages) {
      const prev = S.lastMsg; S.lastMsg = m;
      if (!prev || m.created_at - prev.created_at > 900) box.append(h('div', { class: 'stamp' }, stampText(m.created_at)));
      box.append(bubble(m)); S.last = Math.max(S.last, +m.id); if (m.sender === 'user' && !S.firstPoll) incoming = true;
    }
    if (r.messages.length && (near || S.firstPoll || force)) box.scrollTop = box.scrollHeight;
    if (incoming) alertNew('Mensagem de ' + c.name, (r.messages.filter(m => m.sender === 'user').pop() || {}).body || 'Nova mensagem');
    S.firstPoll = false; drawChips();
  } catch (e) { /* mantem a tela; tenta no proximo ciclo */ }
}
function bubble(m) {
  const meta = m.meta || {}, mine = m.sender === 'admin', side = mine ? 'me' : 'them';
  if (m.type === 'image') {
    const img = h('img', { class: 'pic', src: '../' + meta.url, alt: 'foto', loading: 'lazy' });
    img.addEventListener('click', () => { const v = $('#viewer'); v.replaceChildren(h('img', { src: '../' + meta.url, alt: '' }), h('button', { 'aria-label': 'Fechar' }, '×')); v.classList.add('on'); });
    return h('div', { class: 'm media ' + side }, img);
  }
  if (m.type === 'file') return h('div', { class: 'card ' + side }, h('div', { class: 't' }, '📦 ' + (meta.name || 'arquivo')), h('div', { class: 'sm' }, ((meta.size || 0) / 1048576).toFixed(1) + ' MB · modelo 3D do cliente'),
    h('div', { class: 'acts' }, h('a', { class: 'pill', href: '../admin/api.php?a=download&id=' + m.id }, '⬇ Baixar')));
  if (m.type === 'order') return h('div', { class: 'sys' }, '🛒 ' + m.body);
  if (m.type === 'paid') return h('div', { class: 'm them' }, m.body);
  if (m.type === 'link') return h('div', { class: 'card ' + side }, h('div', { class: 't' }, '💳 ' + (m.body || 'Link de pagamento')), meta.amount > 0 ? h('div', { class: 'amt' }, brl(meta.amount)) : null,
    h('div', { class: 'acts' }, h('a', { class: 'pill', href: meta.url, target: '_blank', rel: 'noopener' }, 'Abrir link')));
  if (m.type === 'pix') {
    const qr = h('div', { class: 'qr' }); loadQR().then(() => { try { new QRCode(qr, { text: meta.payload, width: 150, height: 150, correctLevel: QRCode.CorrectLevel.M }); } catch (e) {} }).catch(() => qr.replaceWith(h('div', { class: 'sm' }, 'QR indisponível: use o código abaixo.')));
    const copy = h('button', { class: 'pill g' }, 'Copiar código');
    copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(meta.payload); copy.textContent = 'Copiado ✓'; } catch (e) { prompt('Copie o código Pix:', meta.payload); } });
    return h('div', { class: 'card ' + side }, h('div', { class: 't' }, '⚡ Pix' + (meta.order ? ' · ' + meta.order : '')), h('div', { class: 'amt' }, brl(meta.amount)), h('div', { class: 'sm' }, m.body), qr, h('code', {}, meta.payload), h('div', { class: 'acts' }, copy));
  }
  return h('div', { class: 'm ' + side }, m.body);
}

// ---------- folhas (bottom sheets) ----------
function openSheet(...kids) { $('#sheet').replaceChildren(h('div', { class: 'grab' }), ...kids); $('#bg').classList.add('on'); requestAnimationFrame(() => $('#sheet').classList.add('on')); }
function closeSheet() { $('#sheet').classList.remove('on'); $('#bg').classList.remove('on'); }
const num = v => parseFloat(String(v || '').replace(/\./g, '').replace(',', '.')) || parseFloat(String(v || '').replace(',', '.')) || 0;
function pixSheet() {
  const c = S.cur; const sel = h('select', {}, h('option', { value: '' }, 'Sem pedido vinculado'), ...S.orders.map(o => h('option', { value: o.code }, `${o.code} · ${brl(+o.total + +o.shipping)} (${o.status})`)));
  const amt = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0,00' }); const note = h('input', { type: 'text', placeholder: 'Ex.: Pedido + frete' }); const err = h('div', { class: 'err' });
  sel.addEventListener('change', () => { const o = S.orders.find(x => x.code === sel.value); if (o) amt.value = (+o.total + +o.shipping).toFixed(2).replace('.', ','); });
  const go = h('button', { class: 'cta', style: { marginTop: '14px' } }, 'Enviar cobrança');
  go.addEventListener('click', async () => {
    const v = num(amt.value); if (v <= 0) { err.textContent = 'Informe o valor'; return; } go.disabled = true; err.textContent = '';
    try { await api('chat_pix', { id: c.id, amount: v, order: sel.value, note: note.value }); closeSheet(); await pollThread(true); toast('Pix enviado ⚡'); } catch (e) { err.textContent = e.message; go.disabled = false; }
  });
  openSheet(h('h3', {}, 'Cobrar via Pix'), h('label', {}, 'Pedido'), sel, h('label', {}, 'Valor (R$)'), amt, h('label', {}, 'Descrição (opcional)'), note, err, go);
}
function linkSheet() {
  const c = S.cur; const url = h('input', { type: 'url', placeholder: 'https://…', inputmode: 'url', autocapitalize: 'off' }); const amt = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0,00' });
  const note = h('input', { type: 'text', placeholder: 'Ex.: Pague pelo Mercado Pago' }); const err = h('div', { class: 'err' }); const go = h('button', { class: 'cta', style: { marginTop: '14px' } }, 'Enviar link');
  go.addEventListener('click', async () => {
    if (!/^https:\/\//i.test(url.value.trim())) { err.textContent = 'O link precisa começar com https://'; return; } go.disabled = true; err.textContent = '';
    try { await api('chat_link', { id: c.id, url: url.value.trim(), amount: num(amt.value), note: note.value }); closeSheet(); await pollThread(true); toast('Link enviado'); } catch (e) { err.textContent = e.message; go.disabled = false; }
  });
  openSheet(h('h3', {}, 'Link de pagamento'), h('label', {}, 'Link (https)'), url, h('label', {}, 'Valor (opcional)'), amt, h('label', {}, 'Descrição (opcional)'), note, err, go);
}
function ordersSheet() {
  const L = { novo: 'Novo', aguardando: 'Aguardando pagamento', pago: 'Pago', producao: 'Em produção', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado' };
  openSheet(h('h3', {}, 'Pedidos do cliente'), ...(S.orders.length ? S.orders.map(o => h('div', { class: 'ordr' }, h('div', {}, h('b', {}, o.code), h('br'), h('small', {}, L[o.status] || o.status)), h('div', {}, brl(+o.total + +o.shipping), h('br'), h('small', {}, +o.shipping ? 'c/ frete ' + brl(o.shipping) : 'sem frete')))) : [h('div', { class: 'empty' }, 'Este cliente ainda não tem pedidos.')]));
}

// ---------- inicio ----------
(async function boot() {
  try { const r = await api('me'); S.csrf = r.csrf; S.user = r.user; if (r.scope === 'admin') { /* login completo no mesmo navegador: o app so usa as rotas do chat */ } start(); }
  catch (e) { toLogin(); }
})();
