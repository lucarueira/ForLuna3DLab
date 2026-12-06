'use strict';
// Planner do painel For Luna 3D Lab: afazeres, fila de impressoes, metas e graficos de progresso diario.
// Carregado depois de admin.js; registra a pagina 'planner' (order 12). Graficos em SVG puro.
(() => {
  const A = window.Admin;
  if (!A || !A.registerPage) { console.warn('planner.js: Admin indisponivel'); return; }
  const { h, toast, modal, field } = A;
  const api = (a, b, qs) => A.api(a, b === undefined ? null : b, qs || '');

  // ---------- datas ----------
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
  const mondayOf = s => { const d = parse(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); };
  const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const WDL = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const dmy = s => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const longDate = s => `${cap(WDL[parse(s).getDay()])}, ${dmy(s)}/${s.slice(0, 4)}`;
  const todayStr = () => ymd(new Date());
  const fh = v => (Math.round(v * 10) / 10).toLocaleString('pt-BR') + ' h';
  const nz = v => (Number.isFinite(+v) ? +v : 0);

  const PRIO = { alta: ['Alta', '#ff5d6c'], media: ['Média', '#ffcf4d'], baixa: ['Baixa', '#2fd27a'] };
  const STATUS = { fila: 'Na fila', imprimindo: 'Imprimindo', concluida: 'Concluída', falhou: 'Falhou' };
  const CATS = ['Impressão', 'Embalar/Enviar', 'Atendimento', 'Conteúdo/Postagem', 'Compras', 'Estudos/Outros'];

  // ---------- estilo (injetado; usa as variaveis do admin) ----------
  const css = `
  .pl-nav{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px}
  .pl-nav .dt{font-weight:800;font-size:1.05rem;min-width:190px;text-align:center}
  .pl-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}
  @media(max-width:980px){.pl-grid{grid-template-columns:1fr}}
  .pl-hero{display:grid;grid-template-columns:auto 1fr;gap:20px;align-items:center;margin-bottom:16px}
  @media(max-width:700px){.pl-hero{grid-template-columns:1fr}}
  .pl-ring{width:112px;height:112px;position:relative}
  .pl-ring b{position:absolute;inset:0;display:grid;place-items:center;font-size:1.5rem}
  .pl-bar{height:10px;border-radius:99px;background:var(--bg2);overflow:hidden;border:1px solid var(--line)}
  .pl-bar i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,var(--sun),var(--moon));transition:width .4s}
  .pl-bar.warn i{background:linear-gradient(90deg,var(--warn),var(--bad))}
  .pl-meters{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:10px}
  .pl-meters small{color:var(--mut);display:flex;justify-content:space-between;margin-bottom:4px}
  .pl-phrase{font-weight:800;margin:0 0 4px;font-size:1.05rem}
  .pl-card h3{margin:0 0 10px;display:flex;align-items:center;gap:8px}
  .pl-card h3 .sp{flex:1}
  .pl-row{display:flex;gap:10px;align-items:flex-start;padding:10px;border:1px solid var(--line);border-radius:12px;background:var(--bg2);margin-bottom:8px}
  .pl-row.done{opacity:.55}.pl-row.done .t{text-decoration:line-through}
  .pl-row.over{border-color:var(--bad)}
  .pl-row input[type=checkbox]{width:20px;height:20px;margin-top:2px;accent-color:var(--sun);flex:none}
  .pl-row .main{flex:1;min-width:0}.pl-row .t{font-weight:700;word-break:break-word}
  .pl-meta{display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;color:var(--mut);font-size:.78rem;align-items:center}
  .pl-dot{width:9px;height:9px;border-radius:50%;display:inline-block}
  .pl-act{display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end}
  .pl-act button{border:1px solid var(--line);background:var(--card2);color:var(--tx);border-radius:8px;padding:4px 8px;font-size:.78rem;cursor:pointer}
  .pl-act button:hover{border-color:var(--sun)}
  .pl-empty{color:var(--mut);padding:14px;text-align:center;border:1px dashed var(--line);border-radius:12px}
  .pl-sug{border:1px dashed var(--moon);border-radius:12px;padding:10px;margin-top:12px;background:rgba(61,165,255,.07)}
  .pl-sug b{display:block;margin-bottom:6px}
  .pl-week{display:grid;grid-template-columns:repeat(7,minmax(150px,1fr));gap:10px;overflow-x:auto;padding-bottom:6px}
  .pl-day{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px;min-height:160px}
  .pl-day.today{border-color:var(--sun);box-shadow:0 0 0 1px var(--sun) inset}
  .pl-day h4{margin:0 0 2px;cursor:pointer}.pl-day h4:hover{color:var(--sun)}
  .pl-day .cnt{font-size:.74rem;color:var(--mut);margin-bottom:8px}
  .pl-mini{font-size:.8rem;padding:5px 7px;border-radius:8px;background:var(--bg2);border:1px solid var(--line);margin-bottom:5px;display:flex;gap:6px;align-items:flex-start;word-break:break-word}
  .pl-mini.done{opacity:.5;text-decoration:line-through}
  .pl-mini input{accent-color:var(--sun);margin-top:2px}
  .pl-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:16px}
  .pl-kpi{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px}
  .pl-kpi span{color:var(--mut);font-size:.78rem;display:block}.pl-kpi b{font-size:1.6rem;display:block;line-height:1.2}.pl-kpi em{font-style:normal;font-size:.8rem}
  .up{color:var(--ok)}.down{color:var(--bad)}.flat{color:var(--mut)}
  .pl-chart{width:100%;height:auto;display:block}
  .pl-chart text{fill:var(--mut);font-size:11px}
  .pl-tip{position:fixed;z-index:400;pointer-events:none;background:var(--card2);border:1px solid var(--sun);border-radius:10px;padding:8px 11px;font-size:.8rem;line-height:1.4;max-width:240px;box-shadow:0 8px 24px rgba(0,0,0,.5)}
  .pl-legend{display:flex;gap:14px;flex-wrap:wrap;color:var(--mut);font-size:.78rem;margin:6px 0 0}
  .pl-legend i{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:5px;vertical-align:-1px}
  .pl-heat{display:grid;grid-auto-flow:column;grid-template-rows:repeat(7,16px);gap:3px;overflow-x:auto;padding:4px 0}
  .pl-heat i{width:16px;height:16px;border-radius:4px;background:var(--bg2);border:1px solid var(--line);display:block}
  .pl-goals{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
  .pl-wd{display:flex;gap:6px;flex-wrap:wrap}.pl-wd label{display:flex;gap:4px;align-items:center;font-size:.85rem}
  .pl-tabs{margin-bottom:14px}`;
  const styleEl = document.createElement('style'); styleEl.textContent = css; document.head.append(styleEl);

  // ---------- estado ----------
  const S = { date: todayStr(), tab: 'hoje', today: todayStr(), range: 30, products: null, models: null };
  let body, titleEl, tip;

  const SVGNS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, ...kids) {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) e.setAttribute(k, v);
    for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  }
  function showTip(ev, lines) {
    if (!tip) { tip = h('div', { class: 'pl-tip' }); document.body.append(tip); }
    tip.replaceChildren(...lines.map((l, i) => h(i ? 'div' : 'b', {}, l)));
    tip.style.display = '';
    const w = tip.offsetWidth, x = Math.min(innerWidth - w - 10, ev.clientX + 14);
    tip.style.left = Math.max(6, x) + 'px'; tip.style.top = (ev.clientY + 16) + 'px';
  }
  const hideTip = () => { if (tip) tip.style.display = 'none'; };
  const hoverTip = (el, lines) => { el.addEventListener('mousemove', e => showTip(e, lines)); el.addEventListener('mouseleave', hideTip); el.addEventListener('click', e => showTip(e, lines)); return el; };

  // ---------- cores / frases ----------
  const pctColor = (p, hit) => p == null ? '#3a4470' : p >= hit ? '#2fd27a' : p >= 50 ? '#ffcf4d' : '#ff5d6c';
  const phrase = p => p == null ? 'Planeje seu dia: adicione afazeres e impressões.' : p >= 100 ? 'Meta do dia batida! 🎉 Orgulho de você.' : p >= 80 ? 'Quase lá! Falta pouco para fechar o dia.'
    : p >= 50 ? 'Mais da metade! A meta está perto.' : p >= 25 ? 'Você pegou ritmo — continue assim!' : 'Bora começar! Um passo de cada vez. 🚀';
  const ring = (pct, color) => {
    const r = 48, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, pct || 0));
    return h('div', { class: 'pl-ring' }, svg('svg', { viewBox: '0 0 112 112', width: 112, height: 112 },
      svg('circle', { cx: 56, cy: 56, r, fill: 'none', stroke: '#1a2347', 'stroke-width': 10 }),
      svg('circle', { cx: 56, cy: 56, r, fill: 'none', stroke: color, 'stroke-width': 10, 'stroke-linecap': 'round', 'stroke-dasharray': `${c * v / 100} ${c}`, transform: 'rotate(-90 56 56)' })),
      h('b', {}, pct == null ? '—' : Math.round(pct) + '%'));
  };
  const meter = (label, val, goal, fmt) => {
    const p = goal > 0 ? Math.min(100, val / goal * 100) : 0;
    return h('div', {}, h('small', {}, h('span', {}, label), h('span', {}, goal > 0 ? `${fmt(val)} / ${fmt(goal)}` : fmt(val) + ' (sem meta)')), h('div', { class: 'pl-bar' }, h('i', { style: { width: p + '%' } })));
  };

  // ---------- dados auxiliares (lazy) ----------
  async function loadProducts() { if (!S.products) { try { S.products = await api('products'); } catch (e) { S.products = []; } } return S.products; }
  async function loadModels() { if (!S.models) { try { S.models = (await api('mod_list')).models || []; } catch (e) { S.models = []; } } return S.models; }

  // ---------- modais ----------
  function taskModal(t, date) {
    t = t || {};
    const f = {
      title: h('input', { value: t.title || '', maxlength: 120, placeholder: 'Ex.: Embalar pedidos do dia' }), notes: h('textarea', { rows: 3 }, t.notes || ''),
      date: h('input', { type: 'date', value: t.base_date || t.date || date || S.date }),
      prio: h('select', { value: t.prio || 'media' }, ...Object.entries(PRIO).map(([k, v]) => h('option', { value: k }, v[0]))),
      cat: h('input', { value: t.cat || '', list: 'pl-cats', placeholder: 'Categoria' }), est: h('input', { type: 'number', min: 0, max: 1440, value: t.est_min || '', placeholder: 'min' }),
      rep: h('select', { value: t.repeat || '' }, h('option', { value: '' }, 'Não repete'), h('option', { value: 'diaria' }, 'Todos os dias'), h('option', { value: 'dias' }, 'Dias da semana…'), h('option', { value: 'semanal' }, 'Toda semana (mesmo dia)')),
    };
    const sel = new Set((t.repeat_days || '').split(',').filter(Boolean).map(Number));
    const wd = h('div', { class: 'pl-wd' }, ...[1, 2, 3, 4, 5, 6, 7].map(n => h('label', {}, h('input', { type: 'checkbox', checked: sel.has(n), onchange: e => { e.target.checked ? sel.add(n) : sel.delete(n); } }), WD[n % 7])));
    const wdBox = h('div', { style: { display: 'none' } }, field('Repetir em', wd));
    const upd = () => { wdBox.style.display = f.rep.value === 'dias' ? '' : 'none'; }; f.rep.addEventListener('change', upd); upd();
    const err = h('div', { class: 'err' });
    const m = modal(t.id ? 'Editar afazer' : 'Novo afazer', h('div', {}, h('datalist', { id: 'pl-cats' }, ...CATS.map(c => h('option', { value: c }))),
      field('Título', f.title), field('Notas', f.notes), h('div', { class: 'cols2', style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' } }, field(f.rep.value ? 'Começa em' : 'Data', f.date), field('Prioridade', f.prio)),
      h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' } }, field('Categoria', f.cat), field('Tempo estimado (min)', f.est)), field('Repetição', f.rep), wdBox, err),
      { buttons: [h('button', { class: 'btn sun', onclick: async () => {
        err.textContent = '';
        try { await api('plan_task_save', { id: t.id, title: f.title.value, notes: f.notes.value, date: f.date.value, prio: f.prio.value, cat: f.cat.value, est_min: f.est.value, repeat: f.rep.value, repeat_days: [...sel].join(',') }); m.close(); toast('Afazer salvo ✓'); load(); }
        catch (e) { err.textContent = e.message; } } }, 'Salvar')] });
    setTimeout(() => f.title.focus(), 40);
  }

  async function printModal(p, date, pre) {
    p = p || {}; pre = pre || {};
    const [prods, models] = await Promise.all([loadProducts(), loadModels()]);
    const f = {
      name: h('input', { value: p.name ?? pre.name ?? '', maxlength: 120, placeholder: 'Ex.: Vaso geométrico' }),
      model: h('select', { value: p.model_id || '' }, h('option', { value: '' }, '— sem vínculo —'), ...models.map(x => h('option', { value: x.id }, x.name))),
      prod: h('select', { value: p.product_id || '' }, h('option', { value: '' }, '— sem vínculo —'), ...prods.map(x => h('option', { value: x.id }, x.name))),
      order: h('input', { value: p.order_code ?? pre.order_code ?? '', placeholder: 'FL-XXXXX (opcional)' }), qty: h('input', { type: 'number', min: 1, max: 999, value: p.qty ?? pre.qty ?? 1 }),
      mat: h('select', { value: p.material || 'PLA' }, h('option', { value: 'PLA' }, 'PLA'), h('option', { value: 'PETG' }, 'PETG')), color: h('input', { value: p.color || '', placeholder: 'Cor' }),
      h: h('input', { type: 'number', min: 0, step: '0.1', value: p.est_h ?? '', placeholder: 'horas' }), g: h('input', { type: 'number', min: 0, step: '1', value: p.weight_g ?? '', placeholder: 'gramas' }),
      date: h('input', { type: 'date', value: p.date || date || S.date }), printer: h('input', { value: p.printer || 'A1 Mini' }),
      status: h('select', { value: p.status || 'fila' }, ...Object.entries(STATUS).map(([k, v]) => h('option', { value: k }, v))), note: h('textarea', { rows: 2, placeholder: 'Anotações (ex.: motivo da falha)' }, p.note || ''),
    };
    f.model.addEventListener('change', () => { const x = models.find(m => m.id == f.model.value); if (x && !f.name.value.trim()) f.name.value = x.name; if (x && x.material && /petg/i.test(x.material)) f.mat.value = 'PETG'; });
    const row = (...a) => h('div', { style: { display: 'grid', gridTemplateColumns: `repeat(${a.length},1fr)`, gap: '12px' } }, ...a);
    const err = h('div', { class: 'err' });
    const m = modal(p.id ? 'Editar impressão' : 'Nova impressão', h('div', {}, field('Peça', f.name), row(field('Modelo 3D (biblioteca)', f.model), field('Produto', f.prod)),
      row(field('Pedido', f.order), field('Quantidade de peças', f.qty)), row(field('Material', f.mat), field('Cor', f.color)),
      row(field('Tempo total (h)', f.h), field('Peso total (g)', f.g)), row(field('Data planejada', f.date), field('Impressora', f.printer)), field('Status', f.status), field('Anotações', f.note), err),
      { buttons: [h('button', { class: 'btn sun', onclick: async () => {
        err.textContent = '';
        try { await api('plan_print_save', { id: p.id, name: f.name.value, model_id: f.model.value, product_id: f.prod.value, order_code: f.order.value, qty: f.qty.value, material: f.mat.value, color: f.color.value,
          est_h: f.h.value, weight_g: f.g.value, date: f.date.value, printer: f.printer.value, status: f.status.value, note: f.note.value }); m.close(); toast('Impressão salva ✓'); load(); }
        catch (e) { err.textContent = e.message; } } }, 'Salvar')] });
    setTimeout(() => f.name.focus(), 40);
  }

  function dateModal(title, cur, onOk) {
    const inp = h('input', { type: 'date', value: cur });
    const m = modal(title, h('div', {}, field('Nova data', inp)), { buttons: [h('button', { class: 'btn sun', onclick: async () => { try { await onOk(inp.value); m.close(); load(); } catch (e) { toast(e.message, true); } } }, 'Mover')] });
  }
  function failModal(p) {
    const note = h('textarea', { rows: 3, placeholder: 'O que deu errado? (descolou da mesa, entupiu o bico...)' }, p.note || '');
    const m = modal('Registrar falha', h('div', {}, h('p', { class: 'mut' }, p.name), field('Anotação', note)),
      { buttons: [h('button', { class: 'btn red', onclick: async () => { try { await api('plan_print_status', { id: p.id, status: 'falhou', note: note.value }); m.close(); load(); } catch (e) { toast(e.message, true); } } }, 'Marcar como falhou')] });
  }

  // ---------- linhas ----------
  async function toggleTask(t, v) { try { await api('plan_task_toggle', { id: t.id, date: t.date, done: v }); load(); } catch (e) { toast(e.message, true); load(); } }
  function taskRow(t) {
    const pr = PRIO[t.prio] || PRIO.media;
    return h('div', { class: 'pl-row' + (t.done ? ' done' : '') + (t.overdue ? ' over' : '') },
      h('input', { type: 'checkbox', checked: t.done, onchange: e => toggleTask(t, e.target.checked) }),
      h('div', { class: 'main' }, h('div', { class: 't' }, t.title),
        h('div', { class: 'pl-meta' }, h('span', { class: 'pl-dot', style: { background: pr[1] }, title: 'Prioridade ' + pr[0] }), pr[0], t.cat && h('span', { class: 'tag' }, t.cat),
          t.est_min > 0 && h('span', {}, '⏱ ' + t.est_min + ' min'), t.repeat && h('span', { title: 'Repete' }, '↻ ' + (t.repeat === 'diaria' ? 'diário' : t.repeat === 'semanal' ? 'semanal' : 'dias fixos')),
          t.overdue && h('span', { class: 'tag', style: { color: 'var(--bad)', borderColor: 'var(--bad)' } }, 'atrasado desde ' + dmy(t.date))),
        t.notes && h('div', { class: 'pl-meta' }, t.notes)),
      h('div', { class: 'pl-act' },
        !t.repeat && h('button', { title: t.overdue ? 'Mover para hoje' : 'Mover para outro dia', onclick: () => t.overdue ? api('plan_task_move', { id: t.id, date: S.today }).then(load).catch(e => toast(e.message, true)) : dateModal('Mover afazer', t.date, d => api('plan_task_move', { id: t.id, date: d })) }, t.overdue ? '→ hoje' : '📅'),
        h('button', { title: 'Editar', onclick: () => taskModal(t) }, '✎'),
        h('button', { title: 'Excluir', onclick: async () => { if (await A.confirm('Excluir este afazer' + (t.repeat ? ' (todas as repetições)' : '') + '?')) { await api('plan_task_delete', { id: t.id }); load(); } } }, '🗑')));
  }
  const setStatus = async (p, s) => { try { await api('plan_print_status', { id: p.id, status: s }); load(); } catch (e) { toast(e.message, true); } };
  function printRow(p) {
    const st = { fila: 'novo', imprimindo: 'producao', concluida: 'ok', falhou: 'aguardando' }[p.status];
    return h('div', { class: 'pl-row' + (p.status === 'concluida' ? ' done' : '') },
      h('div', { class: 'main' }, h('div', { class: 't' }, (p.qty > 1 ? p.qty + '× ' : '') + p.name),
        h('div', { class: 'pl-meta' }, h('span', { class: 'tag ' + st }, STATUS[p.status]), h('span', {}, p.material + (p.color ? ' · ' + p.color : '')), p.est_h > 0 && h('span', {}, '⏱ ' + fh(p.est_h)),
          p.weight_g > 0 && h('span', {}, p.weight_g + ' g'), h('span', {}, '🖨 ' + p.printer), p.order_code && h('span', { class: 'tag' }, p.order_code)),
        p.note && h('div', { class: 'pl-meta' }, '📝 ' + p.note)),
      h('div', { class: 'pl-act' },
        p.status === 'fila' && h('button', { onclick: () => setStatus(p, 'imprimindo') }, '▶ Iniciar'),
        p.status === 'imprimindo' && h('button', { onclick: () => setStatus(p, 'concluida') }, '✔ Concluir'),
        (p.status === 'fila' || p.status === 'imprimindo') && h('button', { onclick: () => failModal(p) }, '✖ Falhou'),
        (p.status === 'concluida' || p.status === 'falhou') && h('button', { onclick: () => setStatus(p, 'fila') }, '↩ Refazer'),
        h('button', { title: 'Mover para outro dia', onclick: () => dateModal('Mover impressão', p.date, d => api('plan_print_move', { id: p.id, date: d })) }, '📅'),
        h('button', { title: 'Editar', onclick: () => printModal(p) }, '✎'),
        h('button', { title: 'Excluir', onclick: async () => { if (await A.confirm('Excluir esta impressão?')) { await api('plan_print_delete', { id: p.id }); load(); } } }, '🗑')));
  }

  // ---------- aba HOJE ----------
  function viewDay(d) {
    const sm = d.summary, g = d.goals;
    const hit = sm.pct != null && sm.pct >= g.hit_pct;
    const cap = h('div', {}, h('small', { style: { color: 'var(--mut)', display: 'flex', justifyContent: 'space-between' } }, h('span', {}, 'Máquina (planejado)'), h('span', {}, `${fh(sm.hours_planned)} de ${fh(g.capacity_h)} disponíveis`)),
      h('div', { class: 'pl-bar' + (sm.overload ? ' warn' : '') }, h('i', { style: { width: Math.min(100, g.capacity_h > 0 ? sm.hours_planned / g.capacity_h * 100 : 0) + '%' } })),
      sm.overload && h('div', { class: 'err', style: { marginTop: '4px' } }, `⚠️ Você planejou ${fh(sm.hours_planned - g.capacity_h)} a mais do que a máquina comporta. Mova algo para outro dia.`));
    const hero = h('div', { class: 'card pl-hero' }, ring(sm.pct, pctColor(sm.pct, g.hit_pct)),
      h('div', {}, h('p', { class: 'pl-phrase' }, phrase(sm.pct)),
        h('div', { class: 'mut small' }, sm.pct == null ? 'O % do dia aparece quando houver afazeres ou impressões.' : (hit ? '✅ Dia dentro da meta' : `Meta batida a partir de ${Math.round(g.hit_pct)}%`)),
        h('div', { class: 'pl-meters' }, meter('Afazeres feitos', sm.tasks_done, g.tasks_day, v => String(v)), meter('Impressões concluídas', sm.prints_done, g.prints_day, v => String(v)), meter('Horas impressas', sm.hours_done, g.hours_day, fh)),
        h('div', { style: { marginTop: '10px' } }, cap)));
    const tasks = d.tasks.length || d.overdue.length ? [...d.overdue.map(taskRow), ...d.tasks.map(taskRow)] : [h('div', { class: 'pl-empty' }, 'Nenhum afazer para este dia.')];
    const left = h('div', { class: 'card pl-card' }, h('h3', {}, '✅ Afazeres', h('span', { class: 'mut small' }, `${sm.tasks_planned_done}/${sm.tasks_planned}`), h('span', { class: 'sp' }), h('button', { class: 'btn sm sun', onclick: () => taskModal(null, d.date) }, '+ Tarefa')), ...tasks);
    const prints = d.prints.length ? d.prints.map(printRow) : [h('div', { class: 'pl-empty' }, 'Nenhuma impressão planejada para este dia.')];
    const sug = d.suggestions.length ? h('div', { class: 'pl-sug' }, h('b', {}, '💡 Pedidos pagos sem impressão planejada'),
      ...d.suggestions.map(s => h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '6px', flexWrap: 'wrap' } }, h('span', { style: { flex: 1 } }, `${s.code} · ${s.name}${s.qty > 1 ? ' (' + s.qty + ' un.)' : ''}`),
        h('button', { class: 'btn sm moon', onclick: () => printModal(null, d.date, { name: s.name, order_code: s.code, qty: s.qty }) }, 'Planejar impressão')))) : null;
    const right = h('div', { class: 'card pl-card' }, h('h3', {}, '🖨️ Fila de impressões', h('span', { class: 'mut small' }, `${sm.prints_done}/${sm.prints_planned}`), h('span', { class: 'sp' }), h('button', { class: 'btn sm sun', onclick: () => printModal(null, d.date) }, '+ Impressão')), ...prints, sug);
    return [hero, h('div', { class: 'pl-grid' }, left, right)];
  }

  // ---------- aba SEMANA ----------
  function viewWeek(w) {
    return [h('div', { class: 'pl-week' }, ...w.days.map(day => {
      const sm = day.summary;
      return h('div', { class: 'pl-day' + (day.date === w.today ? ' today' : '') },
        h('h4', { title: 'Abrir o dia', onclick: () => { S.date = day.date; S.tab = 'hoje'; draw(); } }, `${cap(WDL[parse(day.date).getDay()])} ${dmy(day.date)}`),
        h('div', { class: 'cnt' }, `Afazeres ${sm.tasks_planned_done}/${sm.tasks_planned} · Impressões ${sm.prints_done}/${sm.prints_planned}` + (sm.pct != null ? ` · ${Math.round(sm.pct)}%` : '')),
        ...day.tasks.map(t => h('label', { class: 'pl-mini' + (t.done ? ' done' : '') }, h('input', { type: 'checkbox', checked: t.done, onchange: e => toggleTask(t, e.target.checked) }), h('span', {}, t.title))),
        ...day.prints.map(p => h('div', { class: 'pl-mini' + (p.status === 'concluida' ? ' done' : '') }, h('span', {}, { fila: '⏳', imprimindo: '🖨️', concluida: '✔', falhou: '✖' }[p.status]), h('span', {}, (p.qty > 1 ? p.qty + '× ' : '') + p.name))),
        h('div', { class: 'pl-act', style: { justifyContent: 'flex-start', marginTop: '6px' } }, h('button', { onclick: () => taskModal(null, day.date) }, '+ tarefa'), h('button', { onclick: () => printModal(null, day.date) }, '+ impressão')));
    }))];
  }

  // ---------- aba METAS & PROGRESSO ----------
  function barsChart(P) {
    const g = P.goals, n = S.range, ser = P.series.slice(-n), ma = P.stats.ma7.slice(-n), W = 900, H = 260, L = 34, R = 8, T = 12, B = 30, iw = W - L - R, ih = H - T - B, bw = iw / n;
    const y = p => T + ih - ih * Math.min(100, p) / 100;
    const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'pl-chart', role: 'img', 'aria-label': 'Progresso diário em % da meta' });
    [0, 25, 50, 75, 100].forEach(v => s.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: '#23305a', 'stroke-width': 1 }), svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, v + '%')));
    s.append(svg('line', { x1: L, x2: W - R, y1: y(g.hit_pct), y2: y(g.hit_pct), stroke: '#2fd27a', 'stroke-dasharray': '5 4', 'stroke-width': 1.4 }), svg('text', { x: W - R, y: y(g.hit_pct) - 4, 'text-anchor': 'end', style: 'fill:#2fd27a' }, `meta ${Math.round(g.hit_pct)}%`));
    ser.forEach((d, i) => {
      const x = L + i * bw + bw * .15, w = bw * .7, p = d.pct;
      if (!d.future) {
        const hgt = p == null ? 3 : Math.max(2, ih * p / 100);
        s.append(svg('rect', { x, y: T + ih - hgt, width: w, height: hgt, rx: 3, fill: pctColor(p, g.hit_pct), opacity: p == null ? .5 : 1, stroke: d.date === P.today ? '#fff' : null, 'stroke-width': 1.2 }));
      }
      if (n <= 31 || i % Math.ceil(n / 15) === 0) s.append(svg('text', { x: x + w / 2, y: H - 10, 'text-anchor': 'middle' }, dmy(d.date)));
      const tl = p == null ? [`${dmy(d.date)} — ${d.future ? 'dia futuro' : 'sem planejamento'}`] : [`${longDate(d.date)} — ${Math.round(p)}% da meta`, `Afazeres: ${d.tasks_done} feitos (${d.tasks_planned_done}/${d.tasks_planned} planejados)`, `Impressões: ${d.prints_done}/${d.prints_planned}`, `Horas impressas: ${fh(d.hours_done)}`];
      s.append(hoverTip(svg('rect', { x: L + i * bw, y: T, width: bw, height: ih + B, fill: 'transparent' }), tl));
    });
    const pts = ser.map((d, i) => ma[i] == null || d.future ? null : [L + i * bw + bw / 2, y(ma[i])]).filter(Boolean);
    if (pts.length > 1) s.append(svg('polyline', { points: pts.map(q => q.join(',')).join(' '), fill: 'none', stroke: '#3da5ff', 'stroke-width': 2.4, 'stroke-linejoin': 'round', 'pointer-events': 'none' }));
    return s;
  }
  function tasksChart(P) {
    const n = Math.min(S.range, 30), ser = P.series.slice(-n), W = 900, H = 170, L = 34, R = 8, T = 10, B = 26, iw = W - L - R, ih = H - T - B, bw = iw / n;
    const mx = Math.max(3, ...ser.map(d => Math.max(d.tasks_planned, d.tasks_done))), y = v => T + ih - ih * v / mx;
    const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'pl-chart', role: 'img', 'aria-label': 'Afazeres planejados e concluídos por dia' });
    [0, Math.round(mx / 2), mx].forEach(v => s.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: '#23305a' }), svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, v)));
    ser.forEach((d, i) => {
      if (d.future) return; const x = L + i * bw + bw * .1, w = bw * .38;
      if (d.tasks_planned) s.append(svg('rect', { x, y: y(d.tasks_planned), width: w, height: ih - (y(d.tasks_planned) - T), fill: 'none', stroke: '#3da5ff', 'stroke-width': 1.5, rx: 2 }));
      if (d.tasks_done) s.append(svg('rect', { x: x + w + 2, y: y(d.tasks_done), width: w, height: ih - (y(d.tasks_done) - T), fill: '#ff9d1c', rx: 2 }));
      if (n <= 16 || i % Math.ceil(n / 10) === 0) s.append(svg('text', { x: x + w, y: H - 8, 'text-anchor': 'middle' }, dmy(d.date)));
      s.append(hoverTip(svg('rect', { x: L + i * bw, y: T, width: bw, height: ih + B, fill: 'transparent' }), [dmy(d.date), `Planejados: ${d.tasks_planned}`, `Concluídos no dia: ${d.tasks_done}`]));
    });
    return s;
  }
  function heatmap(P) {
    const g = P.goals, ser = P.series, last = ser[ser.length - 1].date, start = mondayOf(addDays(last, -90));
    const map = new Map(ser.map(d => [d.date, d])), cells = [];
    for (let d = start; d <= addDays(mondayOf(last), 6); d = addDays(d, 1)) {
      const x = map.get(d); let bg = 'transparent', bd = 'transparent', tl = [dmy(d)];
      if (x && !x.future) {
        bd = '';
        if (x.pct == null) { bg = ''; tl = [`${dmy(d)} — sem planejamento`]; }
        else { const a = Math.max(.18, x.pct / 100); bg = `rgba(${x.pct >= g.hit_pct ? '47,210,122' : x.pct >= 50 ? '255,207,77' : '255,93,108'},${a})`; tl = [`${longDate(d)} — ${Math.round(x.pct)}%`, `Afazeres ${x.tasks_done} · Impressões ${x.prints_done} · ${fh(x.hours_done)}`]; }
      }
      const c = h('i', { style: { background: bg || '', borderColor: bd || '' } }); if (x && !x.future) hoverTip(c, tl); cells.push(c);
    }
    return h('div', { class: 'pl-heat' }, ...cells);
  }
  const arrow = t => t === 'up' ? ['↑ progredindo', 'up'] : t === 'down' ? ['↓ caindo', 'down'] : t === 'flat' ? ['→ estável', 'flat'] : ['sem dados', 'flat'];
  function viewProgress(P) {
    const st = P.stats, g = P.goals, [tt, tc] = arrow(st.trend);
    const delta = st.week_avg != null && st.prev_week_avg != null ? Math.round(st.week_avg - st.prev_week_avg) : null;
    const kpi = (l, v, sub, cls) => h('div', { class: 'pl-kpi' }, h('span', {}, l), h('b', {}, v), h('em', { class: cls || 'mut' }, sub || ''));
    const cards = h('div', { class: 'pl-cards' },
      kpi('🔥 Sequência atual', st.streak + (st.streak === 1 ? ' dia' : ' dias'), 'dias seguidos batendo a meta'), kpi('🏆 Melhor sequência', st.best_streak + (st.best_streak === 1 ? ' dia' : ' dias'), 'no último ano'),
      kpi('📈 Média da semana', st.week_avg == null ? '—' : Math.round(st.week_avg) + '%', delta == null ? 'semana passada sem dados' : `${delta >= 0 ? '+' : ''}${delta} pts vs. semana passada`, delta == null ? 'mut' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'),
      kpi('Tendência (7 dias)', tt, st.avg7 == null ? '' : `média ${Math.round(st.avg7)}%` + (st.prev_avg7 != null ? ` (antes ${Math.round(st.prev_avg7)}%)` : ''), tc),
      kpi('🖨️ Impressões no mês', st.month_prints, `${st.month_pieces} peças · ${fh(st.month_hours)} impressas` + (st.month_failed ? ` · ${st.month_failed} falha(s)` : '')),
      kpi('✅ Conclusão de afazeres', st.task_rate == null ? '—' : st.task_rate + '%', 'dos planejados nos últimos 30 dias'),
      kpi('🎯 Impressões na semana', `${st.week_prints}${st.week_prints_goal ? ' / ' + st.week_prints_goal : ''}`, st.week_prints_goal ? (st.week_prints >= st.week_prints_goal ? 'meta semanal batida!' : `faltam ${st.week_prints_goal - st.week_prints}`) : 'sem meta semanal', st.week_prints_goal && st.week_prints >= st.week_prints_goal ? 'up' : 'mut'));
    const range = h('div', { class: 'chips' }, ...[14, 30, 90].map(n => h('button', { class: 'chip' + (S.range === n ? ' on' : ''), onclick: () => { S.range = n; draw(); } }, `${n} dias`)));
    const legend = h('div', { class: 'pl-legend' }, ...[['#2fd27a', 'dentro da meta'], ['#ffcf4d', '50% ou mais'], ['#ff5d6c', 'abaixo de 50%'], ['#3a4470', 'sem planejamento (não conta como falha)']].map(([c, t]) => h('span', {}, h('i', { style: { background: c } }), t)),
      h('span', {}, h('i', { style: { background: '#3da5ff' } }), 'média móvel de 7 dias'));
    const gf = { tasks_day: nz(g.tasks_day), prints_day: nz(g.prints_day), hours_day: nz(g.hours_day), capacity_h: nz(g.capacity_h), hit_pct: nz(g.hit_pct), prints_week: nz(g.prints_week) };
    const inp = (k, step) => h('input', { type: 'number', min: 0, step: step || 1, value: gf[k], oninput: e => { gf[k] = e.target.value; } });
    const err = h('div', { class: 'err' });
    const goals = h('div', { class: 'card', style: { marginBottom: '16px' } }, h('h3', { style: { marginTop: 0 } }, '🎯 Minhas metas'),
      h('div', { class: 'pl-goals' }, field('Afazeres por dia', inp('tasks_day')), field('Impressões por dia', inp('prints_day')), field('Horas impressas por dia', inp('hours_day', 0.5)),
        field('Horas de máquina disponíveis/dia', inp('capacity_h', 0.5), 'Aviso se planejar mais que isso'), field('Dia “batido” a partir de (%)', inp('hit_pct', 5)), field('Impressões por semana', inp('prints_week'))),
      h('p', { class: 'mut small' }, 'Cálculo do % do dia: média de min(feito ÷ meta, 100%) das metas maiores que zero (afazeres, impressões e horas). Use 0 para desligar uma meta.'), err,
      h('button', { class: 'btn sun', onclick: async () => { err.textContent = ''; try { await api('plan_goals_save', gf); toast('Metas salvas ✓'); load(); } catch (e) { err.textContent = e.message; } } }, 'Salvar metas'));
    return [goals, cards,
      h('div', { class: 'card', style: { marginBottom: '16px' } }, h('h3', { style: { marginTop: 0 } }, '📊 Progresso diário (% da meta)'), range, barsChart(P), legend),
      h('div', { class: 'card', style: { marginBottom: '16px' } }, h('h3', { style: { marginTop: 0 } }, 'Afazeres: planejados × concluídos'), tasksChart(P),
        h('div', { class: 'pl-legend' }, h('span', {}, h('i', { style: { background: 'transparent', border: '2px solid #3da5ff' } }), 'planejados'), h('span', {}, h('i', { style: { background: '#ff9d1c' } }), 'concluídos no dia'))),
      h('div', { class: 'card' }, h('h3', { style: { marginTop: 0 } }, '🗓️ Mapa dos últimos 90 dias'), heatmap(P), h('div', { class: 'pl-legend' }, h('span', {}, 'Quanto mais forte a cor, mais perto de 100% da meta'), h('span', {}, 'Células apagadas = dia sem planejamento')))];
  }

  // ---------- controle ----------
  // aba "Feed" (fotos dos projetos, estilo Instagram): codigo em feed.js, carregado so quando a aba e aberta
  let feedLoad = null;
  const ensureFeed = () => feedLoad || (feedLoad = new Promise((ok, no) => {
    if (window.PlannerFeed) return ok();
    const s = document.createElement('script'); s.src = 'feed.js?v=20261206b'; s.onload = ok; s.onerror = () => { feedLoad = null; no(new Error('Não foi possível carregar o feed')); }; document.head.append(s);
  }));

  let seq = 0;
  async function load() {
    const my = ++seq; if (!body) return;
    if (S.tab !== 'feed' && window.PlannerFeed) window.PlannerFeed.unmount();
    try {
      let nodes;
      if (S.tab === 'feed') { await ensureFeed(); if (my === seq && body) window.PlannerFeed.mount(body); return; }
      if (S.tab === 'hoje') { const d = await api('plan_day', null, '&date=' + S.date); S.today = d.today; nodes = viewDay(d); titleEl.textContent = longDate(d.date) + (d.date === d.today ? ' (hoje)' : ''); }
      else if (S.tab === 'semana') { const w = await api('plan_week', null, '&start=' + mondayOf(S.date)); S.today = w.today; nodes = viewWeek(w); titleEl.textContent = `Semana de ${dmy(w.start)} a ${dmy(addDays(w.start, 6))}`; }
      else { const P = await api('plan_progress'); S.today = P.today; nodes = viewProgress(P); titleEl.textContent = 'Metas & progresso'; }
      if (my === seq) body.replaceChildren(...nodes);
    } catch (e) { if (my === seq) body.replaceChildren(h('div', { class: 'empty' }, 'Erro ao carregar o planner: ' + e.message)); }
  }
  function draw() { tabs.forEach(([id, b]) => b.classList.toggle('on', S.tab === id)); nav.style.display = (S.tab === 'metas' || S.tab === 'feed') ? 'none' : ''; load(); }
  const step = n => { S.date = addDays(S.date, S.tab === 'semana' ? n * 7 : n); load(); };
  let nav, tabs = [];

  A.registerPage({ id: 'planner', label: 'Planner', icon: '🗓️', order: 12, async render(c) {
    S.date = S.today = todayStr();
    titleEl = h('div', { class: 'dt' }, '');
    nav = h('div', { class: 'pl-nav' }, h('button', { class: 'btn sm', onclick: () => step(-1) }, '←'), titleEl, h('button', { class: 'btn sm', onclick: () => step(1) }, '→'),
      h('button', { class: 'btn sm moon', onclick: () => { S.date = todayStr(); load(); } }, 'Hoje'));
    tabs = [['hoje', 'Hoje'], ['semana', 'Semana'], ['metas', 'Metas & Progresso'], ['feed', '📸 Feed']].map(([id, t]) => [id, h('button', { class: 'chip', onclick: () => { S.tab = id; draw(); } }, t)]);
    body = h('div', {}, h('div', { class: 'loading' }, 'Carregando…'));
    c.append(A.pageHead('Planner', h('button', { class: 'btn sm sun', onclick: () => taskModal(null, S.date) }, '+ Afazer'), h('button', { class: 'btn sm sun', onclick: () => printModal(null, S.date) }, '+ Impressão')),
      h('div', { class: 'chips pl-tabs' }, ...tabs.map(t => t[1])), nav, body);
    draw();
    return () => { body = null; if (window.PlannerFeed) { window.PlannerFeed.unmount(); window.PlannerFeed.purge(); } hideTip(); if (tip) { tip.remove(); tip = null; } };
  } });

  // utilitarios expostos para teste em node (sem DOM)
  window.__plannerLib = { addDays, mondayOf };
})();
