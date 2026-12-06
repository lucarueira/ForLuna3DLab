<?php
// Lucro & Precificacao: motor de calculo (custo por peca, preco minimo/sugerido por canal, painel de lucro).
// Usado por admin/erp.php (rotas prof_*). Requer inc/erp_schema.php (erp_q/erp_one/erp_get/erp_set vivem em erp.php/erp_schema.php).

function prof_n($v, float $min, float $max, float $def): float {
    if ($v === null || $v === '' || $v === false) return $def;
    $n = is_numeric($v) ? (float)$v : erp_num($v);
    return max($min, min($max, $n));
}

function prof_defaults(): array {
    $pix = prof_n(setting('pix_discount', '0'), 0, 60, 0);
    return [
        'fixed' => [
            ['name' => 'Aluguel / espaço', 'amount' => 0], ['name' => 'Internet e telefone', 'amount' => 100],
            ['name' => 'Depreciação das impressoras', 'amount' => 150], ['name' => 'Pró-labore (seu salário)', 'amount' => 0],
            ['name' => 'Software e assinaturas', 'amount' => 30], ['name' => 'Outros custos fixos', 'amount' => 0],
        ],
        'hours_month' => 200, 'watts' => 120, 'kwh_price' => 1.0, 'waste_pct' => 8, 'labor_hour' => 20, 'tax_pct' => 6,
        'packaging' => 2.0, 'ship_absorbed' => 0.0, 'margin_target' => 40,
        'channels' => [
            'site' => ['name' => 'Site / Pix', 'fee_pct' => $pix, 'fixed_fee' => 0.0],
            'mercadolivre' => ['name' => 'Mercado Livre', 'fee_pct' => 14.0, 'fixed_fee' => 6.25],
            'shopee' => ['name' => 'Shopee', 'fee_pct' => 20.0, 'fixed_fee' => 4.0],
            'amazon' => ['name' => 'Amazon', 'fee_pct' => 15.0, 'fixed_fee' => 0.0],
        ],
    ];
}

function prof_clean_cfg(array $in, array $base): array {
    $c = $base;
    foreach (['hours_month' => [1, 744], 'watts' => [0, 5000], 'kwh_price' => [0, 20], 'waste_pct' => [0, 100], 'labor_hour' => [0, 1000], 'tax_pct' => [0, 60],
              'packaging' => [0, 1000], 'ship_absorbed' => [0, 1000], 'margin_target' => [0, 90]] as $k => [$lo, $hi])
        if (array_key_exists($k, $in)) $c[$k] = prof_n($in[$k], $lo, $hi, (float)$base[$k]);
    if (isset($in['fixed']) && is_array($in['fixed'])) {
        $c['fixed'] = [];
        foreach (array_slice($in['fixed'], 0, 20) as $f) {
            $n = trim(mb_substr((string)($f['name'] ?? ''), 0, 40)); if ($n === '') continue;
            $c['fixed'][] = ['name' => $n, 'amount' => round(prof_n($f['amount'] ?? 0, 0, 1000000, 0), 2)];
        }
    }
    if (isset($in['channels']) && is_array($in['channels'])) {
        foreach ($c['channels'] as $k => $ch) {
            $x = $in['channels'][$k] ?? null; if (!is_array($x)) continue;
            $c['channels'][$k]['fee_pct'] = prof_n($x['fee_pct'] ?? null, 0, 60, (float)$ch['fee_pct']);
            $c['channels'][$k]['fixed_fee'] = prof_n($x['fixed_fee'] ?? null, 0, 200, (float)$ch['fixed_fee']);
        }
    }
    return $c;
}

function prof_cfg(): array {
    $base = prof_defaults(); $raw = json_decode(erp_get('prof_cfg', ''), true);
    $c = is_array($raw) ? prof_clean_cfg($raw, $base) : $base;
    $c['fixed_total'] = round(array_sum(array_column($c['fixed'], 'amount')), 2);
    $c['fixed_hour'] = $c['hours_month'] > 0 ? $c['fixed_total'] / $c['hours_month'] : 0;
    $c['energy_hour'] = $c['watts'] / 1000 * $c['kwh_price'];
    return $c;
}

// preco "psicologico": termina em ,90 mantendo >= preco calculado
function prof_nice(float $p): float {
    $n = ceil(round($p, 6)) - 0.10;
    return round($n >= $p - 1e-9 ? $n : $n + 1, 2);
}
function prof_ceil2(float $x): float { return ceil(round($x * 100, 6)) / 100; }

