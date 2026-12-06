'use strict';
// For Luna 3D Lab - loja (vanilla JS)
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
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
}
const icon = (n, cls) => h('img', { src: `assets/icons/${n}.png`, alt: '', class: cls, loading: 'lazy' });
async function api(a, opts = {}, qs = '') {
  const r = await fetch(`api.php?a=${a}${qs}`, opts.body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts.body) } : opts.form ? { method: 'POST', body: opts.form } : {});
  const j = await r.json().catch(() => ({ error: 'Erro de conexão' }));
  if (!r.ok || j.error) throw new Error(j.error || 'Erro');
  return j;
}
function toast(t) { const e = h('div', { class: 'toast' }, t); document.body.append(e); setTimeout(() => e.remove(), 2800); }

const S = { cat: null, cats: [], products: [], posts: [], set: {}, filter: 'all', q: '', cart: ls.get('fl_cart', []) };
const saveCart = () => { ls.set('fl_cart', S.cart); renderCartBadge(); };
const prodById = id => S.products.find(p => p.id == id);
const pic = p => (p.images && p.images[0]) || null;

async function boot() {
  const app = $('#app');
  try { S.cat = await api('catalog'); } catch (e) { app.textContent = 'Não foi possível carregar a loja.'; return; }
  Object.assign(S, { cats: S.cat.categories, products: S.cat.products, posts: S.cat.posts, set: S.cat.settings });
  document.title = `${S.set.store_name} — Impressão 3D sob medida`;
  app.append(...layout());
  renderProducts(); renderCartBadge(); startPrinter(); calcQuote(); initChat();
  const m = location.hash.match(/p=(\d+)/); if (m && prodById(m[1])) openProduct(+m[1]);
}

