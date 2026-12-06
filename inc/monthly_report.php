<?php
// Relatorio mensal por e-mail (setting 'report_email', padrao lucas.arueira@forluna3dlab.com.br).
// Disparo: (1) cron/CLI:  php inc/monthly_report.php [AAAA-MM] [--force]   (2) automatico: monthly_report_maybe(), chamado nas
// requisicoes do site/admin — no ULTIMO DIA do mes a partir das 20h envia o fechamento do mes; nos dias 1-3 envia o mes anterior
// se ainda nao foi enviado. Cada mes e enviado UMA vez (marca em settings: report_sent_AAAA-MM).

if (!function_exists('erp_q')) { // helpers do ERP (iguais aos de admin/erp.php) para uso fora do painel
    function erp_q(string $sql, array $p = []): array { $st = db()->prepare($sql); $st->execute($p); return $st->fetchAll(); }
    function erp_one(string $sql, array $p = []): ?array { $st = db()->prepare($sql); $st->execute($p); return $st->fetch() ?: null; }
    function erp_val(string $sql, array $p = []) { $st = db()->prepare($sql); $st->execute($p); return $st->fetchColumn(); }
    function erp_date(?string $s, string $def): string { return ($s && preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $s, $m) && checkdate((int)$m[2], (int)$m[3], (int)$m[1])) ? $s : $def; }
}

function mr_load(): void {
    require_once __DIR__ . '/erp_schema.php';
    require_once __DIR__ . '/prof.php';
    require_once __DIR__ . '/fin.php';
    erp_migrate();
}

function mr_month_name(string $m): string {
    $n = ['01' => 'Janeiro', '02' => 'Fevereiro', '03' => 'Março', '04' => 'Abril', '05' => 'Maio', '06' => 'Junho', '07' => 'Julho', '08' => 'Agosto', '09' => 'Setembro', '10' => 'Outubro', '11' => 'Novembro', '12' => 'Dezembro'];
    return $n[substr($m, 5, 2)] . ' de ' . substr($m, 0, 4);
}
function mr_delta(?float $d): string { return $d === null ? '' : '  (' . ($d >= 0 ? '+' : '') . number_format($d, 1, ',', '.') . '% vs mês anterior)'; }

