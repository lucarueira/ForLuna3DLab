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

const S = { cat: null, cats: [], products: [], posts: [], set: {}, filter: 'all', q: '', sort: 'new' };
const prodById = id => S.products.find(p => p.id == id);
const pic = p => (p.images && p.images[0]) || null;

async function boot() {
  const app = $('#app');
  try { S.cat = await api('catalog'); } catch (e) { app.textContent = 'Não foi possível carregar a loja.'; return; }
  Object.assign(S, { cats: S.cat.categories, products: S.cat.products, posts: S.cat.posts, set: S.cat.settings });
  document.title = `${S.set.store_name} — Impressão 3D sob medida`;
  app.append(...layout());
  renderProducts(); calcQuote(); initChat();
  const m = location.hash.match(/p=(\d+)/); if (m && prodById(m[1])) openProduct(+m[1]);
}

function layout() {
  const s = S.set;
  const isDalt = () => document.documentElement.dataset.theme === 'dalt';
  const themeBtn = h('button', { class: 'iconbtn themebtn' + (isDalt() ? ' on' : ''), title: 'Modo daltonismo: paleta e contraste adaptados', 'aria-label': 'Alternar modo daltonismo', 'aria-pressed': String(isDalt()), onclick: () => {
    const on = !isDalt(); document.documentElement.dataset.theme = on ? 'dalt' : 'lua'; ls.set('fl_theme', on ? 'dalt' : 'lua');
    themeBtn.setAttribute('aria-pressed', String(on)); themeBtn.classList.toggle('on', on); toast(on ? 'Modo daltonismo ativado' : 'Modo daltonismo desativado');
  } }, h('span', { 'aria-hidden': 'true' }, '👁️'), h('small', {}, 'Daltonismo'));
  const search = h('input', { type: 'search', placeholder: 'Buscar peças, chaveiros, decoração...', oninput: e => { S.q = e.target.value.toLowerCase(); renderProducts(); } });
  const header = h('header', { class: 'top' }, h('div', { class: 'wrap' },
    h('a', { class: 'brand', href: '#' }, h('img', { src: 'assets/logo.png?v=3', alt: s.store_name })),
    h('nav', { class: 'links' }, h('a', { href: '#loja' }, 'Loja'), S.products.some(p => pic(p)) || S.posts.length ? h('a', { href: '#galeria' }, 'Galeria') : null, h('a', { href: '#orcamento' }, 'Orçamento'), h('a', { href: '#sobre' }, 'Sobre')),
    h('div', { class: 'search' }, icon('busca'), search),
    themeBtn,
    h('button', { class: 'iconbtn', title: 'Falar com a loja', onclick: () => openChat() }, icon('chat'))));
  const MKALL = [['ml_store', 'mercadolivre', 'Mercado Livre', 'mk-ml'], ['amazon_store', 'amazon', 'Amazon', 'mk-az'], ['shopee_store', 'shopee', 'Shopee', 'mk-sp']];
  const feat = S.products.slice(0, 3);
  const hero = h('div', { class: 'wrap hero' },
    h('div', {}, h('h1', {}, ...splitGrad(s.hero_title)), h('p', {}, s.hero_sub),
      h('div', { class: 'cta' },
        h('a', { class: 'btn sun', href: '#loja' }, icon('sacola'), 'Ver produtos'),
        h('button', { class: 'btn moon', onclick: () => openChat() }, icon('chat'), 'Falar no chat'))),
    feat.length ? h('div', { class: 'showcase n' + feat.length }, ...feat.map((p, i) => h('a', { class: 'sc sc' + i, href: '#p=' + p.id, onclick: e => { e.preventDefault(); openProduct(p.id); } },
      pic(p) ? h('img', { src: pic(p), alt: p.name }) : icon('impressora', 'ph'), h('span', {}, h('b', {}, p.name), brl(p.price)))))
      : h('img', { class: 'herologo', src: 'assets/logo.png?v=3', alt: s.store_name }));
  const MK = [['ml_store', 'mercadolivre', 'Mercado Livre', 'mk-ml'], ['amazon_store', 'amazon', 'Amazon', 'mk-az'], ['shopee_store', 'shopee', 'Shopee', 'mk-sp']].filter(([k]) => s[k]);
  const mkt = h('section', { class: 'wrap mkt' }, h('div', { class: 'mkt-t' }, h('h2', {}, 'Vendemos no ', h('span', { class: 'grad' }, 'Mercado Livre, Shopee e Amazon')), h('p', {}, 'Prefere comprar pela sua plataforma favorita? Estamos lá, com a mesma qualidade e a proteção do marketplace.')),
    h('div', { class: 'mkt-g' }, ...MKALL.map(([k, i, n, cl]) => h(s[k] ? 'a' : 'div', s[k] ? { class: 'mk-card ' + cl, href: s[k], target: '_blank', rel: 'noopener nofollow' } : { class: 'mk-card ' + cl },
      icon(i), h('span', {}, h('b', {}, n), h('small', {}, s[k] ? 'Ver nossa loja ↗' : 'Também vendemos aqui'))))));
  const shop = h('section', { class: 'sec wrap', id: 'loja' }, h('h2', {}, 'Escolha e ', h('span', { class: 'grad' }, 'compre pelo chat')),
    h('div', { class: 'toolbar' }, h('div', { class: 'chips', id: 'chips' }), h('select', { class: 'sortsel', title: 'Ordenar', onchange: e => { S.sort = e.target.value; renderProducts(); } },
      h('option', { value: 'new' }, 'Mais novos'), h('option', { value: 'asc' }, 'Menor preço'), h('option', { value: 'desc' }, 'Maior preço'), h('option', { value: 'az' }, 'A–Z'))), h('div', { class: 'grid', id: 'grid' }));
  const quote = h('section', { class: 'sec wrap', id: 'orcamento' }, h('div', { class: 'quote' },
    h('div', {}, h('h2', {}, 'Orçamento ', h('span', { class: 'grad' }, 'instantâneo')), h('p', { class: 'sub' }, 'Tem um modelo 3D? Estime o valor agora e envie o arquivo no chat para confirmarmos.'),
      h('div', { class: 'row2' },
        field('Material', h('select', { id: 'qmat', onchange: calcQuote }, ...[['PLA', 1], ['PETG', 1.15]].map(([n, m]) => h('option', { value: m }, n)))),
        field('Quantidade', h('input', { id: 'qqty', type: 'number', min: 1, value: 1, oninput: calcQuote }))),
      h('div', { class: 'row2' },
        field('Peso estimado (g)', h('input', { id: 'qg', type: 'number', min: 1, value: 50, oninput: calcQuote })),
        field('Tempo de impressão (h)', h('input', { id: 'qh', type: 'number', min: 0.5, step: 0.5, value: 3, oninput: calcQuote })))),
    h('div', { class: 'qresult' }, icon('impressora', ''), h('small', {}, 'Estimativa a partir de'), h('div', { class: 'big grad', id: 'qout' }, 'R$ 0'), h('small', {}, 'Valor final confirmado após análise do arquivo.'),
      h('button', { class: 'btn sun', onclick: sendQuote }, icon('chat'), 'Pedir esse orçamento no chat'),
      s.quote_email && h('a', { class: 'btn ghost', href: '#', onclick: e => { e.preventDefault(); mailQuote(); } }, icon('email'), 'Enviar por e-mail'),
      s.quote_email && h('small', {}, 'ou escreva para ', h('a', { href: 'mailto:' + s.quote_email, class: 'qmail' }, s.quote_email)))));
  // galeria: postagens do admin; se ainda nao houver, mostra as fotos dos produtos
  const gal = S.posts.length ? S.posts.map(p => ({ img: p.image, title: p.title, text: p.body, date: p.created_at, go: () => openPost(p) }))
    : S.products.filter(p => pic(p)).map(p => ({ img: pic(p), title: p.name, text: brl(p.price), go: () => openProduct(p.id) }));
  const posts = gal.length ? h('section', { class: 'sec wrap', id: 'galeria' }, h('h2', {}, 'Galeria de ', h('span', { class: 'grad' }, 'trabalhos')), h('p', { class: 'sub' }, 'Peças que já saíram da nossa impressora. Gostou de alguma? Peça uma igual ou personalizada.'),
    h('div', { class: 'posts' }, ...gal.map(g => h('article', { class: 'post', tabindex: '0', role: 'button', 'aria-label': 'Abrir ' + g.title, onclick: g.go, onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); g.go(); } } }, g.img && h('img', { src: g.img, alt: g.title, loading: 'lazy' }),
      h('div', { class: 'bd' }, g.date && h('time', {}, new Date(g.date * 1000).toLocaleDateString('pt-BR')), h('h3', {}, g.title), h('p', {}, g.text.length > 140 ? g.text.slice(0, 140) + '…' : g.text)))))) : null;
  const about = h('section', { class: 'sec wrap', id: 'sobre' }, h('div', { class: 'about2' },
    h('div', { class: 'ab-pic' }, h('div', { class: 'ab-bust' }, h('img', { src: 'assets/criador.webp?v=1', alt: 'Lucas, criador da ' + s.store_name, loading: 'lazy' })),
      h('div', { class: 'ab-badges' }, h('span', {}, '💻 Engenheiro da Computação'), h('span', {}, '🖨️ Imprimindo desde 2023'), h('span', {}, '🎨 PLA e PETG'))),
    h('div', { class: 'ab-txt' }, h('div', { class: 'ab-kick' }, 'SOBRE O CRIADOR'), h('h2', {}, 'Prazer, eu sou o ', h('span', { class: 'grad' }, 'Lucas')),
      ...String(s.about || '').split(/\n\s*\n/).filter(Boolean).map(t => h('p', {}, t)),
      h('div', { class: 'cta' }, h('button', { class: 'btn sun', onclick: () => openChat() }, icon('chat'), 'Conversar com o Lucas')))));
  const footer = h('footer', {}, h('div', { class: 'wrap' },
    h('div', {}, h('img', { class: 'seal', src: 'assets/selo.png', alt: 'Site verificado e seguro' }), h('p', {}, s.tagline)),
    h('div', {}, h('h4', {}, 'Contato'), h('ul', {}, s.whatsapp && h('li', {}, icon('whatsapp'), h('a', { href: 'https://wa.me/' + s.whatsapp.replace(/\D/g, ''), target: '_blank', rel: 'noopener' }, 'WhatsApp')),
      s.instagram && h('li', {}, icon('instagram'), h('a', { href: s.instagram.startsWith('http') ? s.instagram : 'https://instagram.com/' + s.instagram.replace('@', ''), target: '_blank', rel: 'noopener' }, 'Instagram')),
      s.quote_email && h('li', {}, icon('email'), h('a', { href: 'mailto:' + s.quote_email + '?subject=' + encodeURIComponent('Orçamento') }, s.quote_email + ' (orçamentos)')),
      s.email && h('li', {}, icon('email'), h('a', { href: 'mailto:' + s.email }, s.email)), h('li', {}, icon('chat'), h('a', { href: '#', onclick: e => { e.preventDefault(); openChat(); } }, 'Chat da loja')))),
    h('div', {}, h('h4', {}, 'Compra segura'), h('ul', {}, h('li', {}, icon('escudo'), 'Pix pelo chat, sem cadastro'), h('li', {}, icon('caixa'), 'Embalagem reforçada'), h('li', {}, icon('entrega'), 'Envio para todo o Brasil'))),
    h('div', { class: 'copy' }, `© ${new Date().getFullYear()} ${s.store_name}. Todos os direitos reservados.`)));
  const notice = s.notice ? h('div', { class: 'notice' }, s.notice) : null;
  return [notice, header, hero, mkt, shop, posts, quote, about, footer, h('div', { class: 'ov', id: 'ov', onclick: e => { if (e.target.id === 'ov') closeOv(); } }),
    chatShell()].filter(Boolean);
}
const splitGrad = t => { const w = t.split(' '); const n = Math.max(1, Math.ceil(w.length / 3)); return [w.slice(0, -n).join(' ') + ' ', h('span', { class: 'grad' }, w.slice(-n).join(' '))]; };
const field = (l, i) => h('div', { class: 'field' }, h('label', {}, l), i);