function layout() {
  const s = S.set;
  const themeBtn = h('button', { class: 'iconbtn themebtn', title: 'Alternar Sol / Lua', onclick: () => {
    const t = document.documentElement.dataset.theme === 'lua' ? 'sol' : 'lua';
    document.documentElement.dataset.theme = t; ls.set('fl_theme', t); themeBtn.textContent = t === 'lua' ? '🌙' : '☀️';
  } }, document.documentElement.dataset.theme === 'lua' ? '🌙' : '☀️');
  const search = h('input', { type: 'search', placeholder: 'Buscar peças, chaveiros, decoração...', oninput: e => { S.q = e.target.value.toLowerCase(); renderProducts(); } });
  const header = h('header', { class: 'top' }, h('div', { class: 'wrap' },
    h('a', { class: 'brand', href: '#' }, h('img', { src: 'assets/logo.png', alt: s.store_name })),
    h('nav', { class: 'links' }, h('a', { href: '#loja' }, 'Loja'), h('a', { href: '#orcamento' }, 'Orçamento'), h('a', { href: '#galeria' }, 'Galeria'), h('a', { href: '#sobre' }, 'Sobre')),
    h('div', { class: 'search' }, icon('busca'), search),
    themeBtn,
    h('button', { class: 'iconbtn', title: 'Carrinho', onclick: openCart }, icon('carrinho'), h('span', { class: 'n', id: 'cartn' }, '0'))));
  const hero = h('div', { class: 'wrap hero' },
    h('div', {}, h('h1', {}, ...splitGrad(s.hero_title)), h('p', {}, s.hero_sub),
      h('div', { class: 'cta' },
        h('a', { class: 'btn sun', href: '#loja' }, icon('sacola'), 'Ver produtos'),
        h('button', { class: 'btn moon', onclick: () => openChat() }, icon('chat'), 'Falar no chat'),
        h('a', { class: 'btn ghost', href: '#orcamento' }, icon('impressora'), 'Orçamento rápido'))),
    h('div', { class: 'printer' }, h('canvas', { id: 'pc' }), h('div', { class: 'tag' }, h('b', {}, '●'), 'Imprimindo ao vivo… camada ', h('span', { id: 'lay' }, '0'))));
  const trust = h('div', { class: 'wrap trust' },
    ...[['entrega', 'Envio p/ todo Brasil', 'Rastreio no seu pedido'], ['cartao', 'Pix com desconto', `${s.pix_discount || 0}% off à vista`], ['suporte', 'Atendimento no chat', 'Resposta rápida'], ['garantia', 'Qualidade garantida', 'Acabamento caprichado']]
      .map(([i, a, b]) => h('div', {}, icon(i), h('div', {}, h('b', {}, a), h('span', {}, b)))));
  const shop = h('section', { class: 'sec wrap', id: 'loja' }, h('h2', {}, 'Nossa ', h('span', { class: 'grad' }, 'loja')), h('p', { class: 'sub' }, 'Peças prontas e itens sob encomenda, todos impressos aqui no laboratório.'),
    h('div', { class: 'chips', id: 'chips' }), h('div', { class: 'grid', id: 'grid' }));
  const quote = h('section', { class: 'sec wrap', id: 'orcamento' }, h('div', { class: 'quote' },
    h('div', {}, h('h2', {}, 'Orçamento ', h('span', { class: 'grad' }, 'instantâneo')), h('p', { class: 'sub' }, 'Tem um modelo 3D? Estime o valor agora e envie o arquivo no chat para confirmarmos.'),
      h('div', { class: 'row2' },
        field('Material', h('select', { id: 'qmat', onchange: calcQuote }, ...[['PLA', 1], ['PETG', 1.15]].map(([n, m]) => h('option', { value: m }, n)))),
        field('Quantidade', h('input', { id: 'qqty', type: 'number', min: 1, value: 1, oninput: calcQuote }))),
      h('div', { class: 'row2' },
        field('Peso estimado (g)', h('input', { id: 'qg', type: 'number', min: 1, value: 50, oninput: calcQuote })),
        field('Tempo de impressão (h)', h('input', { id: 'qh', type: 'number', min: 0.5, step: 0.5, value: 3, oninput: calcQuote })))),
    h('div', { class: 'qresult' }, icon('impressora', ''), h('small', {}, 'Estimativa a partir de'), h('div', { class: 'big grad', id: 'qout' }, 'R$ 0'), h('small', {}, 'Valor final confirmado após análise do arquivo.'),
      h('button', { class: 'btn sun', onclick: sendQuote }, icon('chat'), 'Pedir esse orçamento no chat'))));
  const posts = S.posts.length ? h('section', { class: 'sec wrap', id: 'galeria' }, h('h2', {}, 'Galeria de ', h('span', { class: 'grad' }, 'trabalhos')), h('p', { class: 'sub' }, 'Peças que já saíram da nossa impressora. Gostou de alguma? Peça uma igual ou personalizada.'),
    h('div', { class: 'posts' }, ...S.posts.map(p => h('article', { class: 'post', onclick: () => openPost(p) }, p.image && h('img', { src: p.image, alt: p.title, loading: 'lazy' }),
      h('div', { class: 'bd' }, h('time', {}, new Date(p.created_at * 1000).toLocaleDateString('pt-BR')), h('h3', {}, p.title), h('p', {}, p.body.length > 140 ? p.body.slice(0, 140) + '…' : p.body)))))) : null;
  const about = h('section', { class: 'sec wrap', id: 'sobre' }, h('div', { class: 'about' }, h('img', { src: 'assets/logo.png', alt: '' }),
    h('div', {}, h('h2', {}, 'Sobre a ', h('span', { class: 'grad' }, 'For Luna 3D Lab')), h('p', { class: 'sub' }, s.about),
      h('div', { class: 'market' }, h('b', {}, 'Também estamos em:'), ...[['mercadolivre', 'Mercado Livre'], ['amazon', 'Amazon'], ['shopee', 'Shopee']].map(([i, n]) => h('span', { class: 'mk' }, icon(i)))))));
  const footer = h('footer', {}, h('div', { class: 'wrap' },
    h('div', {}, h('img', { class: 'seal', src: 'assets/selo.png', alt: 'Site verificado e seguro' }), h('p', {}, s.tagline)),
    h('div', {}, h('h4', {}, 'Contato'), h('ul', {}, s.whatsapp && h('li', {}, icon('whatsapp'), h('a', { href: 'https://wa.me/' + s.whatsapp.replace(/\D/g, ''), target: '_blank', rel: 'noopener' }, 'WhatsApp')),
      s.instagram && h('li', {}, icon('instagram'), h('a', { href: s.instagram.startsWith('http') ? s.instagram : 'https://instagram.com/' + s.instagram.replace('@', ''), target: '_blank', rel: 'noopener' }, 'Instagram')),
      s.email && h('li', {}, icon('email'), h('a', { href: 'mailto:' + s.email }, s.email)), h('li', {}, icon('chat'), h('a', { href: '#', onclick: e => { e.preventDefault(); openChat(); } }, 'Chat da loja')))),
    h('div', {}, h('h4', {}, 'Compra segura'), h('ul', {}, h('li', {}, icon('escudo'), 'Pagamento Pix pelo chat'), h('li', {}, icon('caixa'), 'Embalagem reforçada'), h('li', {}, icon('troca'), 'Troca em caso de defeito'))),
    h('div', { class: 'copy' }, `© ${new Date().getFullYear()} ${s.store_name}. Todos os direitos reservados.`)));
  const notice = s.notice ? h('div', { class: 'notice' }, s.notice) : null;
  return [notice, header, hero, trust, shop, quote, posts, about, footer, h('div', { class: 'ov', id: 'ov', onclick: e => { if (e.target.id === 'ov') closeOv(); } }),
    h('aside', { class: 'drawer', id: 'drawer' }), chatShell()].filter(Boolean);
}
const splitGrad = t => { const w = t.split(' '); const n = Math.max(1, Math.ceil(w.length / 3)); return [w.slice(0, -n).join(' ') + ' ', h('span', { class: 'grad' }, w.slice(-n).join(' '))]; };
const field = (l, i) => h('div', { class: 'field' }, h('label', {}, l), i);