/** Calcula custos e precos por canal. $in: items[{supply_id,grams}], hours, post_min, packaging, extra, margin_pct, price */
function prof_calc(array $cfg, array $in): array {
    $raw = 0.0; $lines = [];
    foreach ((array)($in['items'] ?? []) as $it) {
        $s = erp_one('SELECT name,cost,roll_g FROM supplies WHERE id=?', [(int)($it['supply_id'] ?? 0)]); if (!$s) continue;
        $g = prof_n($it['grams'] ?? 0, 0, 100000, 0); $perG = $s['roll_g'] > 0 ? $s['cost'] / $s['roll_g'] : 0; $c = $g * $perG; $raw += $c;
        $lines[] = ['supply_id' => (int)$it['supply_id'], 'name' => $s['name'], 'grams' => $g, 'cost' => round($c, 2), 'cost_g' => round($perG, 4)];
    }
    $hours = prof_n($in['hours'] ?? 0, 0, 1000, 0); $post = prof_n($in['post_min'] ?? 0, 0, 10000, 0);
    $pack = prof_n($in['packaging'] ?? null, 0, 1000, (float)$cfg['packaging']); $extra = prof_n($in['extra'] ?? 0, 0, 100000, 0);
    $margin = prof_n($in['margin_pct'] ?? null, 0, 90, (float)$cfg['margin_target']);
    $w = $cfg['waste_pct'] / 100;
    $material = $raw * (1 + $w); $waste = $raw * $w;
    $energy = $hours * $cfg['energy_hour'] * (1 + $w);
    $fixedM = $hours * $cfg['fixed_hour']; $labor = $post / 60 * $cfg['labor_hour']; $ship = (float)$cfg['ship_absorbed'];
    $direct = $material + $energy + $labor + $pack + $extra;
    $varc = $direct + $ship; $cost = $varc + $fixedM;
    $price = isset($in['price']) && $in['price'] !== '' && $in['price'] !== null ? prof_n($in['price'], 0, 1000000, 0) : null;
    $tax = (float)$cfg['tax_pct']; $chs = [];
    foreach ($cfg['channels'] as $k => $ch) {
        $f = (float)$ch['fee_pct']; $F = (float)$ch['fixed_fee'];
        $dMin = 1 - ($f + $tax) / 100; $dSug = 1 - ($f + $tax + $margin) / 100;
        $row = ['key' => $k, 'name' => $ch['name'], 'fee_pct' => $f, 'fixed_fee' => $F, 'min_price' => null, 'suggested' => null, 'suggested_nice' => null, 'valid' => $dSug > 0.02];
        if ($dMin > 0.02) $row['min_price'] = prof_ceil2(($cost + $F) / $dMin);
        if ($dSug > 0.02) {
            $s = prof_ceil2(($cost + $F) / $dSug); $row['suggested'] = $s; $row['suggested_nice'] = prof_nice($s);
            $row['at_suggested'] = ['fee' => round($s * $f / 100 + $F, 2), 'tax' => round($s * $tax / 100, 2), 'profit' => round($s * $dMin - $F - $cost, 2)];
        }
        if ($price !== null && $price > 0) {
            $net = $price * $dMin - $F - $cost;
            $row['at_price'] = ['fee' => round($price * $f / 100 + $F, 2), 'tax' => round($price * $tax / 100, 2), 'profit' => round($net, 2), 'margin' => round($net / $price * 100, 1),
                'contribution' => round($price * $dMin - $F - $varc, 2), 'loss' => $net < -0.004];
        }
        $chs[] = $row;
    }
    return ['lines' => $lines, 'breakdown' => ['material_raw' => round($raw, 2), 'waste' => round($waste, 2), 'material' => round($material, 2), 'energy' => round($energy, 2), 'fixed_machine' => round($fixedM, 2),
        'labor' => round($labor, 2), 'packaging' => round($pack, 2), 'extra' => round($extra, 2), 'ship' => round($ship, 2)],
        'direct' => round($direct, 4), 'var_cost' => round($varc, 4), 'cost' => round($cost, 2), 'margin_pct' => $margin, 'tax_pct' => $tax, 'channels' => $chs,
        'params' => ['hours' => $hours, 'post_min' => $post, 'packaging' => $pack, 'extra' => $extra, 'margin_pct' => $margin]];
}

