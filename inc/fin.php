<?php
// Financeiro: totais do periodo (venda, gasto, lucro) e metas mensais.
// Reutiliza prof_panel() (inc/prof.php) para os numeros baterem com "Lucro & Precificacao".
// Requer erp_q/erp_val/erp_one (admin/erp.php) e prof_cfg().

function fin_brl(float $v): string { return 'R$ ' . number_format($v, 2, ',', '.'); }
function fin_pct(float $cur, float $prev): ?float { return abs($prev) > 0.004 ? round(($cur - $prev) / abs($prev) * 100, 1) : null; }

/** Totais de um periodo. Pedidos pagos vem de prof_panel; receitas lancadas SEM pedido (balcao etc.) entram a parte, sem duplicar. */
function fin_period(string $from, string $to, string $source): array {
    $cfg = prof_cfg(); $p = prof_panel($cfg, $from, $to, $source);
    $from = $p['from']; $to = $p['to'];
    $extra = (float)erp_val("SELECT COALESCE(SUM(amount),0) FROM fin_entries WHERE type='receita' AND paid=1 AND order_id IS NULL AND date BETWEEN ? AND ?", [$from, $to]);
    $extraTax = $extra * (float)$cfg['tax_pct'] / 100;
    $byDay = [];
    foreach (erp_q("SELECT date, SUM(amount) a FROM fin_entries WHERE type='receita' AND paid=1 AND order_id IS NULL AND date BETWEEN ? AND ? GROUP BY date", [$from, $to]) as $r) $byDay[$r['date']] = (float)$r['a'];
    $daily = array_map(function ($d) use ($byDay, $cfg) {
        $x = $byDay[$d['d']] ?? 0.0;
        return ['d' => $d['d'], 'revenue' => round($d['revenue'] + $x, 2), 'profit' => round($d['profit'] + $x * (1 - (float)$cfg['tax_pct'] / 100), 2)];
    }, $p['daily']);
    $venda = $p['revenue'] + $extra; $taxes = $p['taxes'] + $extraTax;
    $contrib = $p['contribution'] + $extra - $extraTax;
    $gasto = $p['cmv'] + $p['fees'] + $taxes + $p['ship_absorbed'] + $p['fixed_used'];
    $lucro = $venda - $gasto;
    return [
        'from' => $from, 'to' => $to, 'source' => $source, 'orders' => $p['orders'], 'units' => $p['units'],
        'venda' => round($venda, 2), 'venda_pedidos' => round($p['revenue'], 2), 'venda_lancada' => round($extra, 2),
        'gasto' => round($gasto, 2), 'lucro' => round($lucro, 2), 'margem' => $venda > 0 ? round($lucro / $venda * 100, 1) : null,
        'contribution' => round($contrib, 2), 'contrib_ratio' => $venda > 0 ? $contrib / $venda : null, 'fixed_used' => $p['fixed_used'],
        'composicao' => [
            ['k' => 'cmv', 'label' => 'Material e produção (custo das peças)', 'v' => round($p['cmv'], 2)],
            ['k' => 'fees', 'label' => 'Taxas de plataforma/canal', 'v' => round($p['fees'], 2)],
            ['k' => 'taxes', 'label' => 'Impostos', 'v' => round($taxes, 2)],
            ['k' => 'ship', 'label' => 'Frete absorvido', 'v' => round($p['ship_absorbed'], 2)],
            ['k' => 'fixed', 'label' => $source === 'lancado' ? 'Despesas lançadas (sem insumos)' : 'Custos fixos (da configuração)', 'v' => round($p['fixed_used'], 2)],
        ],
        'without_ficha' => $p['without_ficha'], 'daily' => $daily,
    ];
}

/** Periodo imediatamente anterior, com a mesma duracao. */
function fin_prev_range(string $from, string $to): array {
    $days = (int)round((strtotime($to) - strtotime($from)) / 86400) + 1;
    $pt = date('Y-m-d', strtotime($from . ' -1 day')); $pf = date('Y-m-d', strtotime($pt . ' -' . ($days - 1) . ' day'));
    return [$pf, $pt];
}

function fin_goal_row(string $month): ?array {
    return erp_one('SELECT * FROM fin_goals WHERE month=?', [$month]);
}