// ---------- hero: impressora 3D desenhando um vaso ----------
function startPrinter() {
  const cv = $('#pc'); if (!cv) return; const ctx = cv.getContext('2d'); let W, H, t = 0;
  const resize = () => { const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1; W = cv.width = r.width * d; H = cv.height = r.height * d; };
  resize(); addEventListener('resize', resize);
  const N = 70, prof = y => 0.22 + 0.16 * Math.sin(y * Math.PI * 1.6 + 0.6) + 0.08 * Math.sin(y * 9) * 0 + (1 - y) * 0.06;
  (function frame() {
    ctx.clearRect(0, 0, W, H);
    const cx = W / 2, base = H * 0.80, top = H * 0.2, span = base - top;
    const speed = 0.0035; t = (t + speed) % 1.25; const prog = Math.min(t / 1.0, 1);
    const cur = prog * N, done = Math.floor(cur);
    ctx.fillStyle = 'rgba(120,150,255,.12)'; ctx.beginPath(); ctx.ellipse(cx, base + 10, W * .36, W * .07, 0, 0, 7); ctx.fill();
    ctx.lineWidth = Math.max(2, W / 150);
    for (let i = 0; i <= done && i < N; i++) {
      const y = i / N, rx = prof(y) * W, yy = base - y * span, g = i / N;
      ctx.strokeStyle = `hsl(${32 + g * 190},95%,${58 - g * 4}%)`;
      ctx.beginPath(); ctx.ellipse(cx, yy, rx, rx * .26, 0, 0, i === done ? (cur - done) * 6.283 : 6.283); ctx.stroke();
    }
    const i = Math.min(done, N - 1), y = i / N, rx = prof(y) * W, yy = base - y * span, ang = (cur - done) * 6.283;
    const nx = cx + Math.cos(ang) * rx, ny = yy + Math.sin(ang) * rx * .26;
    ctx.strokeStyle = 'rgba(160,170,200,.6)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(W * .12, top - 22); ctx.lineTo(W * .88, top - 22); ctx.stroke();
    ctx.fillStyle = '#2a3150'; ctx.fillRect(nx - W * .035, ny - H * .16, W * .07, H * .1);
    ctx.fillStyle = '#ff9d1c'; ctx.beginPath(); ctx.moveTo(nx - W * .02, ny - H * .06); ctx.lineTo(nx + W * .02, ny - H * .06); ctx.lineTo(nx, ny); ctx.fill();
    ctx.fillStyle = '#ffe08a'; ctx.beginPath(); ctx.arc(nx, ny, 3, 0, 7); ctx.fill();
    const l = $('#lay'); if (l) l.textContent = Math.min(done, N);
    requestAnimationFrame(frame);
  })();
}