/** Monta o relatorio do mes AAAA-MM: [assunto, corpo]. */
function monthly_report_build(string $month): array {
    mr_load();
    $first = $month . '-01'; $last = date('Y-m-t', strtotime($first));
    $to = min($last, date('Y-m-d')); // mes em andamento: ate hoje
    $cur = fin_period($first, $to, 'estimado');
    [$pf, $pt] = fin_prev_range($cur['from'], $cur['to']); $prev = fin_period($pf, $pt, 'estimado');
    $a = fn(float $x) => fin_brl($x);
    $t0 = strtotime($first . ' 00:00:00'); $t1 = strtotime($to . ' 23:59:59');
    $L = [];
    $L[] = 'RELATÓRIO MENSAL — FOR LUNA 3D LAB';
    $L[] = mr_month_name($month) . ($to < $last ? '  (parcial, até ' . date('d/m', strtotime($to)) . ')' : '');
    $L[] = str_repeat('=', 46);
    $L[] = '';
    $L[] = 'RESUMO FINANCEIRO';
    $L[] = 'Venda total : ' . $a($cur['venda']) . mr_delta(fin_pct($cur['venda'], $prev['venda']));
    $L[] = 'Gasto total : ' . $a($cur['gasto']) . mr_delta(fin_pct($cur['gasto'], $prev['gasto']));
    $L[] = 'Lucro total : ' . $a($cur['lucro']) . ($cur['margem'] !== null ? '  — margem ' . number_format($cur['margem'], 1, ',', '.') . '%' : '') . mr_delta(fin_pct($cur['lucro'], $prev['lucro']));
    $L[] = 'Pedidos     : ' . $cur['orders'] . ' (' . $cur['units'] . ' peças)' . ($cur['orders'] > 0 ? '  — ticket médio ' . $a($cur['venda_pedidos'] / max(1, $cur['orders'])) : '');
    $L[] = '';
    $L[] = 'PARA ONDE FOI O DINHEIRO';
    foreach ($cur['composicao'] as $c) if ($c['v'] > 0) $L[] = ' - ' . $c['label'] . ': ' . $a($c['v']);
    if (!empty($cur['without_ficha'])) $L[] = '(!) Há produtos vendidos sem ficha de custo: o lucro pode estar acima do real.';

    // metas
    try {
        $g = fin_goal_calc($month, 'estimado');
        $L[] = ''; $L[] = 'METAS DO MÊS';
        if ($g['has_goal']) {
            if ($g['goal']['profit'] > 0) $L[] = 'Meta de lucro : ' . $a($g['goal']['profit']) . ' — atingido ' . $a($g['actual']['lucro']) . ' (' . number_format($g['actual']['lucro'] / $g['goal']['profit'] * 100, 0) . '%)';
            if ($g['goal']['sales'] > 0) $L[] = 'Meta de vendas: ' . $a($g['goal']['sales']) . ' — atingido ' . $a($g['actual']['venda']) . ' (' . number_format($g['actual']['venda'] / $g['goal']['sales'] * 100, 0) . '%)';
            if ($g['goal']['orders'] > 0) $L[] = 'Meta de pedidos: ' . $g['goal']['orders'] . ' — atingido ' . $g['actual']['orders'];
            if ($g['status']) $L[] = 'Situação: ' . $g['status'];
        } else $L[] = 'Nenhuma meta definida para este mês (defina em Financeiro > Metas).';
        if (!empty($g['breakeven'])) $L[] = 'Ponto de equilíbrio: ' . $a($g['breakeven']['revenue']) . ($g['breakeven']['reached'] ? ' (já atingido)' : ' (faltam ' . $a($g['breakeven']['missing']) . ')');
    } catch (Throwable $e) { error_log('mr goals: ' . $e->getMessage()); }

    // vendas por canal e top produtos
    $paid = "status IN ('pago','producao','enviado','entregue') AND created_at BETWEEN ? AND ?"; // mesma data-base do Financeiro/Lucro
    $ch = erp_q("SELECT COALESCE(NULLIF(channel,''),'site') c, COUNT(*) n, SUM(total+COALESCE(shipping,0)) v FROM orders WHERE $paid GROUP BY c ORDER BY v DESC", [$t0, $t1]);
    if ($ch) { $L[] = ''; $L[] = 'VENDAS POR CANAL'; foreach ($ch as $r) $L[] = ' - ' . $r['c'] . ': ' . $r['n'] . ' pedido(s), ' . $a((float)$r['v']); }
    $prod = [];
    foreach (erp_q("SELECT items FROM orders WHERE $paid", [$t0, $t1]) as $r)
        foreach (json_decode((string)$r['items'], true) ?: [] as $i) {
            $k = (string)($i['name'] ?? 'Item'); $prod[$k]['q'] = ($prod[$k]['q'] ?? 0) + (int)($i['qty'] ?? 1); $prod[$k]['v'] = ($prod[$k]['v'] ?? 0) + (float)($i['price'] ?? 0) * (int)($i['qty'] ?? 1);
        }
    uasort($prod, fn($x, $y) => $y['v'] <=> $x['v']);
    if ($prod) { $L[] = ''; $L[] = 'PRODUTOS MAIS VENDIDOS'; foreach (array_slice($prod, 0, 5, true) as $n => $p) $L[] = ' - ' . $n . ': ' . $p['q'] . ' un. = ' . $a($p['v']); }

    // despesas por categoria
    $dp = erp_q("SELECT COALESCE(NULLIF(category,''),'Sem categoria') c, SUM(amount) v FROM fin_entries WHERE type='despesa' AND date BETWEEN ? AND ? GROUP BY c ORDER BY v DESC", [$first, $to]);
    if ($dp) { $L[] = ''; $L[] = 'DESPESAS LANÇADAS POR CATEGORIA'; foreach ($dp as $r) $L[] = ' - ' . $r['c'] . ': ' . $a((float)$r['v']); }

    // atendimento
    $newChats = (int)erp_val('SELECT COUNT(*) FROM chats WHERE created_at BETWEEN ? AND ?', [$t0, $t1]);
    $L[] = ''; $L[] = 'ATENDIMENTO'; $L[] = 'Novas conversas no chat: ' . $newChats;

    // proximos 30 dias e estoque
    $due = erp_q("SELECT description, amount, COALESCE(due_date,date) d FROM fin_entries WHERE type='despesa' AND paid=0 AND COALESCE(due_date,date) BETWEEN ? AND ? ORDER BY d LIMIT 8", [date('Y-m-d'), date('Y-m-d', strtotime('+30 days'))]);
    if ($due) { $L[] = ''; $L[] = 'CONTAS A PAGAR NOS PRÓXIMOS 30 DIAS'; foreach ($due as $r) $L[] = ' - ' . date('d/m', strtotime($r['d'])) . '  ' . $r['description'] . ': ' . $a((float)$r['amount']); }
    $low = erp_q('SELECT name, qty_g FROM supplies WHERE min_g > 0 AND qty_g <= min_g');
    if ($low) { $L[] = ''; $L[] = 'ESTOQUE BAIXO'; foreach ($low as $r) $L[] = ' - ' . $r['name'] . ': ' . round((float)$r['qty_g']) . ' g'; }

    $base = rtrim(setting('site_url', 'https://forluna3dlab.com.br') ?: 'https://forluna3dlab.com.br', '/');
    $L[] = ''; $L[] = str_repeat('-', 46); $L[] = "Painel completo: $base/admin/";
    return ['Relatório mensal For Luna 3D Lab — ' . mr_month_name($month), implode("\n", $L) . "\n"];
}