/** Ficha salva do produto: receita (insumos) + parametros. has=false quando nada foi configurado ainda. */
function prof_ficha(int $pid): array {
    $items = erp_q('SELECT supply_id, grams FROM recipes WHERE product_id=?', [$pid]);
    $pp = erp_one('SELECT * FROM product_prof WHERE product_id=?', [$pid]);
    $pc = $pp ? null : erp_one('SELECT * FROM product_cost WHERE product_id=?', [$pid]);
    $params = $pp ? ['hours' => (float)$pp['hours'], 'post_min' => (float)$pp['post_min'], 'packaging' => $pp['packaging'] === null ? null : (float)$pp['packaging'], 'extra' => (float)$pp['extra'], 'margin_pct' => $pp['margin_pct'] === null ? null : (float)$pp['margin_pct']]
        : ($pc ? ['hours' => (float)$pc['hours'], 'post_min' => 0, 'packaging' => (float)$pc['packaging'], 'extra' => (float)$pc['extra'], 'margin_pct' => (float)$pc['margin_pct'] ?: null]
        : ['hours' => 0, 'post_min' => 0, 'packaging' => null, 'extra' => 0, 'margin_pct' => null]);
    return ['items' => $items, 'params' => $params, 'has' => (bool)($items || $pp || $pc)];
}

function prof_status(array $site, float $target): string {
    if (!isset($site['at_price'])) return 'none';
    if ($site['at_price']['loss']) return 'loss';
    return $site['at_price']['margin'] < $target ? 'low' : 'ok';
}

function prof_products(array $cfg): array {
    $out = [];
    foreach (erp_q('SELECT id,name,price,active FROM products ORDER BY name') as $p) {
        $f = prof_ficha((int)$p['id']); $row = ['id' => (int)$p['id'], 'name' => $p['name'], 'price' => (float)$p['price'], 'active' => (int)$p['active'], 'has' => $f['has'] ? 1 : 0, 'status' => 'none'];
        if ($f['has']) {
            $r = prof_calc($cfg, $f['params'] + ['items' => $f['items'], 'price' => $p['price']]);
            $site = $r['channels'][0];
            $row = array_merge($row, ['cost' => $r['cost'], 'min_price' => $site['min_price'], 'suggested' => $site['suggested_nice'], 'profit' => $site['at_price']['profit'] ?? null, 'margin' => $site['at_price']['margin'] ?? null,
                'status' => prof_status($site, $r['margin_pct']), 'channels' => array_map(fn($c) => ['key' => $c['key'], 'name' => $c['name'], 'min_price' => $c['min_price'], 'margin' => $c['at_price']['margin'] ?? null, 'loss' => $c['at_price']['loss'] ?? false], $r['channels'])]);
            $row['loss_channels'] = array_values(array_map(fn($c) => $c['name'], array_filter($row['channels'], fn($c) => $c['loss'])));
        }
        $out[] = $row;
    }
    return $out;
}