// ---------- catalogo ----------
function renderProducts() {
  const chips = $('#chips'), grid = $('#grid'); if (!chips) return;
  chips.replaceChildren(h('button', { class: 'chip' + (S.filter === 'all' ? ' on' : ''), onclick: () => { S.filter = 'all'; renderProducts(); } }, 'Tudo'),
    ...S.cats.filter(c => S.products.some(p => p.category_id == c.id)).map(c => h('button', { class: 'chip' + (S.filter == c.id ? ' on' : ''), onclick: () => { S.filter = c.id; renderProducts(); } }, c.name)));
  const list = S.products.filter(p => (S.filter === 'all' || p.category_id == S.filter) && (!S.q || (p.name + ' ' + p.description).toLowerCase().includes(S.q)));
  grid.replaceChildren(...(list.length ? list.map(card) : [h('div', { class: 'empty' }, S.products.length ? 'Nada encontrado.' : 'Em breve novidades por aqui! Fale com a gente no chat para pedir sob medida. 🌙')]));
}
function card(p) {
  const cat = S.cats.find(c => c.id == p.category_id);
  const out = p.stock !== null && p.stock <= 0 && !p.made_to_order;
  return h('div', { class: 'card', onclick: () => openProduct(p.id) },
    p.featured ? h('span', { class: 'badge' }, '★ Destaque') : (p.old_price > p.price ? h('span', { class: 'badge' }, `-${Math.round((1 - p.price / p.old_price) * 100)}%`) : null),
    p.made_to_order ? h('span', { class: 'badge b2' }, 'Sob encomenda') : null,
    h('div', { class: 'pic' }, pic(p) ? h('img', { src: pic(p), alt: p.name, loading: 'lazy' }) : icon('impressora', 'ph')),
    h('div', { class: 'bd' }, cat && h('span', { class: 'cat' }, cat.name), h('h3', {}, p.name),
      h('div', { class: 'price' }, brl(p.price), p.old_price > p.price && h('s', {}, brl(p.old_price))),
      h('button', { class: 'btn sun sm add', disabled: out, onclick: e => { e.stopPropagation(); addCart(p.id); } }, icon('carrinho'), out ? 'Esgotado' : 'Adicionar')));
}
function openOv(content) { const ov = $('#ov'); ov.replaceChildren(content); ov.classList.add('on'); }
function closeOv() { $('#ov').classList.remove('on'); history.replaceState(null, '', location.pathname); }
function openProduct(id) {
  const p = prodById(id); if (!p) return; history.replaceState(null, '', '#p=' + id);
  let qty = 1; const imgs = p.images.length ? p.images : [null];
  const main = h('div', { class: 'main' }); const thumbs = h('div', { class: 'thumbs' });
  const show = i => { main.replaceChildren(imgs[i] ? h('img', { src: imgs[i], alt: p.name }) : icon('impressora', 'ph')); [...thumbs.children].forEach((t, k) => t.classList.toggle('on', k === i)); };
  if (imgs.length > 1) imgs.forEach((u, i) => thumbs.append(h('img', { src: u, alt: '', onclick: () => show(i) })));
  show(0);
  const qv = h('span', {}, '1'); const out = p.stock !== null && p.stock <= 0 && !p.made_to_order;
  const mk = [['ml_url', 'mercadolivre'], ['amazon_url', 'amazon'], ['shopee_url', 'shopee']].filter(([k]) => p[k]);
  openOv(h('div', { class: 'modal' }, h('button', { class: 'x', onclick: closeOv }, '✕'), h('div', { class: 'pm' }, h('div', { class: 'gal' }, main, thumbs),
    h('div', { class: 'info' }, h('h2', {}, p.name), h('div', { class: 'price' }, brl(p.price), p.old_price > p.price && h('s', {}, brl(p.old_price))),
      S.set.pix_discount > 0 && h('div', { class: 'hint' }, `No Pix: ${brl(p.price * (1 - S.set.pix_discount / 100))} (${S.set.pix_discount}% off)`),
      p.material && h('div', {}, h('b', {}, 'Material: '), p.material), p.made_to_order && h('div', { class: 'hint' }, 'Impresso sob encomenda — prazo combinado no chat.'),
      h('p', { class: 'desc' }, p.description),
      h('div', { class: 'qty' }, h('button', { onclick: () => { qty = Math.max(1, qty - 1); qv.textContent = qty; } }, '−'), qv, h('button', { onclick: () => { qty = Math.min(99, qty + 1); qv.textContent = qty; } }, '+')),
      h('div', { class: 'cta', style: 'margin:0' }, h('button', { class: 'btn sun', disabled: out, onclick: () => { addCart(p.id, qty); closeOv(); openCart(); } }, icon('carrinho'), out ? 'Esgotado' : 'Comprar'),
        h('button', { class: 'btn moon', onclick: () => { closeOv(); openChat(`Olá! Tenho interesse em: ${p.name} (${brl(p.price)}).`); } }, icon('chat'), 'Perguntar no chat')),
      mk.length ? h('div', { class: 'market' }, h('small', {}, 'Ou compre em:'), ...mk.map(([k, i]) => h('a', { href: p[k], target: '_blank', rel: 'noopener nofollow' }, icon(i)))) : null))));
}

