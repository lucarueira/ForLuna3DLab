'use strict';
// Feed privado de projetos (estilo Instagram pessoal) — aba "Feed" do Planner.
// Carregado sob demanda por planner.js; expoe window.PlannerFeed.mount(container).
// Fotos ficam fora da web (DATA/feed) e sao buscadas com fetch + CSRF, exibidas via blob: URL.
(() => {
  const A = window.Admin;
  if (!A) { console.warn('feed.js: Admin indisponivel'); return; }
  const { h, toast, modal } = A;
  const api = (a, b, qs) => A.api(a, b === undefined ? null : b, qs || '');
  const MAX_FILES = 10, MAX_BYTES = 15 * 1024 * 1024;

  // ---------- estilo ----------
  const css = `
  .fd-head{display:flex;gap:18px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
  .fd-av{width:84px;height:84px;border-radius:50%;padding:3px;background:linear-gradient(135deg,var(--sun),var(--moon));flex:none}
  .fd-av img{width:100%;height:100%;border-radius:50%;object-fit:cover;background:var(--bg2);display:block;border:3px solid var(--bg)}
  .fd-info{flex:1;min-width:220px}.fd-info h2{margin:0;font-size:1.25rem;display:flex;gap:8px;align-items:center}
  .fd-bio{color:var(--mut);margin:2px 0 8px;white-space:pre-line}
  .fd-stats{display:flex;gap:20px}.fd-stats b{display:block;font-size:1.1rem}.fd-stats span{color:var(--mut);font-size:.8rem}
  .fd-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
  .fd-bar .grow{flex:1;min-width:200px}
  .fd-root{max-width:980px;margin:0 auto}
  .fd-bar select{width:auto;max-width:200px}
  .fd-bar input,.fd-bar select{background:var(--card);border:1px solid var(--line);color:var(--tx);border-radius:10px;padding:8px 11px;font:inherit;outline:none;min-width:0}
  .fd-bar input{width:100%}
  .fd-seg{display:inline-flex;border:1px solid var(--line);border-radius:10px;overflow:hidden}
  .fd-seg button{border:0;background:var(--card);color:var(--mut);padding:7px 13px;font-weight:700;cursor:pointer}
  .fd-seg button.on{background:linear-gradient(135deg,var(--sun),var(--moon));color:#08101e}
  .fd-tags{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}
  .fd-tag{border:1px solid var(--line);background:var(--card);color:var(--moon2);border-radius:99px;padding:3px 11px;font-size:.82rem;cursor:pointer}
  .fd-tag.on{background:var(--moon);color:#06101f;border-color:transparent;font-weight:800}
  .fd-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}
  .fd-cell{position:relative;aspect-ratio:1/1;background:var(--bg2);overflow:hidden;cursor:pointer;border-radius:4px}
  .fd-cell img{width:100%;height:100%;object-fit:cover;display:block;transition:.25s}
  .fd-cell:hover img{transform:scale(1.04);filter:brightness(.8)}
  .fd-cell .ic{position:absolute;top:6px;right:7px;display:flex;gap:5px;font-size:.95rem;text-shadow:0 1px 4px #000}
  .fd-cell .ov2{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:14px;color:#fff;font-weight:800;opacity:0;transition:.2s;background:rgba(5,8,20,.35)}
  .fd-cell:hover .ov2{opacity:1}
  .fd-ph{width:100%;height:100%;background:linear-gradient(110deg,var(--bg2) 30%,var(--card2) 50%,var(--bg2) 70%);background-size:200% 100%;animation:fdsh 1.3s infinite}
  @keyframes fdsh{to{background-position:-200% 0}}
  .fd-tl{display:grid;gap:18px;max-width:560px;margin:0 auto}
  .fd-post{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden}
  .fd-ph2{display:flex;gap:10px;align-items:center;padding:10px 12px}
  .fd-ph2 .av{width:36px;height:36px;border-radius:50%;object-fit:cover;background:var(--bg2);border:2px solid var(--sun)}
  .fd-ph2 .meta{flex:1;min-width:0}.fd-ph2 .meta b{display:block;font-size:.92rem}.fd-ph2 .meta span{color:var(--mut);font-size:.78rem}
  .fd-car{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;background:#05070f;scrollbar-width:none}
  .fd-car::-webkit-scrollbar{display:none}
  .fd-slide{flex:0 0 100%;scroll-snap-align:center;display:grid;place-items:center;cursor:zoom-in;min-height:200px;max-height:72vh}
  .fd-slide img{max-width:100%;max-height:72vh;display:block;object-fit:contain}
  .fd-dots{display:flex;gap:5px;justify-content:center;padding:8px 0 0}.fd-dots i{width:6px;height:6px;border-radius:50%;background:var(--line)}.fd-dots i.on{background:var(--sun)}
  .fd-act{display:flex;gap:6px;align-items:center;padding:8px 10px 0}
  .fd-act button{border:0;background:none;color:var(--tx);font-size:1.35rem;cursor:pointer;padding:4px 7px;border-radius:8px;transition:.15s}
  .fd-act button:hover{background:var(--card2);transform:scale(1.1)}
  .fd-act .sp{flex:1}
  .fd-cap{padding:6px 14px 4px;white-space:pre-wrap;word-break:break-word}
  .fd-cap a{color:var(--moon2);cursor:pointer;text-decoration:none;font-weight:700}.fd-cap a:hover{text-decoration:underline}
  .fd-links{display:flex;gap:6px;flex-wrap:wrap;padding:2px 14px 4px}
  .fd-chip{background:var(--bg2);border:1px solid var(--line);border-radius:99px;padding:2px 10px;font-size:.78rem;color:var(--mut)}
  .fd-when{padding:2px 14px 12px;color:var(--mut);font-size:.78rem}
  .fd-more{display:flex;justify-content:center;padding:18px}
  .fd-empty{text-align:center;color:var(--mut);padding:44px 10px}.fd-empty b{display:block;font-size:2.4rem}
  /* compositor */
  .fd-drop{border:2px dashed var(--line);border-radius:14px;padding:22px;text-align:center;color:var(--mut);cursor:pointer;transition:.2s}
  .fd-drop.over,.fd-drop:hover{border-color:var(--sun);color:var(--tx);background:rgba(255,157,28,.06)}
  .fd-prev{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px;margin:10px 0}
  .fd-pi{position:relative;aspect-ratio:1/1;border-radius:10px;overflow:hidden;background:var(--bg2);border:1px solid var(--line)}
  .fd-pi img{width:100%;height:100%;object-fit:cover}
  .fd-pi .rm,.fd-pi .mv{position:absolute;border:0;background:rgba(5,8,20,.75);color:#fff;border-radius:50%;width:24px;height:24px;cursor:pointer;line-height:24px;padding:0}
  .fd-pi .rm{top:4px;right:4px}.fd-pi .mv.l{bottom:4px;left:4px}.fd-pi .mv.r{bottom:4px;right:4px}
  .fd-pi .n{position:absolute;top:4px;left:4px;background:var(--sun);color:#150a00;font-weight:800;font-size:.7rem;border-radius:99px;padding:0 6px}
  .fd-form{display:grid;gap:10px}.fd-form .row2{display:grid;grid-template-columns:1fr 1fr;gap:10px}.fd-form .row3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px}
  @media(max-width:640px){.fd-form .row2,.fd-form .row3{grid-template-columns:1fr}}
  .fd-form textarea{min-height:92px}
  .fd-bar2{height:8px;border-radius:99px;background:var(--bg2);overflow:hidden}.fd-bar2 i{display:block;height:100%;width:0;background:linear-gradient(90deg,var(--sun),var(--moon));transition:width .15s}
  .fd-mini{border:1px dashed var(--line);border-radius:14px;padding:10px;margin-top:6px}.fd-mini h4{margin:0 0 8px;color:var(--mut);font-size:.8rem;text-transform:uppercase;letter-spacing:.08em}
  /* lightbox */
  .fd-lb{position:fixed;inset:0;z-index:300;background:rgba(2,4,12,.96);display:flex;flex-direction:column;user-select:none;touch-action:none}
  .fd-lb .top{display:flex;justify-content:space-between;align-items:center;padding:10px 14px;color:#fff;gap:10px}
  .fd-lb .top button,.fd-lb .nav{border:0;background:rgba(255,255,255,.12);color:#fff;border-radius:99px;min-width:40px;height:40px;font-size:1.1rem;cursor:pointer;padding:0 12px}
  .fd-lb .top button:hover,.fd-lb .nav:hover{background:rgba(255,157,28,.5)}
  .fd-lb .stage{flex:1;position:relative;overflow:hidden;display:grid;place-items:center}
  .fd-lb .stage img{max-width:100%;max-height:100%;transition:transform .12s;cursor:zoom-in;will-change:transform}
  .fd-lb .nav{position:absolute;top:50%;transform:translateY(-50%);width:46px;height:46px;z-index:2}.fd-lb .nav.l{left:12px}.fd-lb .nav.r{right:12px}
  .fd-lb .cap{color:#dfe5ff;padding:10px 16px 16px;max-height:24vh;overflow:auto;text-align:center;white-space:pre-wrap;word-break:break-word}
  .fd-lb .spin{color:#fff;opacity:.7}`;
  const st = document.createElement('style'); st.textContent = css; document.head.append(st);

  // ---------- imagens privadas (fetch + CSRF -> blob:) com fila e cache ----------
  const cache = new Map(); let running = 0; const queue = [];
  const key = (id, size) => id + ':' + size;
  function pump() {
    while (running < 4 && queue.length) {
      const j = queue.shift(); running++;
      fetch(`api.php?a=feed_img&id=${j.id}&size=${j.size}`, { credentials: 'same-origin', headers: { 'X-CSRF': A.csrf || '' } })
        .then(r => { if (!r.ok) throw new Error('img ' + r.status); return r.blob(); })
        .then(b => j.ok(URL.createObjectURL(b))).catch(e => j.no(e)).finally(() => { running--; pump(); });
    }
  }
  function blobUrl(id, size, prio) {
    const k = key(id, size); if (!cache.has(k)) cache.set(k, new Promise((ok, no) => { const j = { id, size, ok, no }; prio ? queue.unshift(j) : queue.push(j); pump(); }));
    return cache.get(k).catch(e => { cache.delete(k); throw e; });
  }
  const io = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); e.target.__load && e.target.__load(); } }), { rootMargin: '300px' }) : null;
  function pic(id, size, alt, onload) {
    const img = h('img', { alt: alt || '', draggable: 'false' });
    img.__load = () => blobUrl(id, size).then(u => { img.src = u; onload && onload(img); }).catch(() => { img.alt = 'Falha ao carregar'; });
    io ? io.observe(img) : img.__load();
    return img;
  }
  function purgeCache() { cache.forEach(p => p.then(u => URL.revokeObjectURL(u)).catch(() => {})); cache.clear(); }

  // ---------- utilitarios ----------
  const pad = n => String(n).padStart(2, '0');
  function rel(ts) {
    const s = Math.max(0, Date.now() / 1000 - ts), d = Math.floor(s / 86400);
    if (s < 3600) return 'agora há pouco'; if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
    if (d === 1) return 'ontem'; if (d < 7) return `há ${d} dias`; if (d < 30) return `há ${Math.floor(d / 7)} sem.`;
    if (d < 365) return `há ${Math.floor(d / 30)} ${Math.floor(d / 30) === 1 ? 'mês' : 'meses'}`;
    const x = new Date(ts * 1000); return `${pad(x.getDate())}/${pad(x.getMonth() + 1)}/${x.getFullYear()}`;
  }
  const full = ts => { const x = new Date(ts * 1000); return `${pad(x.getDate())}/${pad(x.getMonth() + 1)}/${x.getFullYear()} ${pad(x.getHours())}:${pad(x.getMinutes())}`; };
  const localInput = ts => { const x = ts ? new Date(ts * 1000) : new Date(); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`; };
  const monthLabel = m => { const [y, mo] = m.split('-'); return ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][+mo - 1] + '/' + y; };
  // legenda -> nos DOM (hashtags clicaveis); nunca innerHTML
  function captionNodes(text, onTag) {
    return String(text || '').split(/(#[\p{L}\p{N}_]+)/u).map(p => /^#[\p{L}\p{N}_]+$/u.test(p) ? h('a', { onclick: e => { e.stopPropagation(); onTag(p.slice(1).toLowerCase()); } }, p) : p);
  }

  // ---------- estado ----------
  const S = { view: 'grid', tab: 'all', tag: '', month: '', q: '', posts: [], offset: 0, more: false, loading: false, stats: { posts: 0, photos: 0, projects: 0 }, months: [], tags: [], profile: { name: 'For Luna 3D Lab', bio: '' } };
  let root = null, listEl = null, moreEl = null, headEl = null, tagsEl = null, monthSel = null, seq = 0, sentinelObs = null;

  const qs = off => '&offset=' + off + '&limit=' + (S.view === 'grid' ? 24 : 8) + (S.tab === 'fav' ? '&fav=1' : '') + (S.tab === 'saved' ? '&saved=1' : '') + (S.tab === 'project' ? '&project=1' : '')
    + (S.tag ? '&tag=' + encodeURIComponent(S.tag) : '') + (S.month ? '&month=' + S.month : '') + (S.q ? '&q=' + encodeURIComponent(S.q) : '');

  async function loadMeta() {
    try { const [p, t] = await Promise.all([api('feed_profile_get'), api('feed_tags')]); S.profile = p; S.tags = t.tags; } catch (e) { /* segue sem */ }
    drawHead(); drawTags();
  }
  async function reload() {
    const my = ++seq; S.offset = 0; S.posts = []; S.more = false; S.loading = true; drawList();
    try {
      const r = await api('feed_list', null, qs(0)); if (my !== seq) return;
      S.posts = r.posts; S.more = r.more; S.offset = r.posts.length; S.stats = r.stats; S.months = r.months; S.loading = false; drawHead(); drawMonths(); drawList();
    } catch (e) { if (my === seq) { S.loading = false; listEl.replaceChildren(h('div', { class: 'fd-empty' }, 'Erro ao carregar o feed: ' + e.message)); } }
  }
  async function loadMore() {
    if (S.loading || !S.more) return; const my = seq; S.loading = true; drawMore();
    try {
      const r = await api('feed_list', null, qs(S.offset)); if (my !== seq) return;
      S.posts = S.posts.concat(r.posts); S.more = r.more; S.offset += r.posts.length; S.loading = false;
      appendItems(r.posts); drawMore();
    } catch (e) { S.loading = false; toast(e.message); drawMore(); }
  }

  // ---------- desenho ----------
  function drawHead() {
    if (!headEl) return;
    const s = S.stats;
    headEl.replaceChildren(
      h('div', { class: 'fd-av' }, h('img', { src: '../assets/favicon.png', alt: '' })),
      h('div', { class: 'fd-info' },
        h('h2', {}, S.profile.name, h('button', { class: 'btn sm', title: 'Editar perfil', onclick: editProfile }, '✏️')),
        h('div', { class: 'fd-bio' }, S.profile.bio || ''),
        h('div', { class: 'fd-stats' }, h('div', {}, h('b', {}, s.posts || 0), h('span', {}, 'posts')), h('div', {}, h('b', {}, s.photos || 0), h('span', {}, 'fotos')), h('div', {}, h('b', {}, s.projects || 0), h('span', {}, 'projetos')))),
      h('button', { class: 'btn sun', onclick: () => composer(null) }, '＋ Novo post'));
  }
  function drawTags() {
    if (!tagsEl) return;
    tagsEl.replaceChildren(...S.tags.map(t => h('button', { class: 'fd-tag' + (S.tag === t.tag ? ' on' : ''), onclick: () => setTag(S.tag === t.tag ? '' : t.tag) }, '#' + t.tag + ' · ' + t.n)));
    tagsEl.style.display = S.tags.length ? '' : 'none';
  }
  function drawMonths() {
    if (!monthSel) return;
    monthSel.replaceChildren(h('option', { value: '' }, 'Todos os meses'), ...S.months.map(m => h('option', { value: m }, monthLabel(m))));
    monthSel.value = S.month;
  }
  function setTag(t) { S.tag = t; drawTags(); reload(); }

  function drawList() {
    if (!listEl) return;
    listEl.className = S.view === 'grid' ? 'fd-grid' : 'fd-tl';
    if (S.loading && !S.posts.length) { listEl.replaceChildren(...Array.from({ length: S.view === 'grid' ? 9 : 2 }, () => S.view === 'grid' ? h('div', { class: 'fd-cell' }, h('div', { class: 'fd-ph' })) : h('div', { class: 'fd-post', style: { height: '320px' } }, h('div', { class: 'fd-ph', style: { height: '100%' } })))); drawMore(); return; }
    if (!S.posts.length) {
      listEl.className = '';
      const filtered = S.tab !== 'all' || S.tag || S.month || S.q;
      listEl.replaceChildren(h('div', { class: 'fd-empty' }, h('b', {}, '📸'), filtered ? 'Nenhum post encontrado com esses filtros.' : 'Seu feed está vazio. Publique a primeira foto de um projeto!',
        filtered ? null : h('div', { style: { marginTop: '12px' } }, h('button', { class: 'btn sun', onclick: () => composer(null) }, '＋ Novo post'))));
      drawMore(); return;
    }
    listEl.replaceChildren(); appendItems(S.posts); drawMore();
  }
  function appendItems(posts) { listEl.append(...posts.map(p => S.view === 'grid' ? cell(p) : card(p))); }
  function drawMore() {
    if (!moreEl) return;
    moreEl.replaceChildren(...[S.loading && S.posts.length ? h('span', { class: 'mut' }, 'Carregando…') : (S.more ? h('button', { class: 'btn', onclick: loadMore }, 'Carregar mais') : null)].filter(Boolean));
    if (sentinelObs) { sentinelObs.disconnect(); if (S.more) sentinelObs.observe(moreEl); }
  }

  function cell(p) {
    return h('div', { class: 'fd-cell', onclick: () => lightbox(p, 0) }, p.images.length ? pic(p.images[0].id, 'thumb', 'projeto') : h('div', { class: 'fd-ph' }),
      h('div', { class: 'ic' }, p.is_project ? '🛠' : null, p.favorite ? '❤️' : null, p.images.length > 1 ? '🗂' : null),
      h('div', { class: 'ov2' }, p.favorite ? '❤️' : '', p.images.length > 1 ? `🗂 ${p.images.length}` : ''));
  }

  function card(p) {
    const dots = p.images.length > 1 ? h('div', { class: 'fd-dots' }, ...p.images.map((_, i) => h('i', { class: i ? '' : 'on' }))) : null;
    const car = h('div', { class: 'fd-car', onscroll: () => { if (!dots) return; const i = Math.round(car.scrollLeft / car.clientWidth); [...dots.children].forEach((d, k) => d.classList.toggle('on', k === i)); } },
      ...p.images.map((im, i) => h('div', { class: 'fd-slide', onclick: () => lightbox(p, i) }, pic(im.id, 'full', 'foto ' + (i + 1)))));
    const heart = h('button', { title: 'Curtir (favorito)', onclick: () => toggle(p, 'favorite', heart) }, p.favorite ? '❤️' : '🤍');
    const save = h('button', { title: 'Salvar', onclick: () => toggle(p, 'saved', save) }, p.saved ? '🔖' : '🏷️');
    const links = [p.model_name ? '📐 ' + p.model_name : null, p.product_name ? '🛍 ' + p.product_name : null, p.order_code ? '📦 Pedido ' + p.order_code : null, p.is_project ? '🛠 Projeto' : null].filter(Boolean);
    return h('article', { class: 'fd-post' },
      h('div', { class: 'fd-ph2' }, h('img', { class: 'av', src: '../assets/favicon.png', alt: '' }), h('div', { class: 'meta' }, h('b', {}, S.profile.name), h('span', {}, p.place || full(p.taken_at))),
        h('button', { class: 'btn sm', title: 'Editar', onclick: () => composer(p) }, '✏️'), h('button', { class: 'btn sm red', title: 'Excluir', onclick: () => del(p) }, '🗑')),
      car, dots,
      h('div', { class: 'fd-act' }, heart, save, h('button', { title: 'Ver em tela cheia', onclick: () => lightbox(p, 0) }, '⛶'), h('span', { class: 'sp' }), h('span', { class: 'mut small' }, p.images.length + (p.images.length === 1 ? ' foto' : ' fotos'))),
      p.caption ? h('div', { class: 'fd-cap' }, ...captionNodes(p.caption, setTag)) : null,
      links.length ? h('div', { class: 'fd-links' }, ...links.map(l => h('span', { class: 'fd-chip' }, l))) : null,
      h('div', { class: 'fd-when', title: full(p.taken_at) }, rel(p.taken_at)));
  }

  async function toggle(p, field, btn) {
    try {
      const r = await api('feed_toggle', { id: p.id, field }); p[field] = r.value;
      btn.textContent = field === 'favorite' ? (r.value ? '❤️' : '🤍') : (r.value ? '🔖' : '🏷️');
      if ((S.tab === 'fav' && field === 'favorite' && !r.value) || (S.tab === 'saved' && field === 'saved' && !r.value)) reload();
      else { const s = await api('feed_list', null, '&limit=1'); S.stats = s.stats; drawHead(); }
    } catch (e) { toast(e.message); }
  }
  async function del(p) {
    if (!(await A.confirm('Excluir este post e suas fotos? Não dá para desfazer.'))) return;
    try { await api('feed_delete', { id: p.id }); toast('Post excluído'); loadMeta(); reload(); } catch (e) { toast(e.message); }
  }

  // ---------- perfil ----------
  function editProfile() {
    const name = h('input', { value: S.profile.name, maxlength: 40 }), bio = h('textarea', { rows: 3, maxlength: 200 }, S.profile.bio || ''), err = h('div', { class: 'err' });
    const m = modal('Editar perfil', h('div', { class: 'fd-form' }, A.field('Nome', name), A.field('Bio', bio), err),
      { buttons: [h('button', { class: 'btn sun', onclick: async () => { try { await api('feed_profile_save', { name: name.value, bio: bio.value }); S.profile = { name: name.value.trim() || 'For Luna 3D Lab', bio: bio.value.trim() }; m.close(); drawHead(); reload(); toast('Perfil salvo ✓'); } catch (e) { err.textContent = e.message; } } }, 'Salvar')] });
  }

  // ---------- lightbox ----------
  function lightbox(p, start) {
    let i = start, scale = 1, tx = 0, ty = 0, drag = null, sx = 0; const n = p.images.length;
    const img = h('img', { alt: '' }), spin = h('div', { class: 'spin' }, 'Carregando…');
    const counter = h('span', {}, ''), cap = h('div', { class: 'cap' }, ...captionNodes(p.caption, t => { close(); setTag(t); }));
    const apply = () => { img.style.transform = `translate(${tx}px,${ty}px) scale(${scale})`; img.style.cursor = scale > 1 ? 'grab' : 'zoom-in'; };
    const reset = () => { scale = 1; tx = ty = 0; apply(); };
    const show = k => {
      i = (k + n) % n; reset(); counter.textContent = n > 1 ? `${i + 1} / ${n}` : ''; img.style.opacity = '.3'; stage.append(spin);
      blobUrl(p.images[i].id, 'full', true).then(u => { if (!ov.isConnected) return; img.src = u; img.style.opacity = '1'; spin.remove(); }).catch(() => { spin.textContent = 'Falha ao carregar a foto'; });
      if (n > 1) { blobUrl(p.images[(i + 1) % n].id, 'full').catch(() => {}); }
    };
    const zoom = d => { scale = Math.min(5, Math.max(1, +(scale * d).toFixed(2))); if (scale === 1) { tx = ty = 0; } apply(); };
    const dl = async () => { try { const r = await fetch(`api.php?a=feed_img&id=${p.images[i].id}&size=full&download=1`, { credentials: 'same-origin', headers: { 'X-CSRF': A.csrf || '' } }); if (!r.ok) throw new Error('Falha no download'); const b = await r.blob(); const a = h('a', { href: URL.createObjectURL(b), download: `forluna-projeto-${p.images[i].id}.webp` }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); } catch (e) { toast(e.message); } };
    const key = e => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') show(i + 1); else if (e.key === 'ArrowLeft') show(i - 1); else if (e.key === '+' || e.key === '=') zoom(1.4); else if (e.key === '-') zoom(1 / 1.4); else if (e.key === '0') reset(); };
    const close = () => { document.removeEventListener('keydown', key); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); document.body.style.overflow = ''; ov.remove(); };
    const stage = h('div', { class: 'stage' }, img);
    const ov = h('div', { class: 'fd-lb' },
      h('div', { class: 'top' }, h('div', {}, h('b', {}, S.profile.name), ' ', h('span', { class: 'mut' }, p.place ? p.place + ' · ' : '', rel(p.taken_at))), counter,
        h('div', { style: { display: 'flex', gap: '6px' } }, h('button', { title: 'Zoom −', onclick: () => zoom(1 / 1.4) }, '−'), h('button', { title: 'Zoom +', onclick: () => zoom(1.4) }, '+'), h('button', { title: 'Baixar original', onclick: dl }, '⬇'), h('button', { title: 'Fechar (Esc)', onclick: close }, '✕'))),
      stage, p.caption ? cap : null);
    if (n > 1) stage.append(h('button', { class: 'nav l', onclick: () => show(i - 1) }, '‹'), h('button', { class: 'nav r', onclick: () => show(i + 1) }, '›'));
    // zoom por clique / roda, arrasto com zoom, swipe sem zoom
    img.addEventListener('click', () => { if (drag && drag.moved) return; scale > 1 ? reset() : zoom(2); });
    stage.addEventListener('wheel', e => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2); }, { passive: false });
    const down = e => { const t = e.touches ? e.touches[0] : e; drag = { x: t.clientX, y: t.clientY, tx, ty, moved: false }; sx = t.clientX; };
    const move = e => { if (!drag) return; const t = e.touches ? e.touches[0] : e; const dx = t.clientX - drag.x, dy = t.clientY - drag.y; if (Math.abs(dx) + Math.abs(dy) > 5) drag.moved = true; if (scale > 1) { tx = drag.tx + dx; ty = drag.ty + dy; apply(); } };
    const up = e => { if (!drag) return; const t = e.changedTouches ? e.changedTouches[0] : e; const dx = t.clientX - sx; if (scale === 1 && Math.abs(dx) > 60 && n > 1 && drag.moved) show(i + (dx < 0 ? 1 : -1)); setTimeout(() => { drag = null; }, 0); };
    stage.addEventListener('mousedown', down); window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    stage.addEventListener('touchstart', down, { passive: true }); stage.addEventListener('touchmove', move, { passive: true }); stage.addEventListener('touchend', up);
    document.addEventListener('keydown', key); document.body.style.overflow = 'hidden'; document.body.append(ov); show(i);
  }

  // ---------- compositor (novo / editar) ----------
  async function composer(post) {
    const edit = !!post; const files = []; let busy = false;
    const caption = h('textarea', { rows: 4, maxlength: 2200, placeholder: 'Legenda… use #hashtags para organizar (ex.: #lunaMoon #PETG #miniatura)' }, post ? post.caption : '');
    const when = h('input', { type: 'datetime-local', value: localInput(post && post.taken_at) });
    const place = h('input', { value: post ? post.place : '', maxlength: 80, placeholder: 'Local / impressora (ex.: A1 Mini)', list: 'fd-places' });
    const model = h('select', {}, h('option', { value: '' }, '— Modelo 3D (opcional) —')), prod = h('select', {}, h('option', { value: '' }, '— Produto (opcional) —'));
    const order = h('input', { value: post ? post.order_code : '', maxlength: 30, placeholder: 'Código do pedido (opcional)' });
    const proj = h('input', { type: 'checkbox', checked: post ? !!post.is_project : false });
    const err = h('div', { class: 'err' }), prog = h('div', { class: 'fd-bar2', style: { display: 'none' } }, h('i'));
    const prevGrid = h('div', { class: 'fd-prev' }), mini = h('div', { class: 'fd-mini' });
    const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { addFiles([...input.files]); input.value = ''; } });
    const drop = h('div', { class: 'fd-drop', onclick: () => input.click() }, h('div', { style: { fontSize: '2rem' } }, '📷'), h('b', {}, 'Toque para escolher fotos ou arraste aqui'), h('div', { class: 'small' }, `Até ${MAX_FILES} fotos · 15 MB cada · JPG, PNG, WebP`));
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => addFiles([...e.dataTransfer.files]));

    function addFiles(list) {
      for (const f of list) {
        if (!/^image\//.test(f.type)) { toast(`"${f.name}" não é uma imagem`); continue; }
        if (f.size > MAX_BYTES) { toast(`"${f.name}" passa de 15 MB`); continue; }
        if (files.length >= MAX_FILES) { toast(`Máximo de ${MAX_FILES} fotos`); break; }
        files.push({ f, url: URL.createObjectURL(f) });
      }
      draw();
    }
    function draw() {
      prevGrid.replaceChildren(...files.map((x, k) => h('div', { class: 'fd-pi' }, h('img', { src: x.url, alt: '' }), h('span', { class: 'n' }, k + 1),
        h('button', { class: 'rm', title: 'Remover', onclick: () => { URL.revokeObjectURL(x.url); files.splice(k, 1); draw(); } }, '✕'),
        k > 0 ? h('button', { class: 'mv l', title: 'Mover para trás', onclick: () => { files.splice(k - 1, 0, files.splice(k, 1)[0]); draw(); } }, '‹') : null,
        k < files.length - 1 ? h('button', { class: 'mv r', title: 'Mover para frente', onclick: () => { files.splice(k + 1, 0, files.splice(k, 1)[0]); draw(); } }, '›') : null)));
      drawMini();
    }
    function drawMini() {
      const tags = [...new Set((caption.value.match(/#[\p{L}\p{N}_]+/gu) || []))];
      mini.replaceChildren(h('h4', {}, 'Pré-visualização'),
        h('div', { class: 'fd-post' }, files[0] ? h('div', { style: { background: '#05070f', textAlign: 'center' } }, h('img', { src: files[0].url, alt: '', style: { maxWidth: '100%', maxHeight: '240px', objectFit: 'contain' } })) : (edit ? h('div', { class: 'fd-cap mut' }, `${post.images.length} foto(s) já publicadas (as fotos não podem ser trocadas; exclua e publique de novo se precisar).`) : h('div', { class: 'fd-cap mut' }, 'Escolha as fotos acima.')),
          h('div', { class: 'fd-cap' }, ...captionNodes(caption.value, () => {})), tags.length ? h('div', { class: 'fd-links' }, ...tags.map(t => h('span', { class: 'fd-chip' }, t))) : null,
          h('div', { class: 'fd-when' }, `${when.value ? full(Math.floor(new Date(when.value).getTime() / 1000) || Math.floor(Date.now() / 1000)) : ''}${place.value ? ' · ' + place.value : ''}${proj.checked ? ' · 🛠 Projeto' : ''}`)));
    }
    [caption, when, place, proj].forEach(e => e.addEventListener('input', drawMini)); proj.addEventListener('change', drawMini);

    // selects de vinculo (modelos e produtos); falhas nao impedem o post
    api('mod_list').then(r => { (r.models || []).forEach(m => model.append(h('option', { value: m.id }, m.name))); if (post && post.model_id) model.value = post.model_id; }).catch(() => {});
    api('products').then(r => { (r || []).forEach(p => prod.append(h('option', { value: p.id }, p.name))); if (post && post.product_id) prod.value = post.product_id; }).catch(() => {});

    const body = h('div', { class: 'fd-form' },
      h('datalist', { id: 'fd-places' }, h('option', { value: 'A1 Mini' }), h('option', { value: 'Bancada' }), h('option', { value: 'Estúdio de fotos' })),
      edit ? null : drop, edit ? null : input, edit ? null : prevGrid,
      A.field('Legenda', caption), h('div', { class: 'row2' }, A.field('Data e hora', when), A.field('Local / impressora', place)),
      h('div', { class: 'row3' }, A.field('Modelo 3D', model), A.field('Produto', prod), A.field('Pedido', order)),
      h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, proj, ' Marcar como projeto'), prog, err, mini);
    drawMini();

    const m = modal(edit ? 'Editar post' : 'Novo post', body, { wide: true, onclose: () => files.forEach(x => URL.revokeObjectURL(x.url)), buttons: [
      h('button', { class: 'btn sun', onclick: async e => {
        if (busy) return; err.textContent = '';
        if (!edit && !files.length) { err.textContent = 'Escolha ao menos uma foto.'; return; }
        busy = true; e.target.disabled = true;
        const fields = { caption: caption.value, taken_at: when.value, place: place.value, model_id: model.value, product_id: prod.value, order_code: order.value, is_project: proj.checked ? 1 : 0 };
        try {
          if (edit) await api('feed_update', { id: post.id, ...fields, model_id: +model.value || 0, product_id: +prod.value || 0 });
          else await upload(fields, files.map(x => x.f), prog);
          m.close(); toast(edit ? 'Post atualizado ✓' : 'Publicado ✓'); loadMeta(); reload();
        } catch (x) { err.textContent = x.message; busy = false; e.target.disabled = false; prog.style.display = 'none'; }
      } }, edit ? 'Salvar' : 'Publicar')] });
  }

  // upload multipart com barra de progresso (XHR)
  function upload(fields, list, prog) {
    return new Promise((ok, no) => {
      const fd = new FormData(); Object.entries(fields).forEach(([k, v]) => fd.append(k, v)); list.forEach(f => fd.append('images[]', f, f.name));
      const x = new XMLHttpRequest(); x.open('POST', 'api.php?a=feed_save'); x.withCredentials = true; x.setRequestHeader('X-CSRF', A.csrf || '');
      prog.style.display = ''; x.upload.onprogress = e => { if (e.lengthComputable) prog.firstChild.style.width = Math.round(e.loaded / e.total * 100) + '%'; };
      x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch (e) { /* resposta invalida */ } if (x.status === 401) return no(new Error('Sessão expirada. Entre novamente.')); x.status >= 200 && x.status < 300 && !j.error ? ok(j) : no(new Error(j.error || 'Falha no envio (' + x.status + ')')); };
      x.onerror = () => no(new Error('Erro de conexão durante o envio')); x.send(fd);
    });
  }

  // ---------- montagem ----------
  let t = null;
  function mount(c) {
    unmount();
    root = c;
    headEl = h('div', { class: 'fd-head' });
    const seg = (id, label) => h('button', { class: S.tab === id ? 'on' : '', onclick: () => { S.tab = id; [...tabSeg.children].forEach(b => b.classList.toggle('on', b.dataset.id === id)); reload(); } }, label);
    const tabSeg = h('div', { class: 'fd-seg' }); [['all', 'Todos'], ['fav', '❤ Favoritos'], ['saved', '🔖 Salvos'], ['project', '🛠 Projetos']].forEach(([id, l]) => { const b = seg(id, l); b.dataset.id = id; tabSeg.append(b); });
    const viewSeg = h('div', { class: 'fd-seg' }); [['grid', '▦ Grade'], ['timeline', '☰ Linha do tempo']].forEach(([id, l]) => { const b = h('button', { class: S.view === id ? 'on' : '', onclick: () => { if (S.view === id) return; S.view = id; [...viewSeg.children].forEach(x => x.classList.toggle('on', x.dataset.id === id)); reload(); } }, l); b.dataset.id = id; viewSeg.append(b); });
    monthSel = h('select', { onchange: () => { S.month = monthSel.value; reload(); } }, h('option', { value: '' }, 'Todos os meses'));
    const search = h('input', { type: 'search', placeholder: 'Buscar na legenda, local ou pedido…', value: S.q, oninput: () => { clearTimeout(t); t = setTimeout(() => { S.q = search.value.trim(); reload(); }, 300); } });
    tagsEl = h('div', { class: 'fd-tags' }); listEl = h('div', { class: 'fd-grid' }); moreEl = h('div', { class: 'fd-more' });
    c.replaceChildren(h('div', { class: 'fd-root' }, headEl, h('div', { class: 'fd-bar' }, tabSeg, viewSeg, monthSel, h('div', { class: 'grow' }, search)), tagsEl, listEl, moreEl));
    sentinelObs = 'IntersectionObserver' in window ? new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) loadMore(); }, { rootMargin: '400px' }) : null;
    drawHead(); drawTags(); loadMeta(); reload();
  }
  function unmount() { if (sentinelObs) sentinelObs.disconnect(); sentinelObs = null; clearTimeout(t); root = listEl = moreEl = headEl = tagsEl = monthSel = null; seq++; }

  window.PlannerFeed = { mount, unmount, purge: purgeCache };
})();