// ---------- catalogo ----------
function renderProducts() {
  const chips = $('#chips'), grid = $('#grid'); if (!chips) return;
  chips.replaceChildren(h('button', { class: 'chip' + (S.filter === 'all' ? ' on' : ''), onclick: () => { S.filter = 'all'; renderProducts(); } }, 'Tudo'),
    ...S.cats.filter(c => S.products.some(p => p.category_id == c.id)).map(c => h('button', { class: 'chip' + (S.filter == c.id ? ' on' : ''), onclick: () => { S.filter = c.id; renderProducts(); } }, c.name)));
  const list = S.products.filter(p => (S.filter === 'all' || p.category_id == S.filter) && (!S.q || (p.name + ' ' + p.description).toLowerCase().includes(S.q)));
  const by = { new: (a, b) => b.id - a.id, asc: (a, b) => a.price - b.price, desc: (a, b) => b.price - a.price, az: (a, b) => a.name.localeCompare(b.name, 'pt-BR') };
  list.sort(by[S.sort] || by.new);
  grid.replaceChildren(...(list.length ? list.map(card) : [h('div', { class: 'empty' }, S.products.length ? 'Nada encontrado.' : 'Em breve novidades por aqui! Fale com a gente no chat para pedir sob medida. 🌙')]));
}
function card(p) {
  const cat = S.cats.find(c => c.id == p.category_id);
  const out = p.stock !== null && p.stock <= 0 && !p.made_to_order;
  return h('div', { class: 'card', tabindex: '0', role: 'button', 'aria-label': 'Ver ' + p.name, onclick: () => openProduct(p.id), onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openProduct(p.id); } } },
    p.featured ? h('span', { class: 'badge' }, '★ Destaque') : (p.old_price > p.price ? h('span', { class: 'badge' }, `-${Math.round((1 - p.price / p.old_price) * 100)}%`) : null),
    p.made_to_order ? h('span', { class: 'badge b2' }, 'Sob encomenda') : null,
    h('div', { class: 'pic' }, pic(p) ? h('img', { src: pic(p), alt: p.name, loading: 'lazy' }) : icon('impressora', 'ph')),
    h('div', { class: 'bd' }, cat && h('span', { class: 'cat' }, cat.name), h('h3', {}, p.name),
      h('div', { class: 'price' }, brl(p.price), p.old_price > p.price && h('s', {}, brl(p.old_price))),
      h('button', { class: 'btn sun add', disabled: out, onclick: e => { e.stopPropagation(); buy(p); } }, icon('chat'), out ? 'Esgotado' : 'Comprar')));
}
let lastFocus = null;
function openOv(content) {
  const ov = $('#ov'); lastFocus = document.activeElement; ov.replaceChildren(content); ov.classList.add('on');
  if (content.classList && content.classList.contains('modal')) { content.setAttribute('role', 'dialog'); content.setAttribute('aria-modal', 'true'); const x = content.querySelector('.x'); if (x) { x.setAttribute('aria-label', 'Fechar'); x.focus(); } }
}
function closeOv() { $('#ov').classList.remove('on'); history.replaceState(null, '', location.pathname); if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) {} } }
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if ($('#ov') && $('#ov').classList.contains('on')) closeOv(); else if (typeof C !== 'undefined' && C.open) toggleChat(false);
});
// imagem que nao carrega (arquivo removido/URL ruim): troca pelo icone da impressora em vez de mostrar o texto alternativo
document.addEventListener('error', e => {
  const im = e.target; if (!im || im.tagName !== 'IMG' || im.dataset.fb) return;
  im.dataset.fb = '1'; im.removeAttribute('srcset'); im.src = 'assets/icons/impressora.png'; im.classList.add('ph');
}, true);
function openProduct(id) {
  const p = prodById(id); if (!p) return; history.replaceState(null, '', '#p=' + id);
  const imgs = p.images.length ? p.images : [null];
  const main = h('div', { class: 'main' }); const thumbs = h('div', { class: 'thumbs' });
  const show = i => { main.replaceChildren(imgs[i] ? h('img', { src: imgs[i], alt: p.name }) : icon('impressora', 'ph')); [...thumbs.children].forEach((t, k) => t.classList.toggle('on', k === i)); };
  if (imgs.length > 1) imgs.forEach((u, i) => thumbs.append(h('img', { src: u, alt: '', onclick: () => show(i) })));
  show(0);
  const out = p.stock !== null && p.stock <= 0 && !p.made_to_order;
  const mk = [['ml_url', 'mercadolivre', 'Mercado Livre', 'mk-ml'], ['amazon_url', 'amazon', 'Amazon', 'mk-az'], ['shopee_url', 'shopee', 'Shopee', 'mk-sp']].filter(([k]) => p[k]);
  openOv(h('div', { class: 'modal' }, h('button', { class: 'x', onclick: closeOv }, '✕'), h('div', { class: 'pm' }, h('div', { class: 'gal' }, main, thumbs),
    h('div', { class: 'info' }, h('h2', {}, p.name), h('div', { class: 'price' }, brl(p.price), p.old_price > p.price && h('s', {}, brl(p.old_price))),
      S.set.pix_discount > 0 && h('div', { class: 'hint' }, `No Pix: ${brl(p.price * (1 - S.set.pix_discount / 100))} (${S.set.pix_discount}% off)`),
      p.material && h('div', {}, h('b', {}, 'Material: '), p.material), p.made_to_order && h('div', { class: 'hint' }, 'Impresso sob encomenda — prazo combinado no chat.'),
      h('p', { class: 'desc' }, p.description),
      h('div', { class: 'cta', style: 'margin:0' }, h('button', { class: 'btn sun', disabled: out, onclick: () => { closeOv(); buy(p); } }, icon('chat'), out ? 'Esgotado' : 'Comprar agora'),
        waLink(p) && h('a', { class: 'btn ghost', href: waLink(p), target: '_blank', rel: 'noopener' }, icon('whatsapp'), 'WhatsApp')),
      mk.length ? h('div', { class: 'buyat' }, h('small', {}, 'Prefere comprar em outra plataforma?'), ...mk.map(([k, i, n, cl]) => h('a', { class: 'buybtn ' + cl, href: p[k], target: '_blank', rel: 'noopener nofollow' }, icon(i), h('span', {}, 'Comprar no ' + n), h('em', {}, '↗')))) : null))));
}