function openPost(p) {
  openOv(h('div', { class: 'modal', style: 'max-width:720px' }, h('button', { class: 'x', onclick: closeOv }, '✕'), p.image && h('img', { src: p.image, alt: p.title, style: 'width:100%;max-height:60vh;object-fit:contain;background:var(--bg2)' }),
    h('div', { style: 'padding:22px;display:grid;gap:10px' }, h('h2', { style: 'margin:0' }, p.title), h('p', { class: 'desc', style: 'color:var(--mut);white-space:pre-line;margin:0' }, p.body),
      h('button', { class: 'btn sun', onclick: () => { closeOv(); openChat(`Olá! Vi o trabalho "${p.title}" na galeria e quero uma peça igual ou parecida.`); } }, icon('chat'), 'Quero um igual'))));
}

// ---------- carrinho ----------
function addCart(id, q = 1) { const it = S.cart.find(c => c.id == id); if (it) it.qty = Math.min(99, it.qty + q); else S.cart.push({ id, qty: q }); saveCart(); toast('Adicionado ao carrinho 🛒'); }
function renderCartBadge() { const n = S.cart.reduce((a, c) => a + c.qty, 0); const e = $('#cartn'); if (e) { e.textContent = n; e.style.display = n ? '' : 'none'; } }
const cartTotal = () => S.cart.reduce((a, c) => a + (prodById(c.id)?.price || 0) * c.qty, 0);
function openCart() {
  S.cart = S.cart.filter(c => prodById(c.id)); const d = $('#drawer'); d.classList.add('on');
  const rows = S.cart.map(c => { const p = prodById(c.id); return h('div', { class: 'ci' }, pic(p) ? h('img', { src: pic(p), alt: '' }) : icon('impressora'),
    h('div', {}, h('b', {}, p.name), h('span', { class: 'price' }, brl(p.price * c.qty)), h('div', { class: 'qty', style: 'margin-top:4px' },
      h('button', { onclick: () => { c.qty--; if (c.qty < 1) S.cart = S.cart.filter(x => x !== c); saveCart(); openCart(); } }, '−'), h('span', {}, c.qty),
      h('button', { onclick: () => { c.qty = Math.min(99, c.qty + 1); saveCart(); openCart(); } }, '+'))),
    h('button', { class: 'rm', onclick: () => { S.cart = S.cart.filter(x => x !== c); saveCart(); openCart(); } }, 'remover')); });
  const t = cartTotal();
  d.replaceChildren(h('header', {}, h('h3', {}, 'Seu carrinho'), h('button', { class: 'iconbtn', onclick: () => d.classList.remove('on') }, '✕')),
    h('div', { class: 'items' }, ...(rows.length ? rows : [h('div', { class: 'empty' }, 'Carrinho vazio.')])),
    rows.length ? h('footer', {}, h('div', { class: 'sum' }, h('span', {}, 'Subtotal'), h('span', {}, brl(t))),
      S.set.pix_discount > 0 && h('div', { class: 'hint' }, `Pagando no Pix: ${brl(t * (1 - S.set.pix_discount / 100))}`),
      h('small', { style: 'color:var(--mut)' }, 'Frete calculado e pagamento fechados no chat, sem sair do site.'),
      h('button', { class: 'btn sun', onclick: checkout }, icon('chat'), 'Finalizar pelo chat')) : null);
}
function checkout() {
  $('#drawer').classList.remove('on'); const me = ls.get('fl_me', {}); const err = h('div', { class: 'err' });
  const f = { name: h('input', { value: me.name || '', autocomplete: 'name' }), phone: h('input', { value: me.phone || '', placeholder: '(00) 00000-0000', autocomplete: 'tel' }),
    email: h('input', { type: 'email', value: me.email || '' }), address: h('textarea', { rows: 2, placeholder: 'Rua, número, bairro, cidade, CEP' }, me.address || ''), notes: h('textarea', { rows: 2, placeholder: 'Cores, observações…' }) };
  const btn = h('button', { class: 'btn sun', onclick: async () => {
    btn.disabled = true; err.textContent = '';
    const v = Object.fromEntries(Object.entries(f).map(([k, e]) => [k, e.value.trim()])); ls.set('fl_me', { name: v.name, phone: v.phone, email: v.email, address: v.address });
    try { const r = await api('order_create', { body: { ...v, token: ls.get('fl_token', ''), items: S.cart } }); ls.set('fl_token', r.token); S.cart = []; saveCart(); closeOv(); ls.set('fl_seen', 0); openChat(null, true); toast(`Pedido ${r.code} criado!`); }
    catch (e) { err.textContent = e.message; btn.disabled = false; }
  } }, icon('chat'), 'Enviar pedido e abrir chat');
  openOv(h('div', { class: 'modal', style: 'max-width:520px;padding:26px' }, h('button', { class: 'x', onclick: closeOv }, '✕'), h('h2', { style: 'margin-top:0' }, 'Finalizar pedido'),
    h('p', { style: 'color:var(--mut)' }, `Total dos itens: ${brl(cartTotal())}. Depois do envio, o chat abre para combinar frete e pagar com Pix.`),
    field('Nome *', f.name), field('WhatsApp *', f.phone), field('E-mail', f.email), field('Endereço de entrega', f.address), field('Observações', f.notes), err, btn));
}