/** Painel de lucro do periodo. $source: 'estimado' (custos fixos configurados, proporcionais) ou 'lancado' (despesas do financeiro). */
function prof_panel(array $cfg, string $from, string $to, string $source): array {
    $t0 = strtotime($from . ' 00:00:00'); $t1 = strtotime($to . ' 23:59:59');
    if ($t1 < $t0) [$t0, $t1] = [$t1, $t0];
    if ($t1 - $t0 > 731 * 86400) $t0 = $t1 - 731 * 86400;
    $from = date('Y-m-d', $t0); $to = date('Y-m-d', $t1);
    $ph = implode(',', array_fill(0, count(ERP_PAID), '?'));
    $orders = erp_q("SELECT * FROM orders WHERE created_at BETWEEN ? AND ? AND status IN ($ph) ORDER BY created_at", [$t0, $t1, ...ERP_PAID]);
    $unit = []; $tax = (float)$cfg['tax_pct'];
    $unitOf = function (int $pid) use (&$unit, $cfg) {
        if (!isset($unit[$pid])) { $f = $pid ? prof_ficha($pid) : ['has' => false]; $unit[$pid] = $f['has'] ? prof_calc($cfg, $f['params'] + ['items' => $f['items']])['direct'] : null; }
        return $unit[$pid];
    };
    $rItems = $rShip = $cmv = $fees = $taxes = $shipAbs = 0.0; $units = 0; $prod = []; $daily = []; $nofic = [];
    for ($t = $t0; $t <= $t1; $t += 86400) $daily[date('Y-m-d', $t)] = ['d' => date('Y-m-d', $t), 'revenue' => 0.0, 'profit' => 0.0];
    foreach ($orders as $o) {
        $ch = $cfg['channels'][$o['channel'] ?: 'site'] ?? $cfg['channels']['site']; $f = (float)$ch['fee_pct']; $F = (float)$ch['fixed_fee'];
        $oi = 0.0; $oc = 0.0; $ofee = 0.0;
        foreach (json_decode($o['items'] ?: '[]', true) ?: [] as $it) {
            $q = max(1, (int)($it['qty'] ?? 1)); $rev = (float)($it['price'] ?? 0) * $q; $pid = (int)($it['id'] ?? 0); $u = $unitOf($pid);
            $cost = ($u ?? 0) * $q; $fee = $rev * $f / 100 + $F * $q; $tx = $rev * $tax / 100;
            $oi += $rev; $oc += $cost; $ofee += $fee; $units += $q;
            $key = $pid ?: ('n:' . ($it['name'] ?? '?'));
            $prod[$key] ??= ['id' => $pid, 'name' => $it['name'] ?? '?', 'qty' => 0, 'revenue' => 0.0, 'cost' => 0.0, 'fees' => 0.0, 'tax' => 0.0, 'has_ficha' => $u !== null];
            $prod[$key]['qty'] += $q; $prod[$key]['revenue'] += $rev; $prod[$key]['cost'] += $cost; $prod[$key]['fees'] += $fee; $prod[$key]['tax'] += $tx;
            if ($u === null) $nofic[$it['name'] ?? '?'] = 1;
        }
        $os = (float)$o['shipping']; $otax = ($oi + $os) * $tax / 100; $oab = (float)$cfg['ship_absorbed'];
        $rItems += $oi; $rShip += $os; $cmv += $oc; $fees += $ofee; $taxes += $otax; $shipAbs += $oab;
        $dk = date('Y-m-d', (int)$o['created_at']);
        if (isset($daily[$dk])) { $daily[$dk]['revenue'] += $oi + $os; $daily[$dk]['profit'] += $oi + $os - $oc - $ofee - $otax - $oab; }
    }
    $revenue = $rItems + $rShip; $gross = $revenue - $cmv; $contrib = $gross - $fees - $taxes - $shipAbs;
    // custos fixos do periodo
    $fixedEst = 0.0;
    for ($t = $t0; $t <= $t1; $t += 86400) $fixedEst += $cfg['fixed_total'] / (int)date('t', $t);
    $launched = (float)erp_val("SELECT COALESCE(SUM(amount),0) FROM fin_entries WHERE type='despesa' AND paid=1 AND date BETWEEN ? AND ? AND lower(COALESCE(category,''))<>'insumos'", [$from, $to]);
    $fixedUsed = $source === 'lancado' ? $launched : $fixedEst; $net = $contrib - $fixedUsed;
    // ponto de equilibrio
    $be = ['fixed' => round($fixedUsed, 2), 'ratio' => null, 'revenue_needed' => null, 'missing_revenue' => null, 'units_needed' => null, 'missing_units' => null, 'avg_cm_unit' => null];
    if ($revenue > 0 && $units > 0 && $contrib > 0) {
        $ratio = $contrib / $revenue; $cmu = $contrib / $units;
        $be = ['fixed' => round($fixedUsed, 2), 'ratio' => round($ratio * 100, 1), 'revenue_needed' => round($fixedUsed / $ratio, 2), 'missing_revenue' => round(max(0, $fixedUsed / $ratio - $revenue), 2),
            'units_needed' => (int)ceil($fixedUsed / $cmu), 'missing_units' => max(0, (int)ceil($fixedUsed / $cmu) - $units), 'avg_cm_unit' => round($cmu, 2)];
    }
    foreach ($prod as &$p) { $p['profit'] = round($p['revenue'] - $p['cost'] - $p['fees'] - $p['tax'], 2); $p['margin'] = $p['revenue'] > 0 ? round($p['profit'] / $p['revenue'] * 100, 1) : 0;
        foreach (['revenue', 'cost', 'fees', 'tax'] as $k) $p[$k] = round($p[$k], 2); } unset($p);
    $plist = array_values($prod); usort($plist, fn($a, $b) => $b['profit'] <=> $a['profit']);
    return ['from' => $from, 'to' => $to, 'source' => $source, 'orders' => count($orders), 'units' => $units,
        'revenue_items' => round($rItems, 2), 'revenue_ship' => round($rShip, 2), 'revenue' => round($revenue, 2), 'cmv' => round($cmv, 2), 'gross' => round($gross, 2),
        'fees' => round($fees, 2), 'taxes' => round($taxes, 2), 'ship_absorbed' => round($shipAbs, 2), 'contribution' => round($contrib, 2),
        'fixed_estimated' => round($fixedEst, 2), 'launched' => round($launched, 2), 'fixed_used' => round($fixedUsed, 2), 'net' => round($net, 2), 'net_margin' => $revenue > 0 ? round($net / $revenue * 100, 1) : null,
        'breakeven' => $be, 'products' => array_slice($plist, 0, 15), 'losers' => array_values(array_filter($plist, fn($p) => $p['profit'] < 0)),
        'without_ficha' => array_keys($nofic), 'daily' => array_values(array_map(fn($d) => ['d' => $d['d'], 'revenue' => round($d['revenue'], 2), 'profit' => round($d['profit'], 2)], $daily))];
}