function openPost(p) {
  openOv(h('div', { class: 'modal', style: 'max-width:720px' }, h('button', { class: 'x', onclick: closeOv }, '✕'), p.image && h('img', { src: p.image, alt: p.title, style: 'width:100%;max-height:60vh;object-fit:contain;background:var(--bg2)' }),
    h('div', { style: 'padding:22px;display:grid;gap:10px' }, h('h2', { style: 'margin:0' }, p.title), h('p', { class: 'desc', style: 'color:var(--mut);white-space:pre-line;margin:0' }, p.body),
      h('button', { class: 'btn sun', onclick: () => { closeOv(); openChat(`Olá! Vi o trabalho "${p.title}" na galeria e quero uma peça igual ou parecida.`); } }, icon('chat'), 'Quero um igual'))));
}

// ---------- compra: um clique e o contato ja abre com a mensagem pronta ----------
const prodMsg = p => `Olá! Quero comprar: ${p.name} — ${brl(p.price)}.\n${location.origin}${location.pathname}#p=${p.id}`;
function waLink(p) { const n = (S.set.whatsapp || '').replace(/\D/g, ''); return n ? `https://wa.me/${n.length <= 11 ? '55' + n : n}?text=${encodeURIComponent(prodMsg(p))}` : ''; }
function buy(p) { openChat(prodMsg(p)); }