// ---------- orcamento ----------
function calcQuote() {
  const g = +$('#qg').value || 0, hh = +$('#qh').value || 0, m = +$('#qmat').value || 1, q = Math.max(1, +$('#qqty').value || 1);
  const v = Math.max(+S.set.min_quote || 0, (g * S.set.price_gram + hh * S.set.price_hour) * m) * q; $('#qout').textContent = brl(v);
}
function sendQuote() { const mat = $('#qmat').selectedOptions[0].text;
  openChat(`Olá! Quero um orçamento: ${$('#qqty').value}x peça em ${mat}, ~${$('#qg').value}g, ~${$('#qh').value}h de impressão (estimativa do site: ${$('#qout').textContent}). Vou enviar o arquivo 3D.`); }

// ---------- chat ----------
const C = { open: false, token: ls.get('fl_token', ''), last: 0, timer: null, seen: ls.get('fl_seen', 0), pending: null, el: {} };
function chatShell() {
  const e = C.el;
  e.msgs = h('div', { class: 'msgs' }); e.inp = h('input', { type: 'text', placeholder: 'Escreva sua mensagem…', maxlength: 2000, onkeydown: ev => { if (ev.key === 'Enter') sendMsg(); } });
  e.file = h('input', { type: 'file', hidden: true, accept: 'image/*,.stl,.3mf,.obj,.step,.stp,.zip', onchange: upFile });
  e.comp = h('div', { class: 'composer' }, h('button', { class: 'ib', title: 'Enviar foto ou modelo 3D (STL, 3MF, OBJ)', onclick: () => e.file.click() }, '📎'), e.file, e.inp, h('button', { class: 'ib send', onclick: sendMsg }, '➤'));
  e.start = h('div', { class: 'chatstart' });
  e.panel = h('div', { class: 'chat' }, h('div', { class: 'hd' }, icon('logo-mini'), h('div', {}, h('b', {}, S.set.store_name), h('small', {}, '● online agora')), h('button', { onclick: () => toggleChat(false) }, '✕')), e.msgs, e.start, e.comp);
  e.badge = h('span', { class: 'n', style: 'display:none' }, '0');
  e.fab = h('button', { class: 'fab', title: 'Chat da loja', onclick: () => toggleChat() }, icon('chat'), e.badge);
  return h('div', {}, e.panel, e.fab);
}
function initChat() { if (C.token) { C.timer = setInterval(poll, 8000); poll(); } showMode(); }
function showMode() { const has = !!C.token; C.el.msgs.style.display = has ? '' : 'none'; C.el.comp.style.display = has ? '' : 'none'; C.el.start.style.display = has ? 'none' : '';
  if (!has) { const me = ls.get('fl_me', {}); const n = h('input', { value: me.name || '', placeholder: 'Seu nome' }), p = h('input', { value: me.phone || '', placeholder: 'WhatsApp (opcional)' }), er = h('div', { class: 'err' });
    C.el.start.replaceChildren(h('h3', {}, 'Vamos conversar? 🌙'), h('p', {}, 'Tire dúvidas, peça orçamento e feche seu pagamento por aqui.'), n, p, er,
      h('button', { class: 'btn sun', onclick: async () => { if (!n.value.trim()) { er.textContent = 'Informe seu nome'; return; } try { const r = await api('chat_start', { body: { name: n.value, phone: p.value } }); ls.set('fl_me', { ...me, name: n.value, phone: p.value }); setToken(r.token); if (C.pending) { const t = C.pending; C.pending = null; await sendText(t); } } catch (e) { er.textContent = e.message; } } }, 'Iniciar conversa')); } }