/** Meta do mes (ou a ultima definida, herdada) + progresso, ritmo, projecao e acoes concretas. */
function fin_goal_calc(string $month, string $source): array {
    $cfg = prof_cfg(); $curM = date('Y-m');
    $first = $month . '-01'; $total = (int)date('t', strtotime($first)); $last = date('Y-m-t', strtotime($first));
    $row = fin_goal_row($month); $inherited = false;
    if (!$row) { $row = erp_one('SELECT * FROM fin_goals WHERE month<? ORDER BY month DESC LIMIT 1', [$month]); $inherited = (bool)$row; }
    $G = (float)($row['profit_goal'] ?? 0); $S = (float)($row['sales_goal'] ?? 0); $O = (int)($row['orders_goal'] ?? 0);
    $state = $month === $curM ? 'atual' : ($month > $curM ? 'futuro' : 'passado');
    $elapsed = $state === 'atual' ? (int)date('j') : ($state === 'passado' ? $total : 0);
    $left = $total - $elapsed; $upto = $state === 'atual' ? date('Y-m-d') : $last;
    $act = $state === 'futuro' ? null : fin_period($first, $upto, $source);
    $venda = $act['venda'] ?? 0.0; $lucro = $act['lucro'] ?? 0.0; $orders = (int)($act['orders'] ?? 0);

    // premissas reais (ou padrao, avisando) para traduzir a meta em pedidos
    $assumed = [];
    $ticket = $orders > 0 ? (float)$act['venda_pedidos'] / $orders : 0.0;
    if ($ticket <= 0) { $ticket = (float)erp_val('SELECT AVG(price) FROM products WHERE active=1 AND price>0'); $assumed[] = 'ticket'; if ($ticket <= 0) $ticket = 50.0; }
    $cm = $act && $act['contrib_ratio'] !== null && $act['contrib_ratio'] > 0 ? (float)$act['contrib_ratio'] : 0.0;
    if ($cm <= 0) { $cm = max(0.05, (float)$cfg['margin_target'] / 100); $assumed[] = 'margem'; }
    $cmOrder = $ticket * $cm;
    $fixedMonth = (float)$cfg['fixed_total'];
    if ($fixedMonth <= 0 && $act && $elapsed > 0) $fixedMonth = (float)$act['fixed_used'] / $elapsed * $total;
    $fixedLeft = $fixedMonth * $left / $total;

    $track = function (float $goal, float $now) use ($state, $elapsed, $total, $left) {
        if ($goal <= 0) return null;
        $pace = $elapsed > 0 ? $now / $elapsed : 0.0;
        $proj = $state === 'atual' ? $pace * $total : $now;
        $status = $now >= $goal ? 'ok' : ($state === 'passado' ? 'late' : ($state === 'futuro' ? 'idle' : ($proj >= $goal ? 'ok' : ($proj >= $goal * 0.8 ? 'warn' : 'late'))));
        $missing = max(0.0, $goal - $now);
        return ['goal' => round($goal, 2), 'now' => round($now, 2), 'pct' => round(min(100, max(0, $now / $goal * 100)), 1), 'missing' => round($missing, 2),
            'pace' => round($pace, 2), 'projection' => round($proj, 2), 'status' => $status,
            'per_day' => $left > 0 ? round($missing / $left, 2) : null, 'per_week' => $left > 0 ? round($missing / $left * 7, 2) : null];
    };
    $tp = $track($G, $lucro); $ts = $track($S, $venda); $to = $track((float)$O, (float)$orders);

    $actions = [];
    if ($tp && $state !== 'futuro') {
        if ($tp['status'] === 'ok' && $tp['missing'] <= 0) $actions[] = '🎉 Meta de lucro batida! Tudo que vender daqui para frente é bônus.';
        elseif ($left > 0 && $cmOrder > 0) {
            $need = $tp['missing'] + $fixedLeft; $n = (int)ceil($need / $cmOrder);
            $actions[] = 'Faltam ' . fin_brl($tp['missing']) . ' de lucro em ' . $left . ' dia(s)' . ($fixedLeft > 0.5 ? ' (mais ' . fin_brl($fixedLeft) . ' de custos fixos que ainda correm no mês)' : '') . '.';
            $actions[] = '≈ ' . $n . ' pedido(s) de ' . fin_brl($ticket) . ' com ' . round($cm * 100) . '% de margem de contribuição ≈ ' . number_format($n / $left, 1, ',', '.') . ' pedido(s)/dia.';
        } elseif ($left <= 0) $actions[] = 'O mês acabou e a meta de lucro não foi batida (faltaram ' . fin_brl($tp['missing']) . ').';
    }
    if ($ts && $state !== 'futuro' && $ts['missing'] > 0 && $left > 0) $actions[] = 'Para a meta de vendas: ' . fin_brl($ts['missing']) . ' ≈ ' . (int)ceil($ts['missing'] / $ticket) . ' pedido(s) de ' . fin_brl($ticket) . '.';
    if ($to && $state !== 'futuro' && $to['missing'] > 0 && $left > 0) $actions[] = 'Para a meta de pedidos: faltam ' . (int)$to['missing'] . ' pedido(s) (' . number_format($to['missing'] / $left, 1, ',', '.') . '/dia).';
    if ($assumed) $actions[] = 'ℹ️ Ainda sem vendas suficientes no mês: usei ' . implode(' e ', array_map(fn($x) => $x === 'ticket' ? 'o preço médio dos produtos' : 'a margem alvo da configuração', $assumed)) . ' como estimativa.';

    // meta minima (ponto de equilibrio) e meta de vendas sugerida
    $sugG = null; $basis = '';
    if ($G <= 0) {
        $pf = date('Y-m-01', strtotime($first . ' -1 month')); $pa = fin_period($pf, date('Y-m-t', strtotime($pf)), $source);
        if ($pa['lucro'] > 0) { $sugG = ceil($pa['lucro'] * 1.1 / 10) * 10; $basis = 'o lucro do mês passado + 10%'; }
        else { $sugG = max(300.0, ceil($fixedMonth * 1.5 / 50) * 50); $basis = 'cerca de 1,5x seus custos fixos'; }
    }
    $be = $fixedMonth > 0 && $cm > 0 ? $fixedMonth / $cm : null;
    $suggest = $G > 0 && $cm > 0 ? ($G + $fixedMonth) / $cm : null;
    return [
        'month' => $month, 'state' => $state, 'days_total' => $total, 'days_elapsed' => $elapsed, 'days_left' => $left,
        'goal' => ['profit' => $G, 'sales' => $S, 'orders' => $O], 'inherited' => $inherited, 'has_goal' => $G > 0 || $S > 0 || $O > 0,
        'actual' => ['venda' => round($venda, 2), 'lucro' => round($lucro, 2), 'orders' => $orders],
        'profit' => $tp, 'sales' => $ts, 'ordersT' => $to,
        'ticket' => round($ticket, 2), 'contrib_pct' => round($cm * 100, 1), 'assumed' => $assumed,
        'fixed_month' => round($fixedMonth, 2),
        'breakeven' => $be === null ? null : ['revenue' => round($be, 2), 'missing' => round(max(0, $be - $venda), 2), 'reached' => $venda >= $be],
        'suggested_sales' => $suggest === null ? null : round($suggest, 2), 'suggested_profit_goal' => $sugG, 'suggested_basis' => $basis, 'actions' => $actions,
        'status' => ($tp ?? $ts ?? $to)['status'] ?? null,
    ];
}

/** Ultimas 6 metas de meses ja encerrados (batida ou nao). */
function fin_goal_history(string $source): array {
    $out = [];
    foreach (erp_q('SELECT * FROM fin_goals WHERE month<? ORDER BY month DESC LIMIT 6', [date('Y-m')]) as $g) {
        $first = $g['month'] . '-01'; $a = fin_period($first, date('Y-m-t', strtotime($first)), $source);
        $checks = [];
        if ($g['profit_goal'] > 0) $checks[] = $a['lucro'] >= $g['profit_goal'];
        if ($g['sales_goal'] > 0) $checks[] = $a['venda'] >= $g['sales_goal'];
        if ($g['orders_goal'] > 0) $checks[] = $a['orders'] >= $g['orders_goal'];
        $out[] = ['month' => $g['month'], 'profit_goal' => (float)$g['profit_goal'], 'sales_goal' => (float)$g['sales_goal'], 'orders_goal' => (int)$g['orders_goal'],
            'lucro' => $a['lucro'], 'venda' => $a['venda'], 'orders' => $a['orders'], 'hit' => $checks ? !in_array(false, $checks, true) : null];
    }
    return $out;
}