// ---------- orcamento ----------
function calcQuote() {
  const g = +$('#qg').value || 0, hh = +$('#qh').value || 0, m = +$('#qmat').value || 1, q = Math.max(1, +$('#qqty').value || 1);
  const v = Math.max(+S.set.min_quote || 0, (g * S.set.price_gram + hh * S.set.price_hour) * m) * q; $('#qout').textContent = brl(v);
}
function mailQuote() {
  const mat = $('#qmat').selectedOptions[0].text;
  const body = `Olá! Gostaria de um orçamento.\n\nMaterial: ${mat}\nQuantidade: ${$('#qqty').value}\nPeso estimado: ~${$('#qg').value} g\nTempo de impressão: ~${$('#qh').value} h\nEstimativa do site: ${$('#qout').textContent}\n\nDescrição do que preciso (anexe o arquivo 3D ou fotos, se tiver):\n\n`;
  location.href = `mailto:${S.set.quote_email}?subject=${encodeURIComponent('Orçamento - ' + S.set.store_name)}&body=${encodeURIComponent(body)}`;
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
  let seen = false; try { seen = localStorage.getItem('fl_fab_seen') === '1'; } catch (x) {}
  e.lbl = h('span', { class: 'fablbl' }, 'Fale com a gente');
  e.fab = h('button', { class: 'fab' + (seen ? ' calm' : ''), title: 'Chat da loja', 'aria-label': 'Abrir o chat da loja', onclick: () => { try { localStorage.setItem('fl_fab_seen', '1'); } catch (x) {} e.fab.classList.add('calm'); toggleChat(); } }, e.lbl, icon('chat'), e.badge);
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
function beep() { if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return; try { const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = 760; g.gain.value = .05; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + .12); } catch (e) {} }

boot();