function setToken(t) { C.token = t; ls.set('fl_token', t); C.last = 0; C.seen = 0; C.el.msgs.replaceChildren(); showMode(); clearInterval(C.timer); C.timer = setInterval(poll, C.open ? 3000 : 8000); poll(); }
function toggleChat(v) { C.open = v ?? !C.open; C.el.panel.classList.toggle('on', C.open); if (C.open) { C.seen = C.last; ls.set('fl_seen', C.seen); updBadge(); clearInterval(C.timer); if (C.token) { C.timer = setInterval(poll, 3000); poll(); } scrollEnd(); setTimeout(() => C.el.inp.focus(), 50); } else if (C.token) { clearInterval(C.timer); C.timer = setInterval(poll, 8000); } }
function openChat(text, force) { if (!C.open) toggleChat(true); if (text) { if (C.token) sendText(text); else { C.pending = text; } } }
function updBadge() { const n = C.unread || 0; C.el.badge.style.display = n ? '' : 'none'; C.el.badge.textContent = n; }
const scrollEnd = () => { C.el.msgs.scrollTop = C.el.msgs.scrollHeight; };
async function poll() {
  if (!C.token) return;
  try {
    const r = await api('chat_poll', {}, `&token=${C.token}&after=${C.last}`); let fresh = 0;
    for (const m of r.messages) { C.last = Math.max(C.last, +m.id); C.el.msgs.append(bubble(m)); if (m.sender === 'admin' && m.id > C.seen) fresh++; }
    if (r.messages.length) { if (C.open) { C.seen = C.last; ls.set('fl_seen', C.seen); scrollEnd(); } else if (fresh) { C.unread = (C.unread || 0) + fresh; updBadge(); } if (fresh) beep(); }
    if (C.open) C.unread = 0, updBadge();
  } catch (e) { if (/n.o encontrada/i.test(e.message)) { ls.set('fl_token', ''); C.token = ''; clearInterval(C.timer); showMode(); } }
}
const timeStr = s => new Date(s * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
function bubble(m) {
  const meta = m.meta || {}, mine = m.sender === 'user';
  if (m.type === 'image') return h('div', { class: 'm ' + (mine ? 'user' : 'admin') }, h('a', { href: meta.url, target: '_blank' }, h('img', { class: 'pic', src: meta.url, alt: 'imagem' })), h('time', {}, timeStr(m.created_at)));
  if (m.type === 'file') return h('div', { class: 'm user' }, '📦 ' + meta.name + ` (${(meta.size / 1048576).toFixed(1)} MB)`, h('time', {}, timeStr(m.created_at)));
  if (m.type === 'order') return h('div', { class: 'm ord' }, '🛒 ' + m.body, h('time', {}, timeStr(m.created_at)));
  if (m.type === 'link') return h('div', { class: 'm pay' }, h('b', {}, (meta.label ? '📦 ' : '💳 ') + m.body), meta.amount > 0 && h('div', { class: 'amt' }, brl(meta.amount)), h('div', { class: 'btns' }, h('a', { class: 'btn sun sm', href: meta.url, target: '_blank', rel: 'noopener' }, meta.label || 'Pagar agora')), h('time', {}, timeStr(m.created_at)));
  if (m.type === 'pix') {
    const qr = h('div', { class: 'qr' }); loadQR().then(() => { new QRCode(qr, { text: meta.payload, width: 170, height: 170, correctLevel: QRCode.CorrectLevel.M }); }).catch(() => qr.replaceWith(h('small', {}, 'Use o código copia e cola abaixo.')));
    return h('div', { class: 'm pay' }, h('b', {}, '⚡ Pix — ' + m.body), h('div', { class: 'amt' }, brl(meta.amount)), meta.order && h('small', {}, 'Pedido ' + meta.order), qr, h('code', {}, meta.payload),
      h('div', { class: 'btns' }, h('button', { class: 'btn moon sm', onclick: async e => { try { await navigator.clipboard.writeText(meta.payload); e.target.textContent = 'Copiado ✓'; } catch (_) { prompt('Copie o código Pix:', meta.payload); } } }, 'Copiar código Pix'),
        h('button', { class: 'btn sun sm', onclick: e => { sendText('✅ Já fiz o pagamento via Pix' + (meta.order ? ' do pedido ' + meta.order : '') + ' (' + brl(meta.amount) + '). Segue o comprovante.', 'paid'); e.target.disabled = true; } }, 'Já paguei')), h('time', {}, timeStr(m.created_at)));
  }
  if (m.type === 'paid') return h('div', { class: 'm user' }, m.body, h('time', {}, timeStr(m.created_at)));
  return h('div', { class: 'm ' + (mine ? 'user' : 'admin') }, m.body, h('time', {}, timeStr(m.created_at)));
}
let qrP; const loadQR = () => qrP || (qrP = new Promise((ok, no) => { if (window.QRCode) return ok(); const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js'; s.onload = ok; s.onerror = no; document.head.append(s); }));
async function sendText(t, type) { try { await api('chat_send', { body: { token: C.token, body: t, type } }); await poll(); } catch (e) { toast(e.message); } }
async function sendMsg() { const t = C.el.inp.value.trim(); if (!t) return; C.el.inp.value = ''; await sendText(t); }
async function upFile() { const f = C.el.file.files[0]; if (!f) return; const fd = new FormData(); fd.append('token', C.token); fd.append('file', f); toast('Enviando arquivo…');
  try { await api('chat_upload', { form: fd }); await poll(); } catch (e) { toast(e.message); } C.el.file.value = ''; }
function beep() { try { const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = 760; g.gain.value = .05; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + .12); } catch (e) {} }

boot();
