'use strict';
// Painel admin For Luna 3D Lab - shell, API e paginas base. Modulos ERP se registram via Admin.registerPage (erp.js).
(() => {
  const pages = [];
  const S = { cur: null, cleanup: null, timer: null, unread: 0, ordersNew: 0, openChat: null, openOrder: null, started: false, qrP: null };
  const TITLE = 'Painel — For Luna 3D Lab';
  const ST = { novo: 'Novo', aguardando: 'Aguardando pagamento', pago: 'Pago', producao: 'Em produção', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado' };

  // ---------- helpers ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag); let pending;
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') pending = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
    if (pending !== undefined) el.value = pending;
    return el;
  }
  const $ = (s, r = document) => r.querySelector(s);
  const money = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const fmtDate = ts => ts ? new Date(ts * 1000).toLocaleDateString('pt-BR') : '';
  const fmtDateTime = ts => ts ? new Date(ts * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const fmtTime = ts => new Date(ts * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const imgSrc = u => /^uploads\//.test(u || '') && !u.includes('..') ? '../' + u : (/^https?:\/\//.test(u || '') ? u : '');
  const safeUrl = u => /^https:\/\//i.test(u || '') ? u : '';
  function toast(msg, bad) { const e = h('div', { class: 'toast' + (bad ? ' err' : '') }, msg); document.body.append(e); setTimeout(() => e.remove(), 3000); }
  const field = (label, input, hint) => h('div', { class: 'field' }, h('label', {}, label), input, hint && h('small', { class: 'mut' }, hint));
  const loading = () => h('div', { class: 'loading' }, 'Carregando…');
  const tag = (s) => h('span', { class: 'tag ' + s }, ST[s] || s);

  async function api(action, body = null, qs = '') {
    const opt = { credentials: 'same-origin', headers: { 'X-CSRF': Admin.csrf || '' } };
    if (body instanceof FormData) { opt.method = 'POST'; opt.body = body; }
    else if (body !== null && body !== undefined) { opt.method = 'POST'; opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    let r, j;
    try { r = await fetch(`api.php?a=${action}${qs}`, opt); j = await r.json(); } catch (e) { j = { error: 'Erro de conexão ou resposta inválida' }; r = r || { status: 0, ok: false }; }
    if (r.status === 401 && action !== 'login') { showLogin(); throw new Error(j.error || 'Sessão expirada'); }
    if (!r.ok || j.error) throw new Error(j.error || 'Erro');
    return j;
  }

  function modal(title, body, { wide = false, buttons = [], onclose } = {}) {
    const close = () => { ov.remove(); document.removeEventListener('keydown', esc); onclose && onclose(); };
    const esc = e => { if (e.key === 'Escape') close(); };
    const ov = h('div', { class: 'ov', onmousedown: e => { if (e.target === ov) close(); } },
      h('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'mh' }, h('h2', {}, title), h('button', { class: 'x', 'aria-label': 'Fechar', onclick: close }, '✕')),
        h('div', { class: 'mb' }, body), buttons.length ? h('div', { class: 'mf' }, ...buttons) : null));
    document.addEventListener('keydown', esc); document.body.append(ov);
    return { close, el: ov };
  }
  const ask = msg => Promise.resolve(confirm(msg));
  // imagem que nao carrega (arquivo removido): troca por um icone neutro em vez do icone de imagem quebrada
  document.addEventListener('error', e => { const im = e.target; if (!im || im.tagName !== 'IMG' || im.dataset.fb) return; im.dataset.fb = '1'; im.src = '../assets/icons/impressora.png'; im.style.objectFit = 'contain'; }, true);

  // ---------- notificacoes ----------
  let blink = null;
  function beep() { if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return; try { const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = 820; g.gain.value = .06; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + .15); } catch (e) {} }
  function setTitle() { document.title = (S.unread ? `(${S.unread}) ` : '') + TITLE; }
  function notify() {
    beep(); clearInterval(blink); let n = 0;
    blink = setInterval(() => { document.title = n++ % 2 ? (S.unread ? `(${S.unread}) ` : '') + TITLE : '💬 Nova mensagem!'; if (n > 12 || document.hasFocus()) { clearInterval(blink); setTitle(); } }, 900);
  }
  async function pollStats() {
    try {
      const s = await api('stats'); const was = S.unread;
      S.unread = s.unread; S.ordersNew = s.orders_new; setBadges(); setTitle();
      if (s.unread > was && S.cur !== 'chat') notify();
    } catch (e) {}
  }

  // ---------- shell ----------
  const root = () => $('#root');
  function showLogin(msg) {
    clearInterval(S.timer); S.cleanup && S.cleanup(); S.cleanup = null; S.cur = null; S.started = false; Admin.csrf = '';
    const err = h('div', { class: 'err' }, msg || '');
    const u = h('input', { type: 'email', placeholder: 'E-mail', autocomplete: 'username', autofocus: true }), p = h('input', { type: 'password', placeholder: 'Senha', autocomplete: 'current-password' });
    const btn = h('button', { class: 'btn sun', style: { justifyContent: 'center' } }, 'Entrar');
    const form = h('form', { onsubmit: async e => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true;
      try {
        const r = await api('login', { user: u.value.trim(), pass: p.value });
        if (r.need_code) return askCode(r.email);
        Admin.csrf = r.csrf; Admin.user = r.user; buildShell();
      }
      catch (x) { err.textContent = x.message; btn.disabled = false; p.value = ''; p.focus(); }
    } }, h('img', { class: 'logo', src: '../assets/logo.png?v=3', alt: 'For Luna 3D Lab' }), h('h1', {}, 'Painel ', h('span', { class: 'grad' }, 'Administrativo')), h('p', {}, 'Acesso restrito à equipe.'), u, p, err, btn, h('a', { href: '#', class: 'forgot', onclick: e => { e.preventDefault(); forgot(u.value.trim()); } }, 'Esqueci minha senha'));
    root().replaceChildren(h('div', { class: 'login' }, form));
  }
  // esqueci a senha: 1) e-mail -> codigo  2) codigo + nova senha
  function forgot(email0) {
    const err = h('div', { class: 'err' }), info = h('div', { class: 'hint' });
    const em = h('input', { type: 'email', placeholder: 'Seu e-mail de administrador', value: email0 || '', autocomplete: 'username', autofocus: true });
    const btn = h('button', { class: 'btn sun', style: { justifyContent: 'center' } }, 'Enviar código');
    const back = h('a', { href: '#', class: 'forgot', onclick: e => { e.preventDefault(); showLogin(); } }, '← Voltar ao login');
    const form = h('form', { onsubmit: async e => { e.preventDefault(); err.textContent = ''; btn.disabled = true;
      try { await api('forgot', { email: em.value.trim() }); stepTwo(em.value.trim()); } catch (x) { err.textContent = x.message; btn.disabled = false; } } },
      h('img', { class: 'logo', src: '../assets/logo.png?v=3', alt: 'For Luna 3D Lab' }), h('h1', {}, 'Recuperar ', h('span', { class: 'grad' }, 'senha')),
      h('p', {}, 'Informe seu e-mail. Se ele for o do administrador, enviaremos um código de 6 dígitos.'), em, err, info, btn, back);
    root().replaceChildren(h('div', { class: 'login' }, form));
  }
  function stepTwo(email) {
    const err = h('div', { class: 'err' });
    const c = h('input', { placeholder: '000000', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, autofocus: true, style: { textAlign: 'center', letterSpacing: '.5em', fontSize: '1.3rem' } });
    const p1 = h('input', { type: 'password', placeholder: 'Nova senha (10+ caracteres)', autocomplete: 'new-password' }), p2 = h('input', { type: 'password', placeholder: 'Repita a nova senha', autocomplete: 'new-password' });
    const btn = h('button', { class: 'btn sun', style: { justifyContent: 'center' } }, 'Redefinir senha');
    const form = h('form', { onsubmit: async e => { e.preventDefault(); err.textContent = '';
      if (p1.value.length < 10) { err.textContent = 'A senha precisa de 10+ caracteres'; return; }
      if (p1.value !== p2.value) { err.textContent = 'As senhas não conferem'; return; }
      btn.disabled = true;
      try { await api('reset', { email, code: c.value, password: p1.value }); showLogin('Senha alterada! Entre com a nova senha.'); }
      catch (x) { err.textContent = x.message; btn.disabled = false; } } },
      h('img', { class: 'logo', src: '../assets/logo.png?v=3', alt: 'For Luna 3D Lab' }), h('h1', {}, 'Nova ', h('span', { class: 'grad' }, 'senha')),
      h('p', {}, 'Se o e-mail estiver correto, o código chegou (vale 15 minutos). Veja também o spam.'), c, p1, p2, err, btn,
      h('a', { href: '#', class: 'forgot', onclick: e => { e.preventDefault(); forgot(email); } }, 'Reenviar código'));
    root().replaceChildren(h('div', { class: 'login' }, form));
  }
  // segunda etapa: codigo de 6 digitos enviado por e-mail
  function askCode(email) {
    const err = h('div', { class: 'err' }), info = h('div', { class: 'hint' });
    const c = h('input', { placeholder: '000000', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, autofocus: true, style: { textAlign: 'center', letterSpacing: '.5em', fontSize: '1.4rem' } });
    const btn = h('button', { class: 'btn sun', style: { justifyContent: 'center' } }, 'Verificar');
    const resend = h('button', { type: 'button', class: 'btn ghost', style: { justifyContent: 'center' }, onclick: async () => {
      err.textContent = ''; info.textContent = '';
      try { await api('login_resend', {}); info.textContent = 'Novo código enviado.'; } catch (x) { err.textContent = x.message; }
    } }, 'Reenviar código');
    const form = h('form', { onsubmit: async e => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true;
      try { const r = await api('login_verify', { code: c.value }); Admin.csrf = r.csrf; Admin.user = r.user; buildShell(); }
      catch (x) { err.textContent = x.message; btn.disabled = false; c.value = ''; c.focus(); if (/Faca login|expirado/i.test(x.message)) setTimeout(() => showLogin(x.message), 1200); }
    } }, h('img', { class: 'logo', src: '../assets/logo.png?v=3', alt: 'For Luna 3D Lab' }), h('h1', {}, 'Verificação ', h('span', { class: 'grad' }, 'em duas etapas')),
      h('p', {}, `Enviamos um código de 6 dígitos para ${email}. Ele vale por 10 minutos.`), c, err, info, btn, resend);
    root().replaceChildren(h('div', { class: 'login' }, form));
  }

  function buildShell() {
    const nav = h('nav', { class: 'nav', id: 'nav' });
    const side = h('aside', { class: 'side', id: 'side' }, h('div', { class: 'brand' }, h('img', { src: '../assets/logo.png?v=3', alt: '' }), h('div', {}, h('b', {}, 'Painel'), h('small', {}, 'For Luna 3D Lab'))), nav,
      h('div', { class: 'foot' }, h('span', {}, '👤 ', Admin.user), h('a', { href: '../', target: '_blank' }, '↗ Ver loja')));
    const bar = h('div', { class: 'bar' }, h('button', { class: 'burger', onclick: () => side.classList.toggle('open') }, '☰'), h('b', { id: 'ptitle' }, 'Painel'));
    root().replaceChildren(h('div', { class: 'app' }, side, h('div', { class: 'main' }, bar, h('div', { id: 'page' }))));
    S.started = true; renderNav();
    const want = location.hash.slice(1); go(pages.find(p => p.id === want) ? want : 'dashboard');
    pollStats(); clearInterval(S.timer); S.timer = setInterval(pollStats, 5000);
  }
  function renderNav() {
    const nav = $('#nav'); if (!nav) return;
    nav.replaceChildren(...pages.slice().sort((a, b) => (a.order || 100) - (b.order || 100)).map(p =>
      h('a', { 'data-id': p.id, class: S.cur === p.id ? 'on' : '', onclick: () => { go(p.id); $('#side').classList.remove('open'); } },
        h('span', { class: 'ic' }, /\.(png|svg|webp)$/.test(p.icon || '') ? h('img', { src: p.icon, alt: '' }) : (p.icon || '•')), p.label, h('span', { class: 'bd', 'data-badge': p.id, style: { display: 'none' } }))));
    setBadges();
  }
  function setBadge(id, n, red) { const b = document.querySelector(`[data-badge="${id}"]`); if (!b) return; b.textContent = n; b.style.display = n ? '' : 'none'; b.classList.toggle('red', !!red); }
  function setBadges() { setBadge('chat', S.unread, true); setBadge('pedidos', S.ordersNew); }

  function go(id) {
    const p = pages.find(x => x.id === id) || pages[0]; if (!p || !$('#page')) return;
    if (S.cleanup) { try { S.cleanup(); } catch (e) {} S.cleanup = null; }
    S.cur = p.id; history.replaceState(null, '', '#' + p.id);
    document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.dataset.id === p.id));
    const t = $('#ptitle'); if (t) t.textContent = p.label;
    const c = h('div'); $('#page').replaceChildren(c);
    Promise.resolve().then(() => p.render(c)).then(fn => { if (typeof fn === 'function') { if (S.cur === p.id) S.cleanup = fn; else fn(); } })
      .catch(e => c.replaceChildren(h('div', { class: 'empty' }, 'Erro ao abrir: ' + e.message)));
  }
  function registerPage(p) {
    const i = pages.findIndex(x => x.id === p.id); if (i >= 0) pages[i] = p; else pages.push(p);
    if (S.started) renderNav();
  }
  function pageHead(title, ...actions) { return h('div', { class: 'ph' }, h('h1', {}, title), h('span', { class: 'sp' }), ...actions); }
  const icoImg = n => h('img', { src: `../assets/icons/${n}.png`, alt: '' });

  const Admin = { api, h, toast, money, fmtDate, fmtDateTime, registerPage, go, user: '', csrf: '', modal, confirm: ask, field, setBadge, imgSrc, pageHead,
    start() {
      pollMe();
      addEventListener('hashchange', () => { const id = location.hash.slice(1); if (S.started && id !== S.cur && pages.find(p => p.id === id)) go(id); });
    } };
  window.Admin = Admin;
  // inicia apos o DOM (erp.js, se existir, ja registrou suas paginas; 404 nao quebra nada)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => Admin.start()); else Admin.start();
  async function pollMe() {
    try { const r = await api('me'); Admin.csrf = r.csrf; Admin.user = r.user; buildShell(); } catch (e) { if (!$('.login')) showLogin(); }
  }

  // ---------- Dashboard ----------
  registerPage({ id: 'dashboard', label: 'Dashboard', icon: '📊', order: 10, async render(c) {
    const wrap = h('div', {}, loading()); c.append(wrap); let t;
    async function load() {
      try {
        const [s, orders, chats] = await Promise.all([api('stats'), api('orders'), api('chats')]);
        const card = (ic, v, l, hot) => h('div', { class: 'stat' + (hot ? ' hot' : '') }, h('div', { class: 'ic' }, ic), h('div', {}, h('b', {}, v), h('span', {}, l)));
        const unreadChats = chats.filter(x => +x.unread_admin > 0);
        wrap.replaceChildren(pageHead('Dashboard', h('button', { class: 'btn sm', onclick: load }, '↻ Atualizar')),
          h('div', { class: 'stats' }, card(icoImg('chat'), s.unread, 'Mensagens não lidas', s.unread > 0), card(icoImg('sacola'), s.orders_new, 'Pedidos novos', s.orders_new > 0), card(icoImg('carrinho'), s.orders_total, 'Pedidos no total'),
            card(icoImg('cartao'), money(s.revenue), 'Faturamento (pago+)'), card(icoImg('impressora'), s.products, 'Produtos'), card(icoImg('suporte'), s.chats, 'Conversas abertas')),
          h('div', { class: 'cols' },
            h('div', { class: 'card' }, h('h3', {}, 'Últimos pedidos'), orders.length ? h('div', { class: 'tw', style: { border: 0 } }, h('table', {}, h('thead', {}, h('tr', {}, ...['Pedido', 'Cliente', 'Total', 'Status'].map(x => h('th', {}, x)))),
              h('tbody', {}, ...orders.slice(0, 8).map(o => h('tr', { class: 'click', onclick: () => { S.openOrder = o.id; go('pedidos'); } }, h('td', {}, h('b', {}, o.code), h('div', { class: 'mut small' }, fmtDateTime(o.created_at))), h('td', {}, o.name), h('td', {}, money(+o.total + +o.shipping)), h('td', {}, tag(o.status))))))) : h('div', { class: 'empty' }, 'Nenhum pedido ainda.')),
            h('div', { class: 'card' }, h('h3', {}, 'Conversas aguardando resposta'), unreadChats.length ? h('div', {}, ...unreadChats.slice(0, 8).map(x => h('div', { class: 'ci', style: { cursor: 'pointer' }, onclick: () => { S.openChat = x.id; go('chat'); } },
              h('div', { class: 'av' }, (x.name || '?')[0].toUpperCase()), h('div', { class: 'tx' }, h('b', {}, x.name, h('time', {}, fmtDateTime(x.last_at))), h('p', {}, previewOf(x))), h('span', { class: 'un' }, x.unread_admin)))) : h('div', { class: 'empty' }, 'Tudo respondido ✨'))));
      } catch (e) { wrap.replaceChildren(h('div', { class: 'empty' }, e.message)); }
    }
    await load(); t = setInterval(load, 10000); return () => clearInterval(t);
  } });
  const previewOf = x => ({ image: '📷 Imagem', file: '📦 Arquivo 3D', pix: '⚡ Cobrança Pix', link: '💳 Link de pagamento', order: '🛒 Novo pedido' }[x.last_type] || x.last_body || '');

  // ---------- Pedidos ----------
  registerPage({ id: 'pedidos', label: 'Pedidos', icon: '🛒', order: 20, async render(c) {
    const wrap = h('div', {}, loading()); c.append(wrap); let orders = [], filter = 'all', q = '';
    const list = h('div');
    function draw() {
      const rows = orders.filter(o => (filter === 'all' || o.status === filter) && (!q || (o.code + o.name + o.phone).toLowerCase().includes(q)));
      list.replaceChildren(rows.length ? h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, ...['Pedido', 'Data', 'Cliente', 'Itens', 'Total', 'Status'].map(x => h('th', {}, x)))),
        h('tbody', {}, ...rows.map(o => h('tr', { class: 'click', onclick: () => detail(o) }, h('td', {}, h('b', {}, o.code)), h('td', {}, fmtDateTime(o.created_at)), h('td', {}, o.name, h('div', { class: 'mut small' }, o.phone)),
          h('td', {}, (o.items || []).reduce((a, i) => a + i.qty, 0)), h('td', {}, money(+o.total + +o.shipping)), h('td', {}, tag(o.status))))))) : h('div', { class: 'empty' }, 'Nenhum pedido.'));
    }
    function chips() { const cnt = s => s === 'all' ? orders.length : orders.filter(o => o.status === s).length;
      return h('div', { class: 'chips' }, ...['all', ...Object.keys(ST)].map(s => h('button', { class: 'chip' + (filter === s ? ' on' : ''), onclick: () => { filter = s; wrap.replaceChildren(...top()); } }, (s === 'all' ? 'Todos' : ST[s]) + ` (${cnt(s)})`))); }
    const top = () => [pageHead('Pedidos', h('input', { class: 'search', type: 'search', placeholder: 'Buscar código, nome, telefone…', value: q, oninput: e => { q = e.target.value.toLowerCase(); draw(); } }), h('button', { class: 'btn sm', onclick: reload }, '↻')), chips(), list]
    async function reload() { try { orders = await api('orders'); wrap.replaceChildren(...top()); draw(); } catch (e) { toast(e.message, 1); } }
    function detail(o) {
      const ship = h('input', { type: 'number', min: 0, step: '0.01', value: o.shipping || 0 }), st = h('select', {}, ...Object.entries(ST).map(([k, v]) => h('option', { value: k, selected: k === o.status }, v))), notify = h('input', { type: 'checkbox', checked: true });
      const wa = (o.phone || '').replace(/\D/g, '');
      const m = modal('Pedido ' + o.code, h('div', {}, h('dl', { class: 'kv' }, h('dt', {}, 'Data'), h('dd', {}, fmtDateTime(o.created_at)), h('dt', {}, 'Cliente'), h('dd', {}, o.name), h('dt', {}, 'WhatsApp'), h('dd', {}, o.phone, wa ? [' · ', h('a', { href: 'https://wa.me/' + (wa.length <= 11 ? '55' + wa : wa), target: '_blank', rel: 'noopener' }, 'abrir')] : ''),
        h('dt', {}, 'E-mail'), h('dd', {}, o.email || '—'), h('dt', {}, 'Endereço'), h('dd', {}, o.address || '—'), h('dt', {}, 'Observações'), h('dd', {}, o.notes || '—')),
        h('div', { class: 'tw', style: { marginBottom: '14px' } }, h('table', {}, h('thead', {}, h('tr', {}, ...['Item', 'Qtd', 'Unit.', 'Subtotal'].map(x => h('th', {}, x)))),
          h('tbody', {}, ...(o.items || []).map(i => h('tr', {}, h('td', {}, i.name), h('td', {}, i.qty), h('td', {}, money(i.price)), h('td', {}, money(i.price * i.qty))))))),
        h('div', { class: 'row2' }, field('Status', st), field('Frete (R$)', ship)), h('div', { class: 'chk' }, notify, h('label', {}, 'Avisar o cliente no chat')),
        h('div', {}, h('b', {}, 'Total: ' + money(+o.total + +ship.value)), h('span', { class: 'mut small' }, ` (itens ${money(o.total)})`))),
        { wide: true, buttons: [h('button', { class: 'btn red', onclick: async () => { if (!await ask('Excluir o pedido ' + o.code + '?')) return; try { await api('order_delete', { id: o.id }); m.close(); toast('Pedido excluído'); reload(); } catch (e) { toast(e.message, 1); } } }, 'Excluir'),
          o.chat_id ? h('button', { class: 'btn moon', onclick: () => { m.close(); S.openChat = o.chat_id; go('chat'); } }, '💬 Abrir chat') : null,
          h('button', { class: 'btn sun', onclick: async () => { try { await api('order_update', { id: o.id, status: st.value, shipping: +ship.value || 0, notify: notify.checked }); m.close(); toast('Pedido atualizado ✓'); reload(); pollStats(); } catch (e) { toast(e.message, 1); } } }, 'Salvar')] });
    }
    await reload();
    if (S.openOrder) { const o = orders.find(x => x.id == S.openOrder); S.openOrder = null; if (o) detail(o); }
  } });

  // ---------- Chat ----------
  const loadQR = () => S.qrP || (S.qrP = new Promise((ok, no) => { if (window.QRCode) return ok(); const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js'; s.onload = ok; s.onerror = no; document.head.append(s); }));
  registerPage({ id: 'chat', label: 'Chat', icon: '💬', order: 30, async render(c) {
    let sel = S.openChat, last = 0, orders = [], chats = [], busy = false, gen = 0, timer;
    S.openChat = null;
    const listEl = h('div', { class: 'list' }), view = h('div', { class: 'cv' });
    const box = h('div', { class: 'cl' }, listEl, view); c.append(pageHead('Chat com clientes'), box);
    const cur = () => chats.find(x => x.id == sel);
    function drawList() {
      listEl.replaceChildren(...(chats.length ? chats.map(x => h('div', { class: 'ci' + (x.id == sel ? ' on' : ''), onclick: () => select(x.id) }, h('div', { class: 'av' }, (x.name || '?')[0].toUpperCase()),
        h('div', { class: 'tx' }, h('b', {}, h('span', {}, x.name), h('time', {}, fmtDateTime(x.last_at))), h('p', {}, (+x.closed ? '🔒 ' : '') + previewOf(x))), +x.unread_admin ? h('span', { class: 'un' }, x.unread_admin) : null)) : [h('div', { class: 'empty' }, 'Nenhuma conversa ainda.')]));
    }
    async function loadChats() { try { chats = await api('chats'); drawList(); } catch (e) {} }
    const msgsEl = h('div', { class: 'cm' }), inp = h('input', { type: 'text', placeholder: 'Escreva uma resposta…', maxlength: 2000, onkeydown: e => { if (e.key === 'Enter') send(); } });
    const fileIn = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => { const f = fileIn.files[0]; if (!f) return; const fd = new FormData(); fd.append('id', sel); fd.append('file', f); toast('Enviando imagem…'); try { await api('chat_upload', fd); await loadMsgs(); } catch (e) { toast(e.message, 1); } fileIn.value = ''; } });
    const head = h('div', { class: 'hd' });
    function drawHead() {
      const x = cur(); if (!x) return;
      head.replaceChildren(h('button', { class: 'back', onclick: () => { box.classList.remove('view'); } }, '←'), h('div', { class: 'nm' }, h('b', {}, x.name), h('small', {}, x.phone || 'sem telefone')),
        h('button', { class: 'btn sm', onclick: async () => { try { await api('chat_close', { id: x.id, closed: +x.closed ? 0 : 1 }); await loadChats(); drawHead(); } catch (e) { toast(e.message, 1); } } }, +x.closed ? '🔓 Reabrir' : '🔒 Encerrar'),
        h('button', { class: 'btn sm red', onclick: async () => { if (!await ask('Excluir esta conversa e todas as mensagens?')) return; try { await api('chat_delete', { id: x.id }); sel = null; drawView(); await loadChats(); } catch (e) { toast(e.message, 1); } } }, '🗑'));
    }
    function drawView() {
      if (!sel) { view.replaceChildren(h('div', { class: 'none' }, 'Selecione uma conversa')); box.classList.remove('view'); return; }
      drawHead(); view.replaceChildren(head, msgsEl, h('div', { class: 'cc' }, h('button', { class: 'ib', title: 'Enviar imagem', onclick: () => fileIn.click() }, '📎'), fileIn, inp,
        h('button', { class: 'pill', onclick: pixModal }, '⚡ Pix'), h('button', { class: 'pill', onclick: linkModal }, '💳 Link'), h('button', { class: 'ib send', onclick: send }, '➤'))); box.classList.add('view');
    }
    function bubble(m) {
      const meta = m.meta || {}, t = h('time', {}, fmtTime(m.created_at)), side = m.sender === 'admin' ? 'admin' : 'user';
      if (m.type === 'image') return h('div', { class: 'm ' + side }, h('a', { href: imgSrc(meta.url), target: '_blank' }, h('img', { class: 'pic', src: imgSrc(meta.url), alt: 'imagem' })), t);
      if (m.type === 'file') return h('div', { class: 'm user' }, '📦 ' + meta.name + ` (${(meta.size / 1048576).toFixed(1)} MB)`, h('br'), h('a', { class: 'btn sm sun', href: `api.php?a=download&id=${m.id}` }, '⬇ Baixar'), t);
      if (m.type === 'order') return h('div', { class: 'm ord' }, '🛒 ' + m.body, t);
      if (m.type === 'paid') return h('div', { class: 'm user paid' }, '✅ ' + m.body, t);
      if (m.type === 'link') return h('div', { class: 'm pay' }, h('b', {}, '💳 ' + m.body), meta.amount > 0 ? h('div', { class: 'amt' }, money(meta.amount)) : null, safeUrl(meta.url) ? h('a', { href: safeUrl(meta.url), target: '_blank', rel: 'noopener', class: 'small' }, safeUrl(meta.url)) : null, t);
      if (m.type === 'pix') { const qr = h('div', { class: 'qr' }); loadQR().then(() => new QRCode(qr, { text: meta.payload, width: 150, height: 150, correctLevel: QRCode.CorrectLevel.M })).catch(() => qr.replaceWith(h('small', {}, 'QR indisponível')));
        return h('div', { class: 'm pay' }, h('b', {}, '⚡ Pix — ' + m.body), h('div', { class: 'amt' }, money(meta.amount)), meta.order ? h('small', {}, 'Pedido ' + meta.order) : null, qr, h('code', {}, meta.payload), t); }
      return h('div', { class: 'm ' + side }, m.body, t);
    }
    async function loadMsgs(reset) {
      if (!sel || busy) return; busy = true; const g = gen;
      try {
        const r = await api('chat_messages', null, `&id=${sel}&after=${reset ? 0 : last}`); if (g !== gen) return;
        orders = r.orders; const near = msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 120; let incoming = false;
        for (const m of r.messages) { last = Math.max(last, +m.id); msgsEl.append(bubble(m)); if (m.sender === 'user' && !reset) incoming = true; }
        if (r.messages.length && (near || reset)) msgsEl.scrollTop = msgsEl.scrollHeight;
        if (incoming) notify();
      } catch (e) { } finally { busy = false; }
    }
    function select(id) { sel = id; last = 0; gen++; busy = false; msgsEl.replaceChildren(); drawView(); drawList(); loadMsgs(true).then(loadChats); setTimeout(() => inp.focus(), 50); }
    async function send() { const t = inp.value.trim(); if (!t || !sel) return; inp.value = ''; try { await api('chat_send', { id: sel, body: t }); await loadMsgs(); msgsEl.scrollTop = msgsEl.scrollHeight; } catch (e) { toast(e.message, 1); inp.value = t; } }
    function pixModal() {
      const amt = h('input', { type: 'number', min: 0.01, step: '0.01', placeholder: '0,00' }), note = h('input', { placeholder: 'Ex.: Pedido + frete' }), err = h('div', { class: 'err' });
      const ord = h('select', { onchange: () => { const o = orders.find(x => x.code === ord.value); if (o) { amt.value = (+o.total + +o.shipping).toFixed(2); } } }, h('option', { value: '' }, '— sem pedido vinculado —'), ...orders.map(o => h('option', { value: o.code }, `${o.code} · ${money(+o.total + +o.shipping)} · ${ST[o.status] || o.status}`)));
      if (orders[0]) { ord.value = orders[0].code; amt.value = (+orders[0].total + +orders[0].shipping).toFixed(2); }
      const m = modal('Cobrar via Pix', h('div', {}, field('Pedido', ord), field('Valor (R$)', amt, 'Inclua o frete já combinado.'), field('Descrição', note), err),
        { buttons: [h('button', { class: 'btn sun', onclick: async () => { err.textContent = ''; try { await api('chat_pix', { id: sel, amount: +amt.value, order: ord.value, note: note.value }); m.close(); await loadMsgs(); msgsEl.scrollTop = msgsEl.scrollHeight; toast('Cobrança Pix enviada ✓'); } catch (e) { err.textContent = e.message; } } }, 'Enviar cobrança')] });
    }
    function linkModal() {
      const url = h('input', { placeholder: 'https://…' }), amt = h('input', { type: 'number', min: 0, step: '0.01' }), note = h('input', { placeholder: 'Link de pagamento' }), err = h('div', { class: 'err' });
      const m = modal('Enviar link de pagamento', h('div', {}, field('Link (https)', url), field('Valor (R$)', amt), field('Descrição', note), err),
        { buttons: [h('button', { class: 'btn sun', onclick: async () => { err.textContent = ''; try { await api('chat_link', { id: sel, url: url.value.trim(), amount: +amt.value || 0, note: note.value }); m.close(); await loadMsgs(); toast('Link enviado ✓'); } catch (e) { err.textContent = e.message; } } }, 'Enviar')] });
    }
    await loadChats(); drawView(); if (sel) { select(sel); }
    timer = setInterval(async () => { await loadChats(); loadMsgs(); }, 3000);
    return () => clearInterval(timer);
  } });

  // ---------- Produtos ----------
  registerPage({ id: 'produtos', label: 'Produtos', icon: '📦', order: 40, async render(c) {
    const wrap = h('div', {}, loading()); c.append(wrap); let prods = [], cats = [], q = '', prof = {};
    // margem de lucro (modulo Lucro & Precificacao); se o modulo nao estiver disponivel, a coluna fica vazia
    const mbadge = p => { const x = prof[p.id]; if (!x) return h('span', { class: 'mut small' }, '—'); if (x.status === 'none') return h('span', { class: 'mut small' }, 'sem ficha');
      return h('span', { class: 'tag ' + (x.status === 'loss' ? 'off' : x.status === 'ok' ? 'ok' : ''), style: x.status === 'low' ? { color: 'var(--warn)', borderColor: 'var(--warn)' } : null, title: 'Custo ' + money(x.cost) + ' · preço mínimo ' + money(x.min_price) }, (x.status === 'loss' ? 'PREJUÍZO ' : '') + String(x.margin).replace('.', ',') + '%'); };
    const tbl = h('div');
    function draw() {
      const rows = prods.filter(p => !q || (p.name + (p.category || '')).toLowerCase().includes(q));
      tbl.replaceChildren(rows.length ? h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, ...['', 'Produto', 'Categoria', 'Preço', 'Margem', 'Estoque', 'Status', ''].map(x => h('th', {}, x)))),
        h('tbody', {}, ...rows.map(p => { const im = JSON.parse(p.images || '[]')[0]; return h('tr', { class: 'click', onclick: () => edit(p) }, h('td', {}, im ? h('img', { class: 'th', src: imgSrc(im), alt: '' }) : h('div', { class: 'th' })), h('td', {}, h('b', {}, p.name), p.featured ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, '★') : null),
          h('td', {}, p.category || '—'), h('td', {}, money(p.price), p.old_price ? h('div', { class: 'mut small' }, 'de ' + money(p.old_price)) : null), h('td', {}, mbadge(p)), h('td', {}, p.made_to_order ? 'Sob encomenda' : (p.stock === null ? '∞' : p.stock)), h('td', {}, h('span', { class: 'tag ' + (+p.active ? 'ok' : 'off') }, +p.active ? 'Ativo' : 'Oculto')), h('td', {}, '✎')); })))) : h('div', { class: 'empty' }, 'Nenhum produto. Clique em “Novo produto”.'));
    }
    async function reload() { try { [prods, cats] = await Promise.all([api('products'), api('categories')]); try { prof = Object.fromEntries((await api('prof_products')).map(x => [x.id, x])); } catch (e) { prof = {}; } wrap.replaceChildren(pageHead('Produtos', h('input', { class: 'search', type: 'search', placeholder: 'Buscar…', value: q, oninput: e => { q = e.target.value.toLowerCase(); draw(); } }), h('button', { class: 'btn sun', onclick: () => edit(null) }, '＋ Novo produto')), tbl); draw(); } catch (e) { wrap.replaceChildren(h('div', { class: 'empty' }, e.message)); } }
    function edit(p) {
      const d = p || { name: '', description: '', price: '', old_price: '', category_id: '', stock: '', active: 1, featured: 0, made_to_order: 0, material: '', ml_url: '', amazon_url: '', shopee_url: '' };
      let imgs = p ? JSON.parse(p.images || '[]') : []; const err = h('div', { class: 'err' });
      const f = { name: h('input', { value: d.name, maxlength: 120 }), price: h('input', { type: 'number', min: 0, step: '0.01', value: d.price }), old_price: h('input', { type: 'number', min: 0, step: '0.01', value: d.old_price ?? '' }),
        stock: h('input', { type: 'number', min: 0, value: d.stock ?? '', placeholder: 'vazio = ilimitado' }), material: h('input', { value: d.material, placeholder: 'PLA, PETG…' }),
        category_id: h('select', { value: d.category_id ?? '' }, h('option', { value: '' }, '— sem categoria —'), ...cats.map(x => h('option', { value: x.id }, x.name))),
        description: h('textarea', { rows: 5 }, d.description || ''), ml_url: h('input', { value: d.ml_url, placeholder: 'https://…' }), amazon_url: h('input', { value: d.amazon_url, placeholder: 'https://…' }), shopee_url: h('input', { value: d.shopee_url, placeholder: 'https://…' }) };
      const ck = { active: h('input', { type: 'checkbox', checked: !!+d.active }), featured: h('input', { type: 'checkbox', checked: !!+d.featured }), made_to_order: h('input', { type: 'checkbox', checked: !!+d.made_to_order }) };
      const grid = h('div', { class: 'imgs' });
      const drawImgs = () => grid.replaceChildren(...imgs.map((u, i) => h('div', { class: 'im' + (i ? '' : ' first') }, h('img', { src: imgSrc(u), alt: '' }), h('div', {},
        h('button', { title: 'Mover', disabled: !i, onclick: () => { [imgs[i - 1], imgs[i]] = [imgs[i], imgs[i - 1]]; drawImgs(); } }, '◀'), h('button', { title: 'Remover', onclick: () => { imgs.splice(i, 1); drawImgs(); } }, '✕'),
        h('button', { title: 'Mover', disabled: i === imgs.length - 1, onclick: () => { [imgs[i + 1], imgs[i]] = [imgs[i], imgs[i + 1]]; drawImgs(); } }, '▶')))));
      drawImgs();
      const up = h('input', { type: 'file', accept: 'image/*', multiple: true, onchange: async () => { err.textContent = ''; for (const fl of up.files) { const fd = new FormData(); fd.append('file', fl); try { err.textContent = 'Enviando ' + fl.name + '…'; imgs.push((await api('upload', fd)).url); drawImgs(); err.textContent = ''; } catch (e) { err.textContent = e.message; break; } } up.value = ''; } });
      const pw = h('div', { class: 'err' }); const chkMin = () => { const x = p && prof[p.id], v = +f.price.value; pw.textContent = x && x.min_price != null && v > 0 && v < x.min_price ? '⚠️ Abaixo do preço mínimo (' + money(x.min_price) + '): cada venda no site dá prejuízo. Veja “Lucro & Precificação”.' : ''; }; f.price.addEventListener('input', chkMin); chkMin();
      // ---- Preço sugerido por plataforma (só no admin; usa o módulo Lucro & Precificação) ----
      const pp = { ok: false, dirty: false, items: [{ supply_id: '', grams: '' }], sups: [], cfg: null };
      const pn = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : 0; };
      const cf = { hours: h('input', { type: 'number', min: 0, step: '0.1', placeholder: 'ex.: 3' }), post: h('input', { type: 'number', min: 0, step: '1', placeholder: 'ex.: 10' }),
        pack: h('input', { type: 'number', min: 0, step: '0.01' }), extra: h('input', { type: 'number', min: 0, step: '0.01', placeholder: '0,00' }), mar: h('input', { type: 'number', min: 0, max: 90, step: '1' }) };
      const plines = h('div', { style: { display: 'grid', gap: '8px', marginBottom: '8px' } }), pres = h('div');
      const pParams = () => ({ items: pp.items.filter(i => i.supply_id && pn(i.grams) > 0).map(i => ({ supply_id: +i.supply_id, grams: pn(i.grams) })), hours: pn(cf.hours.value), post_min: pn(cf.post.value), extra: pn(cf.extra.value),
        packaging: cf.pack.value === '' ? undefined : pn(cf.pack.value), margin_pct: cf.mar.value === '' ? undefined : pn(cf.mar.value) });
      const hasCost = () => { const q = pParams(); return q.items.length > 0 || q.hours > 0 || q.post_min > 0 || q.extra > 0 || cf.pack.value !== ''; };
      const drawPLines = () => plines.replaceChildren(...pp.items.map((it, i) => h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 110px auto', gap: '8px' } },
        h('select', { onchange: e => { it.supply_id = e.target.value; pRefresh(); } }, h('option', { value: '' }, '— material —'), ...pp.sups.map(x => { const o = h('option', { value: x.id }, `${x.name} · ${money(x.cost_g)}/g`); if (String(x.id) === String(it.supply_id)) o.selected = true; return o; })),
        h('input', { type: 'number', min: 0, step: '1', placeholder: 'gramas', value: it.grams, oninput: e => { it.grams = e.target.value; pRefresh(); } }),
        pp.items.length > 1 ? h('button', { type: 'button', class: 'btn red sm', title: 'Remover', onclick: () => { pp.items.splice(i, 1); drawPLines(); pRefresh(); } }, '✕') : h('span'))));
      const pCopy = async v => { const t = String(v.toFixed(2)).replace('.', ','); try { await navigator.clipboard.writeText(t); toast('Copiado: R$ ' + t); } catch (e) { prompt('Copie o valor:', t); } };
      let ptimer, pseq = 0;
      function pRefresh() {
        clearTimeout(ptimer); ptimer = setTimeout(async () => {
          if (!pp.ok) return;
          if (!hasCost()) { pres.replaceChildren(h('p', { class: 'mut small', style: { margin: 0 } }, 'Preencha o material (gramas) e as horas de impressão para ver os preços sugeridos.')); chkMin(); return; }
          const my = ++pseq; let r;
          try { r = await api('prof_calc', { ...pParams(), price: pn(f.price.value) || null }); } catch (e) { pres.replaceChildren(h('div', { class: 'err' }, e.message)); return; }
          if (my !== pseq) return;
          const price = pn(f.price.value), site = r.channels[0];
          pres.replaceChildren(
            h('div', { style: { display: 'flex', gap: '18px', flexWrap: 'wrap', alignItems: 'baseline', margin: '4px 0 8px' } }, h('span', { class: 'mut small' }, 'Custo total da peça'), h('b', { style: { fontSize: '1.3rem' } }, money(r.cost)),
              h('span', { class: 'mut small' }, `material ${money(r.breakdown.material)} · energia ${money(r.breakdown.energy)} · máquina ${money(r.breakdown.fixed_machine)} · acabamento ${money(r.breakdown.labor)} · embalagem ${money(r.breakdown.packaging)}`)),
            h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, ...['Plataforma', 'Mínimo', `Sugerido (${String(r.margin_pct).replace('.', ',')}%)`, price > 0 ? 'Lucro/peça' : '', ''].map(x => h('th', {}, x)))),
              h('tbody', {}, ...r.channels.map(c => h('tr', {}, h('td', {}, h('b', {}, c.name), h('div', { class: 'mut small' }, `taxa ${String(c.fee_pct).replace('.', ',')}%${c.fixed_fee ? ' + ' + money(c.fixed_fee) : ''} + ${String(r.tax_pct).replace('.', ',')}% imposto`)),
                h('td', {}, c.min_price == null ? '—' : money(c.min_price)),
                h('td', {}, c.valid ? h('b', {}, money(c.suggested_nice)) : h('span', { class: 'err' }, 'taxas+margem ≥ 100%')),
                h('td', {}, c.at_price ? h('span', { style: { color: c.at_price.loss ? 'var(--bad, #ff5d6c)' : 'var(--ok, #2fd27a)', fontWeight: '800' } }, money(c.at_price.profit) + ' (' + String(c.at_price.margin).replace('.', ',') + '%)') : ''),
                h('td', { style: { whiteSpace: 'nowrap', textAlign: 'right' } }, c.valid ? h('span', {}, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => pCopy(c.suggested_nice) }, 'Copiar'),
                  c.key === 'site' ? h('button', { type: 'button', class: 'btn sun sm', style: { marginLeft: '6px' }, onclick: () => { f.price.value = c.suggested_nice.toFixed(2); f.price.dispatchEvent(new Event('input')); } }, 'Usar no preço da loja') : null) : null)))))),
            h('p', { class: 'mut small', style: { margin: '8px 0 0' } }, 'As taxas vêm de Lucro & Precificação → Custos fixos e parâmetros; confira-as em cada plataforma, pois mudam com frequência. Os preços sugeridos terminam em ,90.'));
          pw.textContent = site.min_price != null && price > 0 && price < site.min_price ? `⚠️ Abaixo do preço mínimo no site (${money(site.min_price)}): cada venda dá ${money(site.at_price.profit)} de lucro. Veja a tabela acima.` : '';
        }, 300);
      }
      const pbox = h('details', { class: 'card', style: { marginBottom: '14px', display: 'none' } }, h('summary', { style: { cursor: 'pointer', fontWeight: '800' } }, '💰 Preço sugerido por plataforma (só você vê)'),
        h('div', { style: { marginTop: '12px' } }, h('p', { class: 'mut small', style: { marginTop: 0 } }, 'Informe o custo da peça e veja quanto cobrar em cada lugar para não ter prejuízo. Nada disso aparece na loja.'),
          h('label', { class: 'mut small' }, 'Material por peça'), plines,
          h('button', { type: 'button', class: 'btn ghost sm', style: { marginBottom: '12px' }, onclick: () => { pp.items.push({ supply_id: '', grams: '' }); drawPLines(); } }, '＋ outro material'),
          h('div', { class: 'row3' }, field('Horas de impressão', cf.hours, 'Tempo da peça na máquina'), field('Acabamento (min)', cf.post), field('Embalagem (R$)', cf.pack)),
          h('div', { class: 'row2' }, field('Outros custos (R$)', cf.extra, 'Ímã, argola, tinta…'), field('Margem desejada (%)', cf.mar, 'Vazio = meta geral')), pres));
      pbox.addEventListener('input', () => { pp.dirty = true; pRefresh(); }); pbox.addEventListener('change', () => { pp.dirty = true; });
      f.price.addEventListener('input', pRefresh);
      (async () => {
        try {
          const cfg = await api('prof_config'); pp.cfg = cfg;
          try { pp.sups = await api('inv_list'); } catch (e) { pp.sups = []; }
          if (!pp.sups.length) pbox.querySelector('div').insertBefore(h('div', { class: 'err', style: { color: 'var(--warn, #ffb020)', margin: '0 0 10px' } }, 'Você ainda não cadastrou filamentos. ', h('a', { href: '#estoque', onclick: () => { m.close(); } }, 'Cadastre em Estoque / Insumos'), ' para o custo do material sair certo.'), plines.previousSibling);
          cf.pack.placeholder = 'padrão ' + money(cfg.packaging); cf.mar.placeholder = 'meta ' + String(cfg.margin_target).replace('.', ',') + '%';
          if (p) { try { const g = await api('prof_get', null, '&product_id=' + p.id); if (g.has) {
            if (g.items.length) pp.items = g.items.map(i => ({ supply_id: String(i.supply_id), grams: i.grams }));
            const q = g.params || {}; cf.hours.value = q.hours || ''; cf.post.value = q.post_min || ''; cf.pack.value = q.packaging ?? ''; cf.extra.value = q.extra || ''; cf.mar.value = q.margin_pct ?? ''; pbox.open = true; } } catch (e) { /* sem ficha */ } }
          pp.ok = true; pbox.style.display = ''; drawPLines(); pRefresh();
        } catch (e) { /* módulo ERP indisponível: o painel continua oculto */ }
      })();
      const body = h('div', {}, h('div', { class: 'row2' }, field('Nome *', f.name), field('Categoria', f.category_id)), h('div', { class: 'row3' }, field('Preço (R$) *', f.price), field('Preço antigo', f.old_price), field('Estoque', f.stock)), pw, pbox,
        h('div', { class: 'row2' }, field('Material', f.material), h('div')), field('Descrição', f.description), h('div', { class: 'field' }, h('label', {}, 'Imagens (a primeira é a capa)'), grid, up),
        h('div', { class: 'checks' }, ...[['active', 'Ativo na loja'], ['featured', 'Destaque'], ['made_to_order', 'Sob encomenda']].map(([k, l]) => h('label', { class: 'chk' }, ck[k], l))),
        h('div', { class: 'row3' }, field('Mercado Livre', f.ml_url), field('Amazon', f.amazon_url), field('Shopee', f.shopee_url)), err);
      const m = modal(p ? 'Editar produto' : 'Novo produto', body, { wide: true, buttons: [
        p ? h('button', { class: 'btn red', onclick: async () => { if (!await ask('Excluir “' + p.name + '”?')) return; try { await api('product_delete', { id: p.id }); m.close(); toast('Produto excluído'); reload(); } catch (e) { err.textContent = e.message; } } }, 'Excluir') : null,
        h('button', { class: 'btn sun', onclick: async () => {
          err.textContent = ''; if (!f.name.value.trim()) { err.textContent = 'Informe o nome'; return; } if (f.price.value === '' || +f.price.value < 0) { err.textContent = 'Informe um preço válido'; return; }
          for (const k of ['ml_url', 'amazon_url', 'shopee_url']) if (f[k].value.trim() && !/^https?:\/\//i.test(f[k].value.trim())) { err.textContent = 'Os links precisam começar com http(s)://'; return; }
          try { const saved = await api('product_save', { id: p ? p.id : 0, name: f.name.value.trim(), description: f.description.value, price: +f.price.value, old_price: f.old_price.value, category_id: f.category_id.value, stock: f.stock.value, images: imgs,
            active: ck.active.checked, featured: ck.featured.checked, made_to_order: ck.made_to_order.checked, material: f.material.value, ml_url: f.ml_url.value.trim(), amazon_url: f.amazon_url.value.trim(), shopee_url: f.shopee_url.value.trim() });
            let fichaErr = '';
            if (pp.ok && pp.dirty && hasCost()) { try { const q = pParams(); await api('prof_save', { product_id: saved.id, items: q.items, params: { hours: q.hours, post_min: q.post_min, extra: q.extra, packaging: cf.pack.value === '' ? '' : pn(cf.pack.value), margin_pct: cf.mar.value === '' ? '' : pn(cf.mar.value) } }); } catch (e) { fichaErr = e.message; } }
            m.close(); toast(fichaErr ? 'Produto salvo, mas a ficha de custo não: ' + fichaErr : 'Produto salvo ✓'); reload(); }
          catch (e) { err.textContent = e.message; } } }, 'Salvar')] });
    }
    await reload();
  } });

  // ---------- Categorias ----------
  registerPage({ id: 'categorias', label: 'Categorias', icon: '🏷️', order: 45, async render(c) {
    const wrap = h('div', {}, loading()); c.append(wrap);
    async function reload() {
      try {
        const cats = await api('categories'); const nn = h('input', { placeholder: 'Nome da nova categoria', onkeydown: e => { if (e.key === 'Enter') add.click(); } });
        const add = h('button', { class: 'btn sun', onclick: async () => { if (!nn.value.trim()) return toast('Informe o nome', 1); try { await api('category_save', { name: nn.value.trim(), sort: cats.length }); toast('Categoria criada ✓'); reload(); } catch (e) { toast(e.message, 1); } } }, '＋ Adicionar');
        wrap.replaceChildren(pageHead('Categorias'), h('div', { class: 'card', style: { marginBottom: '14px', display: 'flex', gap: '10px', flexWrap: 'wrap' } }, h('div', { style: { flex: 1, minWidth: '200px' } }, nn), add),
          cats.length ? h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Nome'), h('th', {}, 'Ordem'), h('th', {}, ''))), h('tbody', {}, ...cats.map(x => {
            const n = h('input', { value: x.name }), o = h('input', { type: 'number', value: x.sort, style: { width: '90px' } });
            return h('tr', {}, h('td', {}, n), h('td', {}, o), h('td', { style: { whiteSpace: 'nowrap' } }, h('button', { class: 'btn sm', onclick: async () => { if (!n.value.trim()) return toast('Informe o nome', 1); try { await api('category_save', { id: x.id, name: n.value.trim(), sort: +o.value || 0 }); toast('Salvo ✓'); reload(); } catch (e) { toast(e.message, 1); } } }, 'Salvar'), ' ',
              h('button', { class: 'btn sm red', onclick: async () => { if (!await ask('Excluir “' + x.name + '”? Os produtos ficam sem categoria.')) return; try { await api('category_delete', { id: x.id }); reload(); } catch (e) { toast(e.message, 1); } } }, 'Excluir')));
          })))) : h('div', { class: 'empty' }, 'Nenhuma categoria.'));
      } catch (e) { wrap.replaceChildren(h('div', { class: 'empty' }, e.message)); }
    }
    await reload();
  } });

  // ---------- Postagens ----------
  registerPage({ id: 'postagens', label: 'Postagens', icon: '📰', order: 50, async render(c) {
    const wrap = h('div', {}, loading()); c.append(wrap);
    async function reload() {
      try {
        const posts = await api('posts');
        wrap.replaceChildren(pageHead('Postagens', h('button', { class: 'btn sun', onclick: () => edit(null) }, '＋ Nova postagem')), posts.length ? h('div', { class: 'grid' }, ...posts.map(p => h('div', { class: 'post' }, imgSrc(p.image) ? h('img', { src: imgSrc(p.image), alt: '' }) : null,
          h('div', { class: 'bd' }, h('div', {}, h('span', { class: 'tag ' + (+p.published ? 'ok' : 'off') }, +p.published ? 'Publicado' : 'Rascunho'), ' ', h('span', { class: 'mut small' }, fmtDate(p.created_at))), h('h3', {}, p.title), h('p', {}, p.body)),
          h('div', { class: 'ac' }, h('button', { class: 'btn sm', onclick: () => edit(p) }, '✎ Editar'), h('button', { class: 'btn sm red', onclick: async () => { if (!await ask('Excluir esta postagem?')) return; try { await api('post_delete', { id: p.id }); reload(); } catch (e) { toast(e.message, 1); } } }, 'Excluir'))))) : h('div', { class: 'empty' }, 'Nenhuma postagem. Publique novidades para aparecerem na loja.'));
      } catch (e) { wrap.replaceChildren(h('div', { class: 'empty' }, e.message)); }
    }
    function edit(p) {
      let image = p ? p.image : ''; const err = h('div', { class: 'err' }), t = h('input', { value: p ? p.title : '', maxlength: 140 }), b = h('textarea', { rows: 8 }, p ? p.body : ''), pub = h('input', { type: 'checkbox', checked: p ? !!+p.published : true });
      const prev = h('div'); const drawPrev = () => prev.replaceChildren(imgSrc(image) ? h('div', {}, h('img', { src: imgSrc(image), style: { maxWidth: '260px', borderRadius: '12px', display: 'block', marginBottom: '8px' }, alt: '' }), h('button', { class: 'btn sm red', onclick: () => { image = ''; drawPrev(); } }, 'Remover capa')) : '');
      drawPrev(); const up = h('input', { type: 'file', accept: 'image/*', onchange: async () => { const fl = up.files[0]; if (!fl) return; const fd = new FormData(); fd.append('file', fl); try { err.textContent = 'Enviando…'; image = (await api('upload', fd)).url; err.textContent = ''; drawPrev(); } catch (e) { err.textContent = e.message; } up.value = ''; } });
      const m = modal(p ? 'Editar postagem' : 'Nova postagem', h('div', {}, field('Título *', t), field('Texto', b), field('Imagem de capa', h('div', {}, prev, up)), h('label', { class: 'chk' }, pub, 'Publicar na loja'), err), { wide: true, buttons: [
        h('button', { class: 'btn sun', onclick: async () => { if (!t.value.trim()) { err.textContent = 'Informe o título'; return; } try { await api('post_save', { id: p ? p.id : 0, title: t.value.trim(), body: b.value, image, published: pub.checked }); m.close(); toast('Postagem salva ✓'); reload(); } catch (e) { err.textContent = e.message; } } }, 'Salvar')] });
    }
    await reload();
  } });

  // ---------- Configuracoes ----------
  const SETTINGS = [
    ['Loja', [['store_name', 'Nome da loja'], ['tagline', 'Slogan'], ['hero_title', 'Título da home'], ['hero_sub', 'Subtítulo da home', 'area'], ['notice', 'Faixa de aviso (topo)'], ['about', 'Sobre a loja', 'area'], ['chat_greeting', 'Mensagem de boas-vindas do chat', 'area']]],
    ['Contato', [['whatsapp', 'WhatsApp (com DDD)'], ['instagram', 'Instagram (@usuario ou URL)'], ['email', 'E-mail'], ['quote_email', 'E-mail para orçamentos']]],
    ['Marketplaces — link da sua loja (https)', [['ml_store', 'Mercado Livre: link da sua loja/perfil'], ['amazon_store', 'Amazon: link da sua loja'], ['shopee_store', 'Shopee: link da sua loja']]],
    ['Pagamento', [['pix_key', 'Chave Pix'], ['pix_name', 'Nome do recebedor (Pix)'], ['pix_city', 'Cidade (Pix)'], ['pix_discount', 'Desconto no Pix (%)'], ['pay_link', 'Link de pagamento padrão (https)']]],
    ['Orçamento instantâneo', [['price_gram', 'Preço por grama (R$)'], ['price_hour', 'Preço por hora de impressão (R$)'], ['min_quote', 'Valor mínimo (R$)']]],
    ['Remetente (etiquetas de envio)', [['sender_name', 'Nome / Razão social'], ['sender_doc', 'CPF / CNPJ'], ['sender_phone', 'Telefone'], ['sender_street', 'Rua'], ['sender_number', 'Número'], ['sender_district', 'Bairro'], ['sender_city', 'Cidade'], ['sender_state', 'UF'], ['sender_zip', 'CEP']]],
  ];
  registerPage({ id: 'config', label: 'Configurações', icon: '⚙️', order: 200, async render(c) {
    const wrap = h('div', {}, loading()); c.append(wrap);
    try {
      const s = await api('settings_get'); const ins = {};
      const groups = SETTINGS.map(([g, fs]) => h('div', { class: 'card setgrp' }, h('h3', {}, g), ...fs.map(([k, l, t]) => { ins[k] = t ? h('textarea', { rows: 3 }, s[k] || '') : h('input', { value: s[k] || '' }); return field(l, ins[k]); })));
      const err = h('div', { class: 'err' }), btn = h('button', { class: 'btn sun', onclick: async () => {
        err.textContent = ''; const data = Object.fromEntries(Object.entries(ins).map(([k, e]) => [k, e.value.trim()]));
        for (const k of ['ml_store', 'amazon_store', 'shopee_store']) if (data[k] && !/^https:\/\//i.test(data[k])) { err.textContent = 'Os links dos marketplaces precisam começar com https://'; return; }
        if (data.pay_link && !/^https:\/\//i.test(data.pay_link)) { err.textContent = 'O link de pagamento precisa começar com https://'; return; }
        for (const k of ['pix_discount', 'price_gram', 'price_hour', 'min_quote']) if (data[k] !== '' && isNaN(+data[k.replace(',', '.')])) { err.textContent = 'Valor numérico inválido em ' + k; return; }
        btn.disabled = true; try { await api('settings_save', data); toast('Configurações salvas ✓'); } catch (e) { err.textContent = e.message; } btn.disabled = false; } }, '💾 Salvar configurações');
      wrap.replaceChildren(pageHead('Configurações', btn), ...groups, err, h('div', {}, btn));
    } catch (e) { wrap.replaceChildren(h('div', { class: 'empty' }, e.message)); }
  } });

  // ---------- Conta ----------
  registerPage({ id: 'conta', label: 'Conta', icon: '🔐', order: 210, render(c) {
    const o = h('input', { type: 'password', autocomplete: 'current-password' }), n = h('input', { type: 'password', autocomplete: 'new-password' }), n2 = h('input', { type: 'password', autocomplete: 'new-password' }), err = h('div', { class: 'err' });
    c.append(pageHead('Conta'), h('div', { class: 'card', style: { maxWidth: '440px' } }, h('h3', {}, 'Trocar senha'), field('Senha atual', o), field('Nova senha (10+ caracteres)', n), field('Repetir nova senha', n2), err,
      h('button', { class: 'btn sun', onclick: async () => { err.textContent = ''; if (n.value.length < 10) { err.textContent = 'A nova senha precisa de 10+ caracteres'; return; } if (n.value !== n2.value) { err.textContent = 'As senhas não conferem'; return; }
        try { await api('password', { old: o.value, new: n.value }); o.value = n.value = n2.value = ''; toast('Senha alterada ✓'); } catch (e) { err.textContent = e.message; } } }, 'Alterar senha')),
      h('div', { style: { marginTop: '16px' } }, h('button', { class: 'btn red', onclick: async () => { try { await api('logout', {}); } catch (e) {} showLogin(); } }, 'Sair do painel')));
  } });
})();