/** Envia o relatorio (uma vez por mes, salvo $force). */
function monthly_report_send(string $month, bool $force = false): bool {
    $db = db(); $key = 'report_sent_' . $month;
    if ($force) $db->prepare('DELETE FROM settings WHERE k=?')->execute([$key]);
    $claim = $db->prepare('INSERT OR IGNORE INTO settings(k,v) VALUES(?,?)'); $claim->execute([$key, (string)time()]);
    if ($claim->rowCount() === 0) return false; // ja enviado (ou outro processo esta enviando)
    try {
        [$subject, $body] = monthly_report_build($month);
        $to = setting('report_email', 'lucas.arueira@forluna3dlab.com.br') ?: 'lucas.arueira@forluna3dlab.com.br';
        $ok = send_mail($to, $subject, $body);
    } catch (Throwable $e) { error_log('monthly_report: ' . $e); $ok = false; }
    if (!$ok) $db->prepare('DELETE FROM settings WHERE k=?')->execute([$key]); // tenta de novo na proxima oportunidade
    return $ok;
}

/** Mes (AAAA-MM) cujo relatorio deve sair agora, ou null. Funcao pura (testavel): ultimo dia do mes a partir das 20h => mes atual; dias 1-3 => mes anterior. */
function monthly_report_due(int $now): ?string {
    $isLast = date('Y-m-d', $now) === date('Y-m-t', $now);
    if ($isLast && (int)date('G', $now) >= 20) return date('Y-m', $now);
    if ((int)date('j', $now) <= 3) return date('Y-m', strtotime('first day of last month', $now));
    return null;
}

/** Decide se e hora de enviar; barato (1 consulta) e seguro para chamar em toda requisicao. */
function monthly_report_maybe(): void {
    // garante cedo (1o acesso a loja apos o deploy) as colunas do registro de vendas/estoque, antes de qualquer mudanca de status
    require_once __DIR__ . '/sales.php'; sale_schema();
    $now = time(); $month = monthly_report_due($now);
    if ($month === null) return;
    if (setting('report_sent_' . $month) !== '') return;
    // mes anterior sem nenhuma venda nem conversa (loja nova): nao envia relatorio vazio
    if ($month !== date('Y-m', $now)) {
        $a = strtotime($month . '-01 00:00:00'); $b = strtotime(date('Y-m-t', $a) . ' 23:59:59');
        $st = db()->prepare('SELECT (SELECT COUNT(*) FROM orders WHERE created_at BETWEEN ? AND ?) + (SELECT COUNT(*) FROM chats WHERE created_at BETWEEN ? AND ?)');
        $st->execute([$a, $b, $a, $b]);
        if ((int)$st->fetchColumn() === 0) { db()->prepare('INSERT OR IGNORE INTO settings(k,v) VALUES(?,?)')->execute(['report_sent_' . $month, 'skip']); return; }
    }
    register_shutdown_function(function () use ($month) {
        if (function_exists('fastcgi_finish_request')) @fastcgi_finish_request(); elseif (function_exists('litespeed_finish_request')) @litespeed_finish_request();
        try { monthly_report_send($month); } catch (Throwable $e) { error_log('monthly_report_maybe: ' . $e); }
    });
}

// uso por linha de comando (cron)
if (PHP_SAPI === 'cli' && realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    require_once __DIR__ . '/bootstrap.php';
    $force = in_array('--force', $argv, true);
    $month = null; foreach ($argv as $x) if (preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $x)) $month = $x;
    if ($month) { echo monthly_report_send($month, $force) ? "Relatório de $month enviado.\n" : "Nada enviado (já enviado ou falha).\n"; exit; }
    $month = $force ? date('Y-m') : monthly_report_due(time());
    if (!$month) { echo "Hoje não é fim de mês.\n"; exit; }
    echo monthly_report_send($month, $force) ? "Relatório de $month enviado.\n" : "Nada enviado (já enviado ou falha).\n";
}
