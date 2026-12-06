'use strict';
// Modulos ERP do painel For Luna 3D Lab: CRM, financeiro, relatorios, estoque, fornecedores, custos, expedicao, canais, dados.
// Carregado depois de admin.js; registra paginas via Admin.registerPage.
(() => {
  const A = window.Admin;
  if (!A || !A.registerPage) { console.warn('erp.js: Admin indisponivel'); return; }
  const { h, toast, money, fmtDate, fmtDateTime, modal, field } = A;
  const ST = { novo: 'Novo', aguardando: 'Aguardando pagamento', pago: 'Pago', producao: 'Em produção', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado' };
  const CH = { site: 'Site', mercadolivre: 'Mercado Livre', amazon: 'Amazon', shopee: 'Shopee', manual: 'Manual' };

  // ---------- estilo proprio (so o que o admin.css nao cobre) ----------
  const css = document.createElement('style');
  css.textContent = `
  .e-bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:14px}.e-bar .sp{flex:1}
  .e-bar input,.e-bar select{width:auto;min-width:130px}
  .e-kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px;margin-bottom:16px}
  .e-kpi{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px}.e-kpi span{display:block;font-size:.76rem;color:var(--mut);font-weight:700;text-transform:uppercase;letter-spacing:.05em}
  .e-kpi b{display:block;font-size:1.4rem;margin-top:4px}.e-kpi.ok b{color:var(--ok)}.e-kpi.bad b{color:var(--bad)}.e-kpi.sun b{color:var(--sun2)}
  .e-chart{width:100%;height:220px;display:block}
  .e-lines{display:grid;gap:8px;margin-bottom:10px}.e-line{display:grid;grid-template-columns:1fr 110px 36px;gap:8px;align-items:center}
  .e-prog{height:8px;border-radius:99px;background:var(--bg2);overflow:hidden;min-width:90px}.e-prog i{display:block;height:100%;background:linear-gradient(90deg,var(--sun),var(--moon))}.e-prog.low i{background:var(--bad)}
  .e-note{background:rgba(255,207,77,.1);border:1px solid var(--warn);border-radius:12px;padding:10px 14px;margin-bottom:14px;font-size:.9rem}
  .e-note.bad{background:rgba(255,93,108,.1);border-color:var(--bad)}.e-note.ok{background:rgba(47,210,122,.1);border-color:var(--ok)}
  .e-ch{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px;margin-bottom:16px}.e-ch .card h3{display:flex;justify-content:space-between;gap:8px}
  .e-bars{display:grid;gap:8px}.e-bars div{display:grid;grid-template-columns:120px 1fr 110px;gap:10px;align-items:center;font-size:.88rem}
  .e-sec{margin:22px 0 10px;font-size:1.05rem;font-weight:800}
  .e-r{text-align:right}.e-w{white-space:nowrap}
  .e-map{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px 14px}
  .e-hr{border:0;border-top:1px solid var(--line);margin:14px 0}
  .e-note ol{margin:6px 0 0 18px;padding:0}
  `;
  document.head.append(css);

  // ---------- utilitarios ----------
  const qs = o => '&' + new URLSearchParams(o).toString();
  const get = (a, p) => A.api(a, null, p ? qs(p) : '');
  const post = (a, b) => A.api(a, b || {});
  const loading = () => h('div', { class: 'loading' }, 'Carregando…');
  const fail = e => toast(e.message || 'Erro', true);
  const btn = (label, cls, fn) => h('button', { class: 'btn ' + (cls || ''), onclick: async ev => { const b = ev.currentTarget; b.disabled = true; try { await fn(ev); } catch (e) { fail(e); } b.disabled = false; } }, label);
  const tag = (s, cls) => h('span', { class: 'tag ' + (cls || s) }, ST[s] || s);
  const dmy = s => s ? s.split('-').reverse().join('/') : '';
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayStr = () => ymd(new Date());
  const monthEnd = m => { const [y, mo] = m.split('-').map(Number); return ymd(new Date(y, mo, 0)); };
  const tbl = (head, rows, empty) => rows.length ? h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, ...head.map(x => typeof x === 'string' ? h('th', { class: x.startsWith('>') ? 'e-r' : '' }, x.replace(/^>/, '')) : h('th', {}, x)))), h('tbody', {}, ...rows))) : h('div', { class: 'empty' }, empty || 'Nada por aqui ainda.');
  const kpi = (label, val, cls) => h('div', { class: 'e-kpi ' + (cls || '') }, h('span', {}, label), h('b', {}, val));
  const sel = (opts, value, attrs) => h('select', { ...attrs, value }, ...opts.map(o => Array.isArray(o) ? h('option', { value: o[0] }, o[1]) : h('option', { value: o }, o)));
  const inp = (value, attrs) => h('input', { value: value ?? '', ...attrs });
  const num = v => parseFloat(String(v ?? '').replace(',', '.')) || 0;
  const digits = s => String(s || '').replace(/\D/g, '');
  const head = (title, ...acts) => A.pageHead ? A.pageHead(title, ...acts) : h('div', { class: 'ph' }, h('h1', {}, title), h('span', { class: 'sp' }), ...acts);
  const confirmDo = async (msg, fn) => { if (await A.confirm(msg)) await fn(); };

  async function download(action, params, fname) {
    const r = await fetch(`api.php?a=${action}${params ? qs(params) : ''}`, { credentials: 'same-origin', headers: { 'X-CSRF': A.csrf || '' } });
    if (!r.ok) { let m = 'Erro no download'; try { m = (await r.json()).error || m; } catch (e) {} throw new Error(m); }
    const u = URL.createObjectURL(await r.blob()); const a = h('a', { href: u, download: fname }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 3000);
  }

  // graficos simples em canvas
  function chart(cv, labels, series, { stacked = false, line = false } = {}) {
    const d = devicePixelRatio || 1, W = cv.clientWidth || 600, H = cv.clientHeight || 220; cv.width = W * d; cv.height = H * d;
    const g = cv.getContext('2d'); g.scale(d, d); g.clearRect(0, 0, W, H);
    const mx = Math.max(1, ...series.flatMap(s => s.data)) * 1.1, L = 52, B = 24, T = 10, pw = W - L - 8, ph = H - B - T;
    g.font = '11px system-ui'; g.fillStyle = '#9aa6d1'; g.strokeStyle = 'rgba(154,166,209,.18)'; g.textAlign = 'right';
    for (let i = 0; i <= 4; i++) { const y = T + ph - ph * i / 4; g.beginPath(); g.moveTo(L, y); g.lineTo(W - 8, y); g.stroke(); g.fillText(Math.round(mx * i / 4).toLocaleString('pt-BR'), L - 6, y + 4); }
    const n = labels.length, step = pw / Math.max(1, n); g.textAlign = 'center';
    labels.forEach((l, i) => { if (n <= 14 || i % Math.ceil(n / 12) === 0) g.fillText(l, L + step * i + step / 2, H - 8); });
    if (line) {
      series.forEach(s => { g.strokeStyle = s.color; g.lineWidth = 2; g.beginPath(); s.data.forEach((v, i) => { const x = L + step * i + step / 2, y = T + ph - ph * v / mx; i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
        g.lineTo(L + step * (n - 1) + step / 2, T + ph); g.lineTo(L + step / 2, T + ph); g.fillStyle = s.color + '22'; g.fill(); });
    } else {
      const bw = Math.min(26, step / (series.length + 0.6));
      series.forEach((s, k) => { g.fillStyle = s.color; s.data.forEach((v, i) => { const x = L + step * i + step / 2 - bw * series.length / 2 + k * bw, hh = ph * v / mx; g.fillRect(x, T + ph - hh, bw - 2, hh); }); });
    }
  }
  const legend = items => h('div', { class: 'mut small', style: { display: 'flex', gap: '14px', margin: '6px 0' } }, ...items.map(([c, t]) => h('span', {}, h('b', { style: { color: c } }, '■ '), t)));

  // =====================================================================
  // CRM
  // =====================================================================
  A.registerPage({ id: 'crm', label: 'Clientes (CRM)', icon: '👥', order: 60, async render(c) {
    c.append(loading());
    const list = await get('crm_list'); let q = '';
    const body = h('div');
    const draw = () => {
      const rows = list.filter(x => !q || (x.name + ' ' + x.phone + ' ' + x.email + ' ' + x.tags).toLowerCase().includes(q));
      body.replaceChildren(tbl(['Cliente', 'Contato', '>Pedidos', '>Total gasto', 'Último contato', 'Tags'], rows.map(x => h('tr', { class: 'click', onclick: () => openCustomer(x.key, draw) },
        h('td', {}, h('b', {}, x.name || '—'), x.chats ? h('div', { class: 'mut small' }, `${x.chats} conversa(s)`) : null), h('td', {}, x.phone || '—', x.email ? h('div', { class: 'mut small' }, x.email) : null),
        h('td', { class: 'e-r' }, x.orders), h('td', { class: 'e-r e-w' }, money(x.spent)), h('td', {}, fmtDate(x.last)), h('td', {}, ...x.tags.split(',').filter(Boolean).map(t => h('span', { class: 'tag', style: { marginRight: '4px' } }, t)))))
        , 'Nenhum cliente ainda. Eles aparecem automaticamente a partir dos chats e pedidos.'));
    };
    c.replaceChildren(head(`Clientes (${list.length})`, btn('⬇ CSV', '', () => download('rep_export', { kind: 'customers' }, 'clientes.csv'))),
      h('div', { class: 'e-bar' }, h('input', { class: 'search', placeholder: 'Buscar nome, telefone, tag…', oninput: e => { q = e.target.value.toLowerCase(); draw(); } })), body);
    draw();
  } });

  async function openCustomer(key, onchange) {
    const d = await get('crm_get', { key }); const cu = d.customer;
    const tags = inp(cu.tags, { placeholder: 'vip, revendedor, …' }), email = inp(cu.email, { type: 'email' }), note = h('textarea', { rows: 2, placeholder: 'Anotação interna (visível só para a equipe)' });
    const notes = h('div');
    const drawNotes = (arr) => notes.replaceChildren(...(arr.length ? arr.map(n => h('div', { class: 'card', style: { marginBottom: '8px', padding: '10px 12px' } }, h('div', { class: 'mut small' }, fmtDateTime(n.created_at), ' · ',
      h('a', { href: '#', onclick: async e => { e.preventDefault(); await post('crm_note_delete', { id: n.id }); const r = await get('crm_get', { key }); drawNotes(r.notes); } }, 'apagar')), h('div', { style: { whiteSpace: 'pre-line' } }, n.note))) : [h('div', { class: 'mut small' }, 'Sem anotações.')]));
    drawNotes(d.notes);
    const wa = digits(cu.phone);
    const m = modal(cu.name || 'Cliente', h('div', {},
      h('dl', { class: 'kv' }, h('dt', {}, 'Telefone'), h('dd', {}, cu.phone || '—', wa.length >= 10 ? [' · ', h('a', { href: 'https://wa.me/' + (wa.length <= 11 ? '55' + wa : wa), target: '_blank', rel: 'noopener' }, 'WhatsApp')] : ''),
        h('dt', {}, 'Pedidos'), h('dd', {}, `${cu.orders} (total pago ${money(cu.spent)})`), h('dt', {}, 'Conversas'), h('dd', {}, cu.chats), h('dt', {}, 'Último contato'), h('dd', {}, fmtDateTime(cu.last))),
      h('div', { class: 'row2' }, field('Tags (separadas por vírgula)', tags), field('E-mail', email)),
      btn('Salvar cliente', 'sun sm', async () => { await post('crm_save', { key, tags: tags.value, email: email.value }); toast('Cliente salvo'); onchange && get('crm_list').then(() => 0); }),
      h('div', { class: 'e-sec' }, 'Histórico de pedidos'),
      tbl(['Pedido', 'Data', 'Canal', '>Total', 'Status'], d.orders.map(o => h('tr', {}, h('td', {}, h('b', {}, o.code)), h('td', {}, fmtDateTime(o.created_at)), h('td', {}, CH[o.channel] || o.channel), h('td', { class: 'e-r' }, money(o.total + o.shipping)), h('td', {}, tag(o.status)))), 'Sem pedidos.'),
      h('div', { class: 'e-sec' }, 'Anotações'), note, btn('Adicionar nota', 'sm', async () => { if (!note.value.trim()) return; await post('crm_note_add', { key, note: note.value }); note.value = ''; const r = await get('crm_get', { key }); drawNotes(r.notes); }), h('div', { style: { marginTop: '10px' } }, notes)), { wide: true });
  }

  // =====================================================================
  // FINANCEIRO
  // =====================================================================
  A.registerPage({ id: 'financeiro', label: 'Financeiro', icon: '💰', order: 70, async render(c) {
    const st = { month: new Date().toISOString().slice(0, 7), type: '', status: '' };
    const top = h('div'), table = h('div');
    try { const r = await post('fin_sync'); if (r.created) toast(`${r.created} receita(s) de pedidos pagos lançada(s)`); } catch (e) {}
    const cv = h('canvas', { class: 'e-chart' });
    async function load() {
      table.replaceChildren(loading());
      const [sum, rows] = await Promise.all([get('fin_summary', { month: st.month }), get('fin_list', { from: st.month + '-01', to: monthEnd(st.month), type: st.type, status: st.status })]);
      top.replaceChildren(h('div', { class: 'e-kpis' }, kpi('Receitas (pagas)', money(sum.receita), 'ok'), kpi('Despesas (pagas)', money(sum.despesa), 'bad'), kpi('Saldo do mês', money(sum.saldo), sum.saldo >= 0 ? 'ok' : 'bad'),
        kpi('A receber', money(sum.a_receber), 'sun'), kpi('A pagar', money(sum.a_pagar), 'sun'), kpi('Vencidos', sum.vencidos, sum.vencidos ? 'bad' : '')));
      table.replaceChildren(tbl(['Data', 'Descrição', 'Categoria', '>Valor', 'Situação', ''], rows.map(e => h('tr', {},
        h('td', { class: 'e-w' }, dmy(e.date), e.due_date && !+e.paid ? h('div', { class: 'mut small' }, 'vence ' + dmy(e.due_date)) : null),
        h('td', {}, e.description || '—', e.order_code ? h('div', { class: 'mut small' }, 'Pedido ' + e.order_code) : null, e.recurring ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, '↻ mensal') : null),
        h('td', {}, e.category || '—'), h('td', { class: 'e-r e-w', style: { color: e.type === 'receita' ? 'var(--ok)' : 'var(--bad)', fontWeight: 800 } }, (e.type === 'receita' ? '+ ' : '− ') + money(e.amount)),
        h('td', {}, btn(+e.paid ? '✓ Pago' : '○ Em aberto', 'sm ' + (+e.paid ? '' : 'red'), async () => { await post('fin_toggle', { id: e.id }); load(); })),
        h('td', { class: 'e-w' }, btn('✎', 'sm', () => entryModal(e)), ' ', btn('🗑', 'sm red', () => confirmDo('Excluir este lançamento?', async () => { await post('fin_delete', { id: e.id }); load(); }))))), 'Nenhum lançamento neste período.'));
      const cf = await get('fin_cashflow'); chart(cv, cf.map(x => x.m.slice(5) + '/' + x.m.slice(2, 4)), [{ color: '#2fd27a', data: cf.map(x => x.receita) }, { color: '#ff5d6c', data: cf.map(x => x.despesa) }]);
    }
    function entryModal(e) {
      e = e || { type: 'despesa', date: todayStr(), paid: 1 };
      const f = { type: sel([['receita', 'Receita'], ['despesa', 'Despesa']], e.type), description: inp(e.description), category: inp(e.category, { list: 'cats' }), amount: inp(e.amount, { type: 'number', step: '0.01', min: '0' }),
        date: inp(e.date, { type: 'date' }), due: inp(e.due_date || '', { type: 'date' }), method: sel(['', 'pix', 'dinheiro', 'cartão', 'boleto', 'transferência', 'marketplace'], e.method || ''), paid: h('input', { type: 'checkbox', checked: !!+e.paid }), rec: h('input', { type: 'checkbox', checked: e.recurring === 'mensal' }) };
      const m = modal(e.id ? 'Editar lançamento' : 'Novo lançamento', h('div', {}, h('datalist', { id: 'cats' }, ...['Vendas', 'Insumos', 'Energia', 'Embalagens', 'Frete', 'Taxas de plataforma', 'Manutenção', 'Marketing', 'Impostos', 'Aluguel', 'Outros'].map(x => h('option', { value: x }))),
        h('div', { class: 'row2' }, field('Tipo', f.type), field('Valor (R$)', f.amount)), field('Descrição', f.description), h('div', { class: 'row2' }, field('Categoria', f.category), field('Forma', f.method)),
        h('div', { class: 'row2' }, field('Data', f.date), field('Vencimento (opcional)', f.due)),
        h('label', { class: 'chk' }, f.paid, ' Já pago/recebido'), h('label', { class: 'chk' }, f.rec, ' Repetir todo mês (gerar pelo botão “Gerar recorrentes”)')),
        { buttons: [btn('Salvar', 'sun', async () => { await post('fin_save', { id: e.id, type: f.type.value, description: f.description.value, category: f.category.value, amount: num(f.amount.value), date: f.date.value, due_date: f.due.value, method: f.method.value, paid: f.paid.checked, recurring: f.rec.checked ? 'mensal' : '', order_id: e.order_id }); m.close(); load(); })] });
    }
    c.replaceChildren(head('Financeiro', btn('＋ Receita', 'moon sm', () => entryModal({ type: 'receita', date: todayStr(), paid: 1 })), btn('＋ Despesa', 'sun sm', () => entryModal()),
      btn('↻ Gerar recorrentes', 'sm', async () => { const r = await post('fin_recurring'); toast(r.created ? `${r.created} lançamento(s) gerado(s)` : 'Nada a gerar'); load(); }),
      btn('⬇ CSV', 'sm', () => download('rep_export', { kind: 'finance' }, 'financeiro.csv'))),
      h('div', { class: 'e-bar' }, h('input', { type: 'month', value: st.month, onchange: e => { st.month = e.target.value || st.month; load(); } }), sel([['', 'Receitas e despesas'], ['receita', 'Só receitas'], ['despesa', 'Só despesas']], '', { onchange: e => { st.type = e.target.value; load(); } }),
        sel([['', 'Todas as situações'], ['pago', 'Pagas'], ['aberto', 'Em aberto']], '', { onchange: e => { st.status = e.target.value; load(); } })),
      top, h('div', { class: 'card', style: { marginBottom: '16px' } }, h('h3', {}, 'Fluxo de caixa — últimos 12 meses'), legend([['#2fd27a', 'Receitas'], ['#ff5d6c', 'Despesas']]), cv), table);
    await load();
  } });

  // =====================================================================
  // RELATORIOS
  // =====================================================================
  A.registerPage({ id: 'relatorios', label: 'Relatórios', icon: '📈', order: 80, async render(c) {
    const st = { from: ymd(new Date(Date.now() - 29 * 864e5)), to: todayStr() }; const out = h('div'); const cv = h('canvas', { class: 'e-chart' });
    async function load() {
      out.replaceChildren(loading());
      const [r, dre] = await Promise.all([get('rep_sales', st), get('rep_dre', st)]); const max = Math.max(1, ...r.channels.map(x => x.revenue));
      out.replaceChildren(h('div', { class: 'e-kpis' }, kpi('Faturamento', money(r.revenue), 'ok'), kpi('Pedidos pagos', r.orders), kpi('Ticket médio', money(r.ticket), 'sun'), kpi('Aguardando', r.pending), kpi('Cancelados', r.canceled, r.canceled ? 'bad' : '')),
        h('div', { class: 'card', style: { marginBottom: '16px' } }, h('h3', {}, 'Vendas por dia'), cv),
        h('div', { class: 'cols' },
          h('div', { class: 'card' }, h('h3', {}, 'Mais vendidos'), tbl(['Produto', '>Qtd', '>Receita'], r.products.map(p => h('tr', {}, h('td', {}, p.name), h('td', { class: 'e-r' }, p.qty), h('td', { class: 'e-r e-w' }, money(p.revenue)))), 'Sem vendas no período.')),
          h('div', { class: 'card' }, h('h3', {}, 'Por canal'), r.channels.length ? h('div', { class: 'e-bars' }, ...r.channels.map(x => h('div', {}, h('span', {}, CH[x.channel] || x.channel, h('small', { class: 'mut' }, ` (${x.orders})`)), h('span', { class: 'e-prog' }, h('i', { style: { width: (x.revenue / max * 100) + '%' } })), h('b', { class: 'e-r' }, money(x.revenue))))) : h('div', { class: 'empty' }, 'Sem dados.'))),
        h('div', { class: 'e-sec' }, 'DRE simplificado (lançamentos pagos)'),
        h('div', { class: 'cols' }, h('div', { class: 'card' }, h('h3', {}, 'Receitas'), tbl(['Categoria', '>Valor'], dre.receitas.map(x => h('tr', {}, h('td', {}, x.category), h('td', { class: 'e-r' }, money(x.total)))), 'Sem receitas lançadas.')),
          h('div', { class: 'card' }, h('h3', {}, 'Despesas'), tbl(['Categoria', '>Valor'], dre.despesas.map(x => h('tr', {}, h('td', {}, x.category), h('td', { class: 'e-r' }, money(x.total)))), 'Sem despesas lançadas.'))),
        h('div', { class: 'e-kpis', style: { marginTop: '14px' } }, kpi('Receita total', money(dre.total_receita), 'ok'), kpi('Despesa total', money(dre.total_despesa), 'bad'), kpi('Resultado', money(dre.resultado), dre.resultado >= 0 ? 'ok' : 'bad'), kpi('Margem', dre.margem + '%', 'sun')));
      chart(cv, r.daily.map(x => x.d.slice(8) + '/' + x.d.slice(5, 7)), [{ color: '#ff9d1c', data: r.daily.map(x => x.v) }], { line: true });
    }
    c.replaceChildren(head('Relatórios'), h('div', { class: 'e-bar' }, h('label', { class: 'mut small' }, 'De'), h('input', { type: 'date', value: st.from, onchange: e => { st.from = e.target.value; load(); } }), h('label', { class: 'mut small' }, 'até'), h('input', { type: 'date', value: st.to, onchange: e => { st.to = e.target.value; load(); } }),
      btn('Este mês', 'sm', () => { st.from = todayStr().slice(0, 8) + '01'; st.to = todayStr(); c.querySelectorAll('input[type=date]')[0].value = st.from; c.querySelectorAll('input[type=date]')[1].value = st.to; return load(); })), out);
    await load();
  } });

  // =====================================================================
  // ESTOQUE / INSUMOS
  // =====================================================================
  let SUPS = [];
  const supSelect = (value, attrs) => sel([['', '— escolher insumo —'], ...SUPS.map(s => [s.id, `${s.name}${s.color ? ' · ' + s.color : ''}`])], value ?? '', attrs);
  A.registerPage({ id: 'estoque', label: 'Estoque / Insumos', icon: '🧵', order: 90, async render(c) {
    const out = h('div');
    async function load() {
      out.replaceChildren(loading());
      const [list, sups, pend] = await Promise.all([get('inv_list'), get('sup_list'), get('inv_pending')]); SUPS = list;
      const low = list.filter(s => +s.low);
      out.replaceChildren(
        low.length ? h('div', { class: 'e-note bad' }, '⚠️ Estoque baixo: ', low.map(s => `${s.name} (${Math.round(s.qty_g)}g)`).join(' · ')) : null,
        tbl(['Insumo', 'Tipo / cor', 'Estoque', '>Mínimo', '>Custo rolo', '>R$/g', 'Fornecedor', ''], list.map(s => { const cap = Math.max(s.roll_g, s.min_g * 3, s.qty_g, 1); return h('tr', {},
          h('td', {}, h('b', {}, s.name), s.brand ? h('div', { class: 'mut small' }, s.brand) : null), h('td', {}, s.type, s.color ? ' · ' + s.color : ''),
          h('td', { style: { minWidth: '150px' } }, h('b', {}, Math.round(s.qty_g) + ' g'), h('div', { class: 'e-prog' + (+s.low ? ' low' : '') }, h('i', { style: { width: Math.min(100, s.qty_g / cap * 100) + '%' } }))),
          h('td', { class: 'e-r' }, s.min_g + ' g'), h('td', { class: 'e-r e-w' }, money(s.cost)), h('td', { class: 'e-r e-w' }, 'R$ ' + (+s.cost_g).toFixed(3).replace('.', ',')), h('td', {}, s.supplier || '—'),
          h('td', { class: 'e-w' }, btn('± Mov.', 'sm', () => moveModal(s, load)), ' ', btn('Hist.', 'sm', () => histModal(s)), ' ', btn('✎', 'sm', () => supplyModal(s, sups, load)), ' ', btn('🗑', 'sm red', () => confirmDo(`Excluir ${s.name}?`, async () => { await post('inv_delete', { id: s.id }); load(); })))); }),
          'Nenhum insumo cadastrado. Cadastre seus filamentos e resinas para controlar estoque e custo.'),
        h('div', { class: 'e-sec' }, 'Baixa automática de insumos (pedidos em produção)'),
        pend.length ? tbl(['Pedido', 'Consumo previsto', ''], pend.map(o => h('tr', {}, h('td', {}, h('b', {}, o.code), h('div', { class: 'mut small' }, o.name)),
          h('td', {}, o.use.length ? o.use.join(' · ') : h('span', { class: 'mut' }, 'sem receita cadastrada (veja Custos)'), o.missing ? h('div', { class: 'small', style: { color: 'var(--warn)' } }, `${o.missing} item(ns) sem receita`) : null),
          h('td', {}, btn('Dar baixa', 'sun sm', async () => { const r = await post('inv_consume', { order_id: o.id }); toast(`${r.moves} baixa(s) registrada(s)` + (r.without_recipe.length ? ' — sem receita: ' + r.without_recipe.join(', ') : '')); load(); }))))) : h('div', { class: 'mut small' }, 'Nenhum pedido em produção aguardando baixa. Defina a receita (gramas por peça) em Custos.'));
    }
    c.replaceChildren(head('Estoque / Insumos', btn('＋ Novo insumo', 'sun sm', async () => supplyModal(null, await get('sup_list'), load)), btn('⬇ CSV', 'sm', () => download('rep_export', { kind: 'supplies' }, 'insumos.csv'))), out);
    await load();
  } });

  function supplyModal(s, sups, reload) {
    s = s || { roll_g: 1000, type: 'PLA' };
    const f = { name: inp(s.name, { placeholder: 'Ex.: PLA Silk Dourado' }), brand: inp(s.brand), type: sel(['PLA', 'PLA+', 'PETG', 'ABS', 'ASA', 'TPU', 'Resina', 'Outro'], s.type), color: inp(s.color), roll: inp(s.roll_g, { type: 'number', min: 1 }), cost: inp(s.cost, { type: 'number', step: '0.01', min: 0 }),
      qty: inp(s.qty_g || 0, { type: 'number', min: 0, disabled: !!s.id }), min: inp(s.min_g || 0, { type: 'number', min: 0 }), sup: sel([['', '—'], ...sups.map(x => [x.id, x.name])], s.supplier_id || '') };
    const m = modal(s.id ? 'Editar insumo' : 'Novo insumo', h('div', {}, field('Nome', f.name), h('div', { class: 'row3' }, field('Marca', f.brand), field('Tipo', f.type), field('Cor', f.color)),
      h('div', { class: 'row3' }, field('Peso do rolo (g)', f.roll), field('Custo do rolo (R$)', f.cost), field('Mínimo p/ alerta (g)', f.min)),
      h('div', { class: 'row2' }, field('Estoque atual (g)', f.qty, s.id ? 'Use “± Mov.” para ajustar.' : 'Saldo inicial.'), field('Fornecedor', f.sup))),
      { buttons: [btn('Salvar', 'sun', async () => { await post('inv_save', { id: s.id, name: f.name.value, brand: f.brand.value, type: f.type.value, color: f.color.value, roll_g: num(f.roll.value), cost: num(f.cost.value), qty_g: num(f.qty.value), min_g: num(f.min.value), supplier_id: f.sup.value }); m.close(); reload(); })] });
  }
  function moveModal(s, reload) {
    const f = { kind: sel([['entrada', 'Entrada (compra)'], ['saida', 'Saída (consumo/perda)'], ['ajuste', 'Ajuste (definir saldo)']], 'entrada'), qty: inp('', { type: 'number', min: 0 }), value: inp('', { type: 'number', step: '0.01', min: 0 }), launch: h('input', { type: 'checkbox', checked: true }), note: inp('') };
    const extra = h('div', {}, h('div', { class: 'row2' }, field('Valor pago (R$)', f.value, 'Atualiza o custo do rolo'), h('label', { class: 'chk', style: { alignSelf: 'end' } }, f.launch, ' Lançar despesa no financeiro')));
    f.kind.onchange = () => { extra.style.display = f.kind.value === 'entrada' ? '' : 'none'; };
    const m = modal(`Movimentar: ${s.name}`, h('div', {}, h('p', { class: 'mut' }, `Estoque atual: ${Math.round(s.qty_g)} g`), h('div', { class: 'row2' }, field('Tipo', f.kind), field('Quantidade (g)', f.qty, `1 rolo = ${s.roll_g} g`)), h('div', {}, btn('+1 rolo', 'sm', () => { f.qty.value = s.roll_g; })), h('div', { style: { height: '10px' } }), extra, field('Observação', f.note)),
      { buttons: [btn('Registrar', 'sun', async () => { await post('inv_move', { supply_id: s.id, kind: f.kind.value, qty_g: num(f.qty.value), value: num(f.value.value), launch: f.launch.checked, note: f.note.value }); m.close(); reload(); })] });
  }
  async function histModal(s) {
    const rows = await get('inv_moves', { supply_id: s.id });
    modal(`Histórico: ${s.name}`, tbl(['Data', 'Tipo', '>Qtd', 'Observação'], rows.map(r => h('tr', {}, h('td', { class: 'e-w' }, fmtDateTime(r.created_at)), h('td', {}, r.kind), h('td', { class: 'e-r' }, Math.round(r.qty_g) + ' g'), h('td', {}, r.note || '', r.order_code ? ' ' + r.order_code : ''))), 'Sem movimentações.'), { wide: true });
  }

  // =====================================================================
  // FORNECEDORES
  // =====================================================================
  A.registerPage({ id: 'fornecedores', label: 'Fornecedores', icon: '🏭', order: 100, async render(c) {
    const out = h('div');
    async function load() {
      const list = await get('sup_list');
      out.replaceChildren(tbl(['Fornecedor', 'Contato', 'Site / notas', ''], list.map(s => h('tr', {}, h('td', {}, h('b', {}, s.name)), h('td', {}, s.contact || '', s.phone ? h('div', { class: 'mut small' }, s.phone) : null, s.email ? h('div', { class: 'mut small' }, s.email) : null),
        h('td', {}, /^https:\/\//i.test(s.site) ? h('a', { href: s.site, target: '_blank', rel: 'noopener' }, s.site) : (s.site || ''), s.notes ? h('div', { class: 'mut small' }, s.notes) : null),
        h('td', { class: 'e-w' }, btn('✎', 'sm', () => edit(s)), ' ', btn('🗑', 'sm red', () => confirmDo(`Excluir ${s.name}?`, async () => { await post('sup_delete', { id: s.id }); load(); }))))), 'Nenhum fornecedor cadastrado.'));
    }
    function edit(s) {
      s = s || {}; const f = { name: inp(s.name), contact: inp(s.contact), phone: inp(s.phone), email: inp(s.email, { type: 'email' }), site: inp(s.site, { placeholder: 'https://' }), notes: h('textarea', { rows: 2 }, s.notes || '') };
      const m = modal(s.id ? 'Editar fornecedor' : 'Novo fornecedor', h('div', {}, field('Nome', f.name), h('div', { class: 'row2' }, field('Contato', f.contact), field('Telefone', f.phone)), h('div', { class: 'row2' }, field('E-mail', f.email), field('Site', f.site)), field('Observações', f.notes)),
        { buttons: [btn('Salvar', 'sun', async () => { await post('sup_save', { id: s.id, name: f.name.value, contact: f.contact.value, phone: f.phone.value, email: f.email.value, site: f.site.value, notes: f.notes.value }); m.close(); load(); })] });
    }
    c.replaceChildren(head('Fornecedores', btn('＋ Novo fornecedor', 'sun sm', () => edit())), out); await load();
  } });

  // =====================================================================
  // CUSTOS / PRECIFICACAO
  // =====================================================================
  A.registerPage({ id: 'custos', label: 'Custos e preços', icon: '🧮', order: 110, async render(c) {
    const out = h('div'); SUPS = await get('inv_list'); const cs = await get('cost_settings');
    const f = { hour: inp(cs.cost_hour, { type: 'number', step: '0.01' }), fee: inp(cs.cost_fee_default, { type: 'number', step: '0.1' }), mar: inp(cs.cost_margin_default, { type: 'number', step: '0.1' }), pack: inp(cs.cost_pack_default, { type: 'number', step: '0.01' }) };
    async function load() {
      const list = await get('cost_list');
      out.replaceChildren(tbl(['Produto', '>Preço atual', '>Custo', '>Margem atual', '>Preço sugerido', ''], list.map(p => h('tr', {}, h('td', {}, h('b', {}, p.name), +p.configured ? null : h('div', { class: 'mut small' }, 'sem receita/horas — clique em Calcular')),
        h('td', { class: 'e-r e-w' }, money(p.price)), h('td', { class: 'e-r e-w' }, money(p.cost)), h('td', { class: 'e-r', style: { color: p.margin_now < 15 ? 'var(--bad)' : 'var(--ok)', fontWeight: 800 } }, p.margin_now + '%'),
        h('td', { class: 'e-r e-w' }, money(p.suggested)), h('td', {}, btn('Calcular', 'sun sm', () => calc(p.id, load))))), 'Cadastre produtos para precificar.'));
    }
    c.replaceChildren(head('Custos e precificação'), h('div', { class: 'card', style: { marginBottom: '16px' } }, h('h3', {}, 'Parâmetros padrão'),
      h('div', { class: 'row3' }, field('Custo/hora de máquina (R$)', f.hour, 'energia + depreciação'), field('Taxa de plataforma padrão (%)', f.fee), field('Margem desejada padrão (%)', f.mar)),
      h('div', { class: 'row3' }, field('Embalagem padrão (R$)', f.pack), h('div'), h('div', { style: { alignSelf: 'end', marginBottom: '12px' } }, btn('Salvar parâmetros', 'sm', async () => { await post('cost_settings_save', { cost_hour: num(f.hour.value), cost_fee_default: num(f.fee.value), cost_margin_default: num(f.mar.value), cost_pack_default: num(f.pack.value) }); toast('Parâmetros salvos'); load(); })))), out);
    await load();
  } });
  async function calc(pid, reload) {
    const d = await get('cost_get', { product_id: pid }); SUPS = await get('inv_list');
    const p = d.params; const f = { hours: inp(p.hours, { type: 'number', step: '0.1', min: 0 }), pack: inp(p.packaging, { type: 'number', step: '0.01', min: 0 }), extra: inp(p.extra, { type: 'number', step: '0.01', min: 0 }), fee: inp(p.fee_pct, { type: 'number', step: '0.1', min: 0 }), mar: inp(p.margin_pct, { type: 'number', step: '0.1', min: 0 }) };
    let items = d.items.map(x => ({ supply_id: x.supply_id, grams: x.grams })); const lines = h('div', { class: 'e-lines' }), res = h('div', { class: 'card' }); let sug = d.calc.suggested, t;
    const drawLines = () => lines.replaceChildren(...items.map((it, i) => h('div', { class: 'e-line' }, supSelect(it.supply_id, { onchange: e => { it.supply_id = +e.target.value; refresh(); } }), inp(it.grams, { type: 'number', min: 0, placeholder: 'g', oninput: e => { it.grams = num(e.target.value); refresh(); } }), h('button', { class: 'btn red sm', onclick: () => { items.splice(i, 1); drawLines(); refresh(); } }, '✕'))));
    const params = () => ({ hours: num(f.hours.value), packaging: num(f.pack.value), extra: num(f.extra.value), fee_pct: num(f.fee.value), margin_pct: num(f.mar.value) });
    const show = r => { sug = r.suggested; res.replaceChildren(h('h3', {}, 'Resultado'), h('dl', { class: 'kv' }, h('dt', {}, 'Material'), h('dd', {}, money(r.material)), h('dt', {}, 'Máquina'), h('dd', {}, money(r.machine)), h('dt', {}, 'Embalagem + extras'), h('dd', {}, money(r.packaging + r.extra)),
      h('dt', {}, 'Custo base'), h('dd', {}, h('b', {}, money(r.base))), h('dt', {}, 'Taxa de plataforma'), h('dd', {}, money(r.fee_value)), h('dt', {}, 'Lucro'), h('dd', {}, h('b', { style: { color: r.profit >= 0 ? 'var(--ok)' : 'var(--bad)' } }, money(r.profit)))),
      h('div', { class: 'e-kpi sun' }, h('span', {}, 'Preço sugerido'), h('b', {}, money(r.suggested)))); };
    const refresh = () => { clearTimeout(t); t = setTimeout(async () => { try { show(await post('cost_calc', { items, params: params() })); } catch (e) { fail(e); } }, 250); };
    [f.hours, f.pack, f.extra, f.fee, f.mar].forEach(i => i.addEventListener('input', refresh));
    drawLines(); show(d.calc);
    const m = modal(`Custo: ${d.product.name}`, h('div', {}, h('p', { class: 'mut' }, `Preço atual: ${money(d.product.price)}`), h('div', { class: 'e-sec', style: { marginTop: 0 } }, 'Receita (material por peça)'), lines, btn('＋ Adicionar material', 'sm', () => { items.push({ supply_id: '', grams: 0 }); drawLines(); }),
      h('div', { class: 'e-hr' }), h('div', { class: 'row3' }, field('Horas de impressão', f.hours), field('Embalagem (R$)', f.pack), field('Outros custos (R$)', f.extra)), h('div', { class: 'row2' }, field('Taxa de plataforma (%)', f.fee), field('Margem desejada (%)', f.mar)), res),
      { wide: true, buttons: [btn('Salvar receita e parâmetros', '', async () => { await post('cost_save', { product_id: pid, params: params(), items }); toast('Salvo'); m.close(); reload(); }),
        btn('Salvar e aplicar preço sugerido', 'sun', () => confirmDo(`Alterar o preço do produto para ${money(sug)}?`, async () => { await post('cost_save', { product_id: pid, params: params(), items }); await post('cost_apply', { product_id: pid, price: sug }); toast('Preço atualizado na loja'); m.close(); reload(); }))] });
  }

  // =====================================================================
  // EXPEDICAO + ETIQUETAS
  // =====================================================================
  const CARRIERS = ['Correios PAC', 'Correios SEDEX', 'Jadlog', 'Loggi', 'Mercado Envios', 'Shopee Xpress', 'Amazon Logistics', 'Retirada / mão'];
  A.registerPage({ id: 'expedicao', label: 'Expedição / Etiquetas', icon: '🏷️', order: 120, async render(c) {
    const st = { scope: 'fila', sel: new Set(), fmt: '10x15', rows: [] }; const out = h('div'), bar = h('div', { class: 'e-bar' });
    async function load() {
      out.replaceChildren(loading()); st.rows = await get('ship_queue', { scope: st.scope }); st.sel = new Set([...st.sel].filter(id => st.rows.some(r => r.id == id))); draw();
    }
    function draw() {
      const rows = st.rows; const miss = r => !r.recipient.zip || !r.recipient.street || !r.recipient.city;
      const all = h('input', { type: 'checkbox', checked: rows.length > 0 && rows.every(r => st.sel.has(r.id)), onchange: e => { rows.forEach(r => e.target.checked ? st.sel.add(r.id) : st.sel.delete(r.id)); draw(); } });
      const printBtn = btn(`🏷️ Imprimir etiquetas (${st.sel.size})`, 'sun sm', () => { if (!st.sel.size) { toast('Selecione ao menos um pedido', true); return; } window.open(`label.php?ids=${[...st.sel].join(',')}&fmt=${st.fmt}`, '_blank'); });
      bar.replaceChildren(h('button', { class: 'chip' + (st.scope === 'fila' ? ' on' : ''), onclick: () => { st.scope = 'fila'; st.sel.clear(); load(); } }, 'A postar'), h('button', { class: 'chip' + (st.scope === 'enviados' ? ' on' : ''), onclick: () => { st.scope = 'enviados'; st.sel.clear(); load(); } }, 'Enviados'),
        h('span', { class: 'sp' }), sel([['10x15', '10×15 cm'], ['4x6', '4×6 pol'], ['a4', 'A4 (4/folha)']], st.fmt, { onchange: e => { st.fmt = e.target.value; } }), printBtn);
      out.replaceChildren(
        h('div', { class: 'e-note' }, 'Fila = pedidos pagos ou em produção. Confira CEP/endereço antes de imprimir; ao imprimir, a etiqueta é marcada ✓. Use “Despachar” para informar rastreio e avisar o cliente no chat.'),
        tbl([all, 'Pedido', 'Destinatário', 'CEP', '>Peso', 'Rastreio', 'Etiqueta', ''], rows.map(r => h('tr', {},
          h('td', {}, h('input', { type: 'checkbox', checked: st.sel.has(r.id), onchange: e => { e.target.checked ? st.sel.add(r.id) : st.sel.delete(r.id); draw(); } })),
          h('td', {}, h('b', {}, r.code), h('div', { class: 'mut small' }, CH[r.channel] || r.channel, ' · ', tag(r.status))),
          h('td', {}, r.recipient.name || r.name, h('div', { class: 'mut small' }, [r.recipient.street, r.recipient.number].filter(Boolean).join(', '), r.recipient.city ? ` — ${r.recipient.city}/${r.recipient.state}` : ''), miss(r) ? h('div', { class: 'small', style: { color: 'var(--warn)' } }, '⚠ endereço incompleto') : null),
          h('td', { class: 'e-w' }, r.recipient.zip || '—'), h('td', { class: 'e-r' }, +r.weight_g ? r.weight_g + ' g' : '—'), h('td', {}, r.tracking || '—', r.carrier ? h('div', { class: 'mut small' }, r.carrier) : null),
          h('td', {}, +r.label_printed ? h('span', { class: 'tag ok' }, '✓ impressa') : h('span', { class: 'tag' }, 'pendente')),
          h('td', { class: 'e-w' }, btn('Editar envio', 'sm', () => editShip(r)), ' ', r.status === 'enviado' || r.status === 'entregue' ? null : btn('Despachar', 'moon sm', () => dispatch(r))))), st.scope === 'fila' ? 'Nenhum pedido pago aguardando postagem.' : 'Nenhum pedido enviado ainda.'));
    }
    function editShip(r) {
      const rc = r.recipient; const f = { name: inp(rc.name), phone: inp(rc.phone), doc: inp(rc.doc, { placeholder: 'CPF/CNPJ (opcional)' }), street: inp(rc.street), number: inp(rc.number), comp: inp(rc.comp), district: inp(rc.district), city: inp(rc.city), state: inp(rc.state, { maxlength: 2 }), zip: inp(rc.zip, { placeholder: '00000-000' }),
        weight: inp(r.weight_g || '', { type: 'number', min: 0 }), dims: inp(r.dims, { placeholder: 'C×L×A cm, ex.: 20×15×10' }), carrier: inp(r.carrier, { list: 'carriers' }), tracking: inp(r.tracking) };
      const save = async () => { await post('ship_save', { id: r.id, recipient: { name: f.name.value, phone: f.phone.value, doc: f.doc.value, street: f.street.value, number: f.number.value, comp: f.comp.value, district: f.district.value, city: f.city.value, state: f.state.value, zip: f.zip.value }, weight_g: num(f.weight.value), dims: f.dims.value, carrier: f.carrier.value, tracking: f.tracking.value }); };
      const m = modal('Dados de envio — ' + r.code, h('div', {}, h('datalist', { id: 'carriers' }, ...CARRIERS.map(x => h('option', { value: x }))),
        r.address ? h('p', { class: 'mut small' }, 'Endereço informado: ', r.address) : null, h('div', { class: 'row3' }, field('Destinatário', f.name), field('Telefone', f.phone), field('CPF/CNPJ', f.doc)),
        h('div', { class: 'row3' }, field('Rua', f.street), field('Número', f.number), field('Complemento', f.comp)), h('div', { class: 'row3' }, field('Bairro', f.district), field('Cidade', f.city), field('UF', f.state)), h('div', { class: 'row3' }, field('CEP', f.zip), field('Peso (g)', f.weight), field('Dimensões (cm)', f.dims)),
        h('div', { class: 'row2' }, field('Transportadora', f.carrier), field('Código de rastreio', f.tracking))), { wide: true, buttons: [btn('Salvar', '', async () => { await save(); toast('Envio salvo'); m.close(); load(); }),
        btn('Salvar e imprimir etiqueta', 'sun', async () => { await save(); m.close(); window.open(`label.php?ids=${r.id}&fmt=${st.fmt}`, '_blank'); load(); })] });
    }
    function dispatch(r) {
      const f = { track: inp(r.tracking, { placeholder: 'Ex.: BR123456789BR' }), carrier: inp(r.carrier, { list: 'carriers' }), notify: h('input', { type: 'checkbox', checked: true }) };
      const m = modal('Despachar ' + r.code, h('div', {}, h('datalist', { id: 'carriers' }, ...CARRIERS.map(x => h('option', { value: x }))), h('div', { class: 'row2' }, field('Transportadora', f.carrier), field('Código de rastreio', f.track)),
        r.chat_id ? h('label', { class: 'chk' }, f.notify, ' Avisar o cliente no chat (com botão de rastreio)') : h('p', { class: 'mut small' }, 'Este pedido não tem chat (canal externo): o aviso é feito pelo marketplace.')),
        { buttons: [btn('Marcar como enviado', 'sun', async () => { await post('ship_dispatch', { id: r.id, tracking: f.track.value, carrier: f.carrier.value, notify: f.notify.checked }); toast('Pedido enviado ✓'); m.close(); load(); })] });
    }
    const onVis = () => { if (!document.hidden && A.csrf) load().catch(() => 0); }; document.addEventListener('visibilitychange', onVis);
    c.replaceChildren(head('Expedição e etiquetas'), bar, out); await load();
    return () => document.removeEventListener('visibilitychange', onVis);
  } });

  // =====================================================================
  // CANAIS / MARKETPLACES
  // =====================================================================
  const FIELDS = { external_id: 'Nº do pedido', date: 'Data', status: 'Status', name: 'Cliente / destinatário', phone: 'Telefone', email: 'E-mail', item_name: 'Produto', sku: 'SKU', qty: 'Quantidade', price: 'Preço unitário', line_total: 'Total do item (qtd × preço)', total: 'Total do pedido', shipping: 'Frete', address: 'Endereço completo', street: 'Rua', number: 'Número', district: 'Bairro', city: 'Cidade', state: 'UF', zip: 'CEP', tracking: 'Rastreio' };
  A.registerPage({ id: 'canais', label: 'Canais / Marketplaces', icon: '🔗', order: 130, async render(c) {
    const out = h('div');
    async function load() {
      out.replaceChildren(loading());
      const [s, skus, prods] = await Promise.all([get('chan_status'), get('chan_sku_list'), get('products')]); const ml = s.ml;
      const mlState = ml.connected ? h('span', { class: 'tag ok' }, '● Conectado') : ml.configured ? h('span', { class: 'tag aguardando' }, 'Configurado, não conectado') : h('span', { class: 'tag' }, 'Não configurado');
      const cid = inp(ml.client_id, { placeholder: 'Client ID (App ID)' }), sec = inp('', { type: 'password', placeholder: ml.has_secret ? '•••••• (salvo — deixe em branco para manter)' : 'Client Secret', autocomplete: 'off' });
      out.replaceChildren(
        h('div', { class: 'e-ch' },
          h('div', { class: 'card' }, h('h3', {}, 'Site próprio', h('span', { class: 'tag ok' }, '● Ativo')), h('p', { class: 'mut small' }, `${s.counts.site || 0} pedido(s). Chat, Pix e pedidos nativos.`)),
          h('div', { class: 'card' }, h('h3', {}, 'Mercado Livre', mlState), h('p', { class: 'mut small' }, `${s.counts.mercadolivre || 0} pedido(s) importado(s). Integração oficial via API (OAuth2) — pedidos entram automaticamente ao sincronizar.`)),
          h('div', { class: 'card' }, h('h3', {}, 'Shopee', h('span', { class: 'tag' }, 'CSV / manual')), h('p', { class: 'mut small' }, `${s.counts.shopee || 0} pedido(s). A API da Shopee exige aprovação como parceiro (Open Platform) — ainda não disponível aqui. Use a importação por CSV.`)),
          h('div', { class: 'card' }, h('h3', {}, 'Amazon', h('span', { class: 'tag' }, 'CSV / manual')), h('p', { class: 'mut small' }, `${s.counts.amazon || 0} pedido(s). A SP-API exige cadastro de desenvolvedor e aprovação na Amazon — ainda não disponível aqui. Use a importação por CSV.`))),
        h('div', { class: 'e-sec' }, 'Integração Mercado Livre'),
        h('div', { class: 'card' }, h('div', { class: 'e-note' }, 'Como conectar:', h('ol', {}, h('li', {}, 'Crie um aplicativo em developers.mercadolivre.com.br (Minhas aplicações).'), h('li', {}, 'Em “URIs de redirect”, cadastre exatamente o endereço abaixo (precisa ser https).'), h('li', {}, 'Cole o Client ID e o Client Secret, salve e clique em “Conectar”.'), h('li', {}, 'Autorize sua conta de vendedor e use “Sincronizar agora”.'))),
          field('URI de redirect (copie para o app do ML)', h('input', { readonly: true, value: ml.redirect, onclick: e => e.target.select() })),
          !/^https:/.test(ml.redirect) ? h('div', { class: 'e-note bad' }, 'Este endereço não é https: o Mercado Livre só aceita https. Funcionará depois de publicado no domínio com SSL.') : null,
          h('div', { class: 'row2' }, field('Client ID', cid), field('Client Secret', sec)),
          h('div', { class: 'e-bar' }, btn('Salvar credenciais', '', async () => { await post('chan_ml_save', { client_id: cid.value, client_secret: sec.value }); toast('Credenciais salvas'); load(); }),
            btn('🔗 Conectar ao Mercado Livre', 'moon', async () => { const r = await get('chan_ml_auth_url'); location.href = r.url; }),
            ml.connected ? btn('↻ Sincronizar agora', 'sun', async () => { const r = await post('chan_ml_sync'); toast(`${r.created} novo(s) · ${r.existing} já existente(s)`); load(); }) : null,
            ml.connected ? btn('Desconectar', 'red sm', () => confirmDo('Desconectar o Mercado Livre?', async () => { await post('chan_ml_disconnect'); load(); })) : null),
          ml.last_sync ? h('div', { class: 'mut small' }, `Última sincronização: ${fmtDateTime(ml.last_sync)} — ${ml.last_sync_note}`) : null),
        h('div', { class: 'e-sec' }, 'Pedido manual'), h('div', { class: 'card' }, h('p', { class: 'mut small' }, 'Lance vendas feitas por WhatsApp, Instagram, balcão ou qualquer marketplace.'), btn('＋ Novo pedido manual', 'sun sm', () => manualOrder(prods, load))),
        h('div', { class: 'e-sec' }, 'Importar pedidos por CSV'), csvImport(load),
        h('div', { class: 'e-sec' }, 'Vínculo SKU ↔ produto'), skuCard(skus, prods, load));
    }
    c.replaceChildren(head('Canais e marketplaces'), out); await load();
  } });

  function skuCard(skus, prods, reload) {
    const ch = sel([['mercadolivre', 'Mercado Livre'], ['shopee', 'Shopee'], ['amazon', 'Amazon']], 'mercadolivre'), sku = inp('', { placeholder: 'SKU do anúncio' }), pr = sel([['', '— produto da loja —'], ...prods.map(p => [p.id, p.name])], '');
    return h('div', { class: 'card' }, h('p', { class: 'mut small' }, 'Quando um pedido importado trouxer este SKU, ele será ligado ao produto da loja (necessário para baixa de insumos).'),
      h('div', { class: 'e-bar' }, ch, sku, pr, btn('Vincular', 'sun sm', async () => { await post('chan_sku_save', { channel: ch.value, sku: sku.value, product_id: pr.value }); reload(); })),
      tbl(['Canal', 'SKU', 'Produto', ''], skus.map(s => h('tr', {}, h('td', {}, CH[s.channel]), h('td', {}, s.sku), h('td', {}, s.product || '—'), h('td', {}, btn('🗑', 'sm red', async () => { await post('chan_sku_delete', { id: s.id }); reload(); })))), 'Nenhum vínculo.'));
  }

  function manualOrder(prods, reload) {
    const f = { channel: sel(Object.entries(CH).filter(([k]) => k !== 'site'), 'manual'), ext: inp('', { placeholder: 'opcional' }), name: inp(''), phone: inp(''), email: inp(''), status: sel(Object.entries(ST).filter(([k]) => k !== 'novo' || true), 'pago'), shipping: inp('', { type: 'number', step: '0.01', min: 0 }), notes: inp(''),
      street: inp(''), number: inp(''), district: inp(''), city: inp(''), state: inp('', { maxlength: 2 }), zip: inp('', { placeholder: '00000-000' }) };
    let items = [{ name: '', qty: 1, price: 0, id: 0 }]; const box = h('div', { class: 'e-lines' });
    const draw = () => box.replaceChildren(...items.map((it, i) => h('div', { style: { display: 'grid', gridTemplateColumns: '1.3fr 1.4fr 64px 100px 34px', gap: '6px' } },
      sel([['', 'Produto da loja…'], ...prods.map(p => [p.id, p.name])], it.id || '', { onchange: e => { const p = prods.find(x => x.id == e.target.value); if (p) { it.id = p.id; it.name = p.name; it.price = +p.price; } else it.id = 0; draw(); } }),
      inp(it.name, { placeholder: 'Descrição do item', oninput: e => { it.name = e.target.value; } }), inp(it.qty, { type: 'number', min: 1, oninput: e => { it.qty = num(e.target.value); } }), inp(it.price, { type: 'number', step: '0.01', min: 0, oninput: e => { it.price = num(e.target.value); } }),
      h('button', { class: 'btn red sm', onclick: () => { items.splice(i, 1); if (!items.length) items.push({ name: '', qty: 1, price: 0, id: 0 }); draw(); } }, '✕'))));
    draw();
    const m = modal('Novo pedido manual', h('div', {}, h('div', { class: 'row3' }, field('Canal', f.channel), field('Nº do pedido no canal', f.ext), field('Status', f.status)), h('div', { class: 'row3' }, field('Cliente', f.name), field('Telefone', f.phone), field('E-mail', f.email)),
      h('div', { class: 'e-sec', style: { marginTop: 0 } }, 'Itens (descrição · qtd · valor unitário)'), box, btn('＋ Item', 'sm', () => { items.push({ name: '', qty: 1, price: 0, id: 0 }); draw(); }), h('div', { class: 'e-hr' }),
      h('div', { class: 'row3' }, field('Rua', f.street), field('Número', f.number), field('Bairro', f.district)), h('div', { class: 'row3' }, field('Cidade', f.city), field('UF', f.state), field('CEP', f.zip)), h('div', { class: 'row2' }, field('Frete cobrado (R$)', f.shipping), field('Observações', f.notes))),
      { wide: true, buttons: [btn('Criar pedido', 'sun', async () => {
        const it = items.filter(x => x.name.trim() && x.qty > 0);
        await post('chan_order_save', { channel: f.channel.value, external_id: f.ext.value, name: f.name.value, phone: f.phone.value, email: f.email.value, status: f.status.value, items: it, shipping: num(f.shipping.value), notes: f.notes.value,
          recipient: f.street.value || f.zip.value || f.city.value ? { name: f.name.value, phone: f.phone.value, doc: '', street: f.street.value, number: f.number.value, comp: '', district: f.district.value, city: f.city.value, state: f.state.value, zip: f.zip.value } : null });
        toast('Pedido criado'); m.close(); reload(); })] });
  }

  function csvImport(reload) {
    const box = h('div'); const ch = sel([['mercadolivre', 'Mercado Livre'], ['shopee', 'Shopee'], ['amazon', 'Amazon'], ['manual', 'Outro']], 'mercadolivre');
    const file = h('input', { type: 'file', accept: '.csv,.txt,text/csv', onchange: async () => {
      const f = file.files[0]; if (!f) return;
      try {
        const buf = await f.arrayBuffer(); let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { text = new TextDecoder('windows-1252').decode(buf); }
        const pv = await post('chan_csv_preview', { csv: text }); const map = { ...pv.mapping };
        const sels = Object.entries(FIELDS).map(([k, label]) => field(label, sel([['', '— ignorar —'], ...pv.headers.map((hd, i) => [i, hd || `(coluna ${i + 1})`])], map[k] ?? '', { onchange: e => { if (e.target.value === '') delete map[k]; else map[k] = +e.target.value; } })));
        box.replaceChildren(h('div', { class: 'e-note ok' }, `${pv.total} linha(s) encontrada(s). Confira o mapeamento das colunas (detectado automaticamente) e a prévia.`), h('div', { class: 'e-map' }, ...sels),
          h('div', { class: 'e-sec' }, 'Prévia'), tbl(pv.headers.map(x => x || '—'), pv.sample.map(r => h('tr', {}, ...pv.headers.map((_, i) => h('td', { class: 'small' }, String(r[i] ?? '').slice(0, 40))))), ''),
          h('p', { class: 'mut small' }, 'Linhas com o mesmo nº de pedido viram um único pedido com vários itens. Pedidos já importados (mesmo nº no mesmo canal) são ignorados — pode reimportar sem duplicar.'),
          btn(`Importar ${pv.total} linha(s)`, 'sun', async () => { const r = await post('chan_csv_import', { channel: ch.value, csv: text, mapping: map }); toast(`${r.created} pedido(s) criado(s), ${r.skipped} já existente(s)`); if (r.errors.length) modal('Avisos da importação', h('div', {}, ...r.errors.map(x => h('p', {}, x)))); box.replaceChildren(); file.value = ''; reload(); }));
      } catch (e) { fail(e); }
    } });
    return h('div', { class: 'card' }, h('p', { class: 'mut small' }, 'Exporte o relatório de vendas do canal (Mercado Livre: Vendas → Baixar; Shopee: Meus Pedidos → Exportar; Amazon: Relatórios → Todos os pedidos) e envie o arquivo CSV.'),
      h('div', { class: 'e-bar' }, ch, file), box);
  }

  // =====================================================================
  // DADOS: exportacao, backup, auditoria
  // =====================================================================
  A.registerPage({ id: 'dados', label: 'Dados e backup', icon: '🗄️', order: 180, async render(c) {
    const log = h('div', {}, loading());
    c.replaceChildren(head('Exportar, backup e auditoria'),
      h('div', { class: 'card', style: { marginBottom: '16px' } }, h('h3', {}, 'Exportar planilhas (CSV para Excel)'), h('div', { class: 'e-bar' }, btn('Pedidos', '', () => download('rep_export', { kind: 'orders' }, 'pedidos.csv')), btn('Clientes', '', () => download('rep_export', { kind: 'customers' }, 'clientes.csv')),
        btn('Financeiro', '', () => download('rep_export', { kind: 'finance' }, 'financeiro.csv')), btn('Insumos', '', () => download('rep_export', { kind: 'supplies' }, 'insumos.csv')))),
      h('div', { class: 'card', style: { marginBottom: '16px' } }, h('h3', {}, 'Backup do banco'), h('p', { class: 'mut small' }, 'Baixa uma cópia consistente de todo o banco (produtos, pedidos, chats, financeiro). Guarde em local seguro — contém dados de clientes.'),
        btn('⬇ Baixar backup (.sqlite)', 'sun', () => download('rep_backup', null, `forluna-backup-${todayStr()}.sqlite`))),
      h('div', { class: 'card' }, h('h3', {}, 'Auditoria (últimas 200 ações)'), log));
    const rows = await get('rep_audit');
    log.replaceChildren(tbl(['Quando', 'Usuário', 'Ação', 'Detalhe'], rows.map(r => h('tr', {}, h('td', { class: 'e-w' }, fmtDateTime(r.created_at)), h('td', {}, r.user), h('td', {}, h('span', { class: 'tag' }, r.action)), h('td', { class: 'small' }, r.detail))), 'Nenhuma ação registrada.'));
  } });
})();
