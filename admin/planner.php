<?php
// Planner do admin: afazeres (com repeticao), fila de impressoes, metas e series de progresso diario.
// Incluido pelo `default:` de admin/api.php (sessao + CSRF ja validados). Rotas plan_*.
if (!defined('ROOT')) { http_response_code(404); exit; }

const PL_PRIO = ['alta', 'media', 'baixa'];
const PL_STATUS = ['fila', 'imprimindo', 'concluida', 'falhou'];
const PL_REPEAT = ['', 'diaria', 'semanal', 'dias'];
const PL_DEFAULTS = ['tasks_day' => 5, 'prints_day' => 2, 'hours_day' => 8, 'capacity_h' => 16, 'hit_pct' => 80, 'prints_week' => 10];
const PL_ROUTES = ['plan_day', 'plan_week', 'plan_progress', 'plan_task_save', 'plan_task_toggle', 'plan_task_move', 'plan_task_delete',
    'plan_print_save', 'plan_print_status', 'plan_print_move', 'plan_print_delete', 'plan_goals_get', 'plan_goals_save'];

// feed privado de fotos dos projetos (aba "Feed" do Planner): rotas feed_* em feed.php
if (is_file(__DIR__ . '/feed.php')) require __DIR__ . '/feed.php';

if (!in_array($a, PL_ROUTES, true)) return;

function pl_migrate(): void {
    db()->exec("
    CREATE TABLE IF NOT EXISTS plan_tasks(id INTEGER PRIMARY KEY, title TEXT, notes TEXT DEFAULT '', date TEXT, prio TEXT DEFAULT 'media', cat TEXT DEFAULT '',
        est_min INTEGER DEFAULT 0, repeat TEXT DEFAULT '', repeat_days TEXT DEFAULT '', done_at INTEGER, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS plan_done(task_id INTEGER, date TEXT, done_at INTEGER, PRIMARY KEY(task_id, date));
    CREATE TABLE IF NOT EXISTS plan_prints(id INTEGER PRIMARY KEY, name TEXT, model_id INTEGER, product_id INTEGER, order_code TEXT DEFAULT '', qty INTEGER DEFAULT 1,
        material TEXT DEFAULT 'PLA', color TEXT DEFAULT '', est_h REAL DEFAULT 0, weight_g REAL DEFAULT 0, status TEXT DEFAULT 'fila', note TEXT DEFAULT '',
        date TEXT, printer TEXT DEFAULT 'A1 Mini', done_at INTEGER, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS plan_goals(k TEXT PRIMARY KEY, v REAL);
    CREATE INDEX IF NOT EXISTS idx_plan_tasks_date ON plan_tasks(date);
    CREATE INDEX IF NOT EXISTS idx_plan_prints_date ON plan_prints(date);");
}

function pl_audit(string $action, string $detail): void {
    try {
        $f = dirname(__DIR__) . '/inc/erp_schema.php';
        if (!function_exists('erp_audit') && is_file($f)) { require_once $f; if (function_exists('erp_migrate')) erp_migrate(); }
        if (function_exists('erp_audit')) erp_audit($action, $detail);
    } catch (Throwable $e) { error_log('pl_audit: ' . $e->getMessage()); }
}

function pl_q(string $sql, array $p = []): array { $st = db()->prepare($sql); $st->execute($p); return $st->fetchAll(); }
function pl_one(string $sql, array $p = []): ?array { $st = db()->prepare($sql); $st->execute($p); return $st->fetch() ?: null; }
function pl_today(): string { return date('Y-m-d'); }
function pl_date($s, string $def): string {
    if (is_string($s) && preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $s, $m) && checkdate((int)$m[2], (int)$m[3], (int)$m[1])) return $s;
    return $def;
}
function pl_add(string $d, int $n): string { return (new DateTime($d))->modify(($n >= 0 ? '+' : '') . $n . ' day')->format('Y-m-d'); }
function pl_monday(string $d): string { $w = (int)(new DateTime($d))->format('N'); return pl_add($d, 1 - $w); }
function pl_num($v, float $min, float $max, float $def = 0): float { return is_numeric($v) ? max($min, min($max, (float)$v)) : $def; }
function pl_str($v, int $max): string { return mb_substr(trim(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', (string)$v)), 0, $max); }
function pl_day_of(?int $ts): ?string { return $ts ? date('Y-m-d', $ts) : null; }

function pl_goals(): array {
    $g = PL_DEFAULTS;
    foreach (pl_q('SELECT k,v FROM plan_goals') as $r) if (array_key_exists($r['k'], $g)) $g[$r['k']] = (float)$r['v'];
    return $g;
}

/** Dias da semana (ISO 1=seg..7=dom) de uma tarefa repetida. */
function pl_days(array $t): array {
    if ($t['repeat'] === 'diaria') return [1, 2, 3, 4, 5, 6, 7];
    if ($t['repeat'] === 'semanal') return [(int)(new DateTime($t['date']))->format('N')];
    $o = [];
    foreach (explode(',', (string)$t['repeat_days']) as $x) { $x = (int)$x; if ($x >= 1 && $x <= 7) $o[$x] = $x; }
    return array_values($o);
}
function pl_applies(array $t, string $d): bool {
    if ($t['repeat'] === '') return $t['date'] === $d;
    if ($t['date'] > $d) return false;
    return in_array((int)(new DateTime($d))->format('N'), pl_days($t), true);
}

function pl_task_out(array $t, string $date, bool $done, ?int $doneAt, bool $overdue = false): array {
    return ['id' => (int)$t['id'], 'title' => $t['title'], 'notes' => $t['notes'], 'date' => $date, 'base_date' => $t['date'], 'prio' => $t['prio'], 'cat' => $t['cat'],
        'est_min' => (int)$t['est_min'], 'repeat' => $t['repeat'], 'repeat_days' => $t['repeat_days'], 'done' => $done, 'done_at' => $doneAt, 'overdue' => $overdue];
}
function pl_print_out(array $p): array {
    foreach (['id', 'qty', 'model_id', 'product_id', 'done_at'] as $k) $p[$k] = $p[$k] === null ? null : (int)$p[$k];
    $p['est_h'] = (float)$p['est_h']; $p['weight_g'] = (float)$p['weight_g'];
    return $p;
}

/** Instancias de afazeres de um dia (repetidas viram uma instancia por dia, sem duplicar). */
function pl_tasks_on(string $d): array {
    $out = [];
    foreach (pl_q("SELECT * FROM plan_tasks WHERE repeat='' AND date=? ORDER BY id", [$d]) as $t) $out[] = pl_task_out($t, $d, $t['done_at'] !== null, $t['done_at'] !== null ? (int)$t['done_at'] : null);
    $done = [];
    foreach (pl_q('SELECT task_id, done_at FROM plan_done WHERE date=?', [$d]) as $r) $done[(int)$r['task_id']] = (int)$r['done_at'];
    foreach (pl_q("SELECT * FROM plan_tasks WHERE repeat<>'' AND date<=? ORDER BY id", [$d]) as $t) if (pl_applies($t, $d)) {
        $id = (int)$t['id']; $out[] = pl_task_out($t, $d, isset($done[$id]), $done[$id] ?? null);
    }
    $rank = ['alta' => 0, 'media' => 1, 'baixa' => 2];
    usort($out, fn($a, $b) => [$a['done'], $rank[$a['prio']] ?? 1, $a['id']] <=> [$b['done'], $rank[$b['prio']] ?? 1, $b['id']]);
    return $out;
}

/** Serie diaria [from..to] com contagens, % da meta e flags. */
function pl_series(string $from, string $to, array $g): array {
    $today = pl_today();
    $tasks = pl_q('SELECT * FROM plan_tasks LIMIT 5000');
    $planned = $plannedDone = $doneOn = [];
    $doneRows = [];
    foreach (pl_q('SELECT task_id,date FROM plan_done WHERE date BETWEEN ? AND ?', [$from, $to]) as $r) { $doneRows[$r['task_id'] . '|' . $r['date']] = 1; $doneOn[$r['date']] = ($doneOn[$r['date']] ?? 0) + 1; }
    $reps = [];
    foreach ($tasks as $t) {
        if ($t['repeat'] === '') {
            $d = $t['date'];
            if ($d >= $from && $d <= $to) { $planned[$d] = ($planned[$d] ?? 0) + 1; if ($t['done_at'] !== null) $plannedDone[$d] = ($plannedDone[$d] ?? 0) + 1; }
            if ($t['done_at'] !== null) { $dd = pl_day_of((int)$t['done_at']); if ($dd >= $from && $dd <= $to) $doneOn[$dd] = ($doneOn[$dd] ?? 0) + 1; }
        } else $reps[] = $t;
    }
    $pp = $pd = $hp = $hd = $pcs = $fails = [];
    foreach (pl_q('SELECT * FROM plan_prints LIMIT 20000') as $p) {
        $d = $p['date'];
        if ($d >= $from && $d <= $to) { $pp[$d] = ($pp[$d] ?? 0) + 1; if ($p['status'] !== 'falhou') $hp[$d] = ($hp[$d] ?? 0) + (float)$p['est_h']; if ($p['status'] === 'falhou') $fails[$d] = ($fails[$d] ?? 0) + 1; }
        if ($p['status'] === 'concluida') {
            $dd = pl_day_of($p['done_at'] !== null ? (int)$p['done_at'] : null) ?? $d;
            if ($dd >= $from && $dd <= $to) { $pd[$dd] = ($pd[$dd] ?? 0) + 1; $hd[$dd] = ($hd[$dd] ?? 0) + (float)$p['est_h']; $pcs[$dd] = ($pcs[$dd] ?? 0) + (int)$p['qty']; }
        }
    }
    $out = [];
    for ($d = $from; $d <= $to; $d = pl_add($d, 1)) {
        $tp = $planned[$d] ?? 0; $tpd = $plannedDone[$d] ?? 0;
        foreach ($reps as $t) if (pl_applies($t, $d)) { $tp++; if (isset($doneRows[$t['id'] . '|' . $d])) $tpd++; }
        $x = ['date' => $d, 'tasks_planned' => $tp, 'tasks_planned_done' => $tpd, 'tasks_done' => $doneOn[$d] ?? 0, 'prints_planned' => $pp[$d] ?? 0, 'prints_done' => $pd[$d] ?? 0,
            'prints_failed' => $fails[$d] ?? 0, 'hours_planned' => round($hp[$d] ?? 0, 2), 'hours_done' => round($hd[$d] ?? 0, 2), 'pieces_done' => $pcs[$d] ?? 0];
        $x['future'] = $d > $today;
        $x['neutral'] = $x['tasks_planned'] == 0 && $x['prints_planned'] == 0 && $x['tasks_done'] == 0 && $x['prints_done'] == 0;
        $x['pct'] = ($x['future'] || $x['neutral']) ? null : pl_pct($x, $g);
        $x['hit'] = $x['pct'] !== null && $x['pct'] >= $g['hit_pct'];
        $out[] = $x;
    }
    return $out;
}

/** % da meta diaria = media (so das metas > 0) de min(1, feito/meta) para afazeres, impressoes e horas. */
function pl_pct(array $x, array $g): ?float {
    $parts = [];
    if ($g['tasks_day'] > 0) $parts[] = min(1, $x['tasks_done'] / $g['tasks_day']);
    if ($g['prints_day'] > 0) $parts[] = min(1, $x['prints_done'] / $g['prints_day']);
    if ($g['hours_day'] > 0) $parts[] = min(1, $x['hours_done'] / $g['hours_day']);
    return $parts ? round(array_sum($parts) / count($parts) * 100, 1) : null;
}

function pl_mean(array $v): ?float { $v = array_values(array_filter($v, fn($x) => $x !== null)); return $v ? round(array_sum($v) / count($v), 1) : null; }

function pl_stats(array $s, array $g): array {
    $today = pl_today(); $n = count($s);
    $idx = []; foreach ($s as $i => $x) $idx[$x['date']] = $i;
    // sequencia: dias neutros nao quebram nem contam; "hoje" ainda em andamento nao quebra
    $cur = 0;
    for ($i = ($idx[$today] ?? $n - 1); $i >= 0; $i--) {
        $x = $s[$i];
        if ($x['future']) continue;
        if ($x['date'] === $today && !$x['hit']) continue;
        if ($x['neutral']) continue;
        if ($x['hit']) $cur++; else break;
    }
    $best = 0; $run = 0;
    foreach ($s as $x) {
        if ($x['future'] || $x['neutral'] || ($x['date'] === $today && !$x['hit'])) continue;
        if ($x['hit']) { $run++; $best = max($best, $run); } else $run = 0;
    }
    $ma = [];
    foreach ($s as $i => $x) { $win = array_slice($s, max(0, $i - 6), min(7, $i + 1)); $ma[] = pl_mean(array_column($win, 'pct')); }
    $mon = pl_monday($today); $pmon = pl_add($mon, -7);
    $wk = $pwk = [];
    foreach ($s as $x) {
        if ($x['future']) continue;
        if ($x['date'] >= $mon) $wk[] = $x['pct']; elseif ($x['date'] >= $pmon) $pwk[] = $x['pct'];
    }
    $l7 = $p7 = [];
    foreach ($s as $x) { if ($x['future']) continue; if ($x['date'] > pl_add($today, -7)) $l7[] = $x['pct']; elseif ($x['date'] > pl_add($today, -14)) $p7[] = $x['pct']; }
    $a = pl_mean($l7); $b = pl_mean($p7);
    $trend = ($a === null || $b === null) ? null : ($a - $b >= 3 ? 'up' : ($a - $b <= -3 ? 'down' : 'flat'));
    $ym = date('Y-m'); $mp = 0; $mh = 0.0; $mpcs = 0; $mf = 0; $tp = $tpd = 0;
    foreach ($s as $x) {
        if ($x['future']) continue;
        if (substr($x['date'], 0, 7) === $ym) { $mp += $x['prints_done']; $mh += $x['hours_done']; $mpcs += $x['pieces_done']; $mf += $x['prints_failed']; }
        if ($x['date'] > pl_add($today, -30)) { $tp += $x['tasks_planned']; $tpd += $x['tasks_planned_done']; }
    }
    $wp = 0; foreach ($s as $x) if (!$x['future'] && $x['date'] >= $mon) $wp += $x['prints_done'];
    return ['streak' => $cur, 'best_streak' => $best, 'ma7' => $ma, 'week_avg' => pl_mean($wk), 'prev_week_avg' => pl_mean($pwk), 'avg7' => $a, 'prev_avg7' => $b, 'trend' => $trend,
        'month_prints' => $mp, 'month_hours' => round($mh, 1), 'month_pieces' => $mpcs, 'month_failed' => $mf,
        'task_rate' => $tp ? round($tpd / $tp * 100) : null, 'week_prints' => $wp, 'week_prints_goal' => (int)$g['prints_week']];
}

function pl_day_summary(string $d, array $g): array {
    $s = pl_series($d, $d, $g)[0];
    $s['capacity_h'] = (float)$g['capacity_h'];
    $s['overload'] = $g['capacity_h'] > 0 && $s['hours_planned'] > $g['capacity_h'];
    return $s;
}

pl_migrate();

switch ($a) {
case 'plan_day':
    $d = pl_date($_GET['date'] ?? null, pl_today()); $g = pl_goals(); $today = pl_today();
    $over = [];
    if ($d === $today) foreach (pl_q("SELECT * FROM plan_tasks WHERE repeat='' AND date<? AND done_at IS NULL ORDER BY date DESC, id LIMIT 100", [$today]) as $t) $over[] = pl_task_out($t, $t['date'], false, null, true);
    $prints = array_map('pl_print_out', pl_q("SELECT * FROM plan_prints WHERE date=? ORDER BY CASE status WHEN 'imprimindo' THEN 0 WHEN 'fila' THEN 1 WHEN 'concluida' THEN 2 ELSE 3 END, id", [$d]));
    $sug = [];
    foreach (pl_q("SELECT code,name,items FROM orders WHERE status IN ('pago','producao') AND code NOT IN (SELECT order_code FROM plan_prints WHERE order_code<>'') ORDER BY id DESC LIMIT 8") as $o) {
        $it = json_decode($o['items'] ?: '[]', true) ?: [];
        $sug[] = ['code' => $o['code'], 'customer' => $o['name'], 'name' => $it[0]['name'] ?? 'Pedido ' . $o['code'], 'qty' => array_sum(array_map(fn($i) => (int)($i['qty'] ?? 1), $it)) ?: 1];
    }
    out(['date' => $d, 'today' => $today, 'tasks' => pl_tasks_on($d), 'overdue' => $over, 'prints' => $prints, 'summary' => pl_day_summary($d, $g), 'goals' => $g, 'suggestions' => $sug]);

case 'plan_week':
    $start = pl_monday(pl_date($_GET['start'] ?? null, pl_today())); $g = pl_goals(); $days = [];
    $series = pl_series($start, pl_add($start, 6), $g);
    foreach ($series as $i => $sm) {
        $d = $sm['date'];
        $days[] = ['date' => $d, 'summary' => $sm, 'tasks' => pl_tasks_on($d),
            'prints' => array_map('pl_print_out', pl_q("SELECT * FROM plan_prints WHERE date=? ORDER BY id", [$d]))];
    }
    out(['start' => $start, 'today' => pl_today(), 'days' => $days, 'goals' => $g]);

case 'plan_progress':
    $g = pl_goals(); $today = pl_today();
    $s = pl_series(pl_add($today, -364), $today, $g);
    $stats = pl_stats($s, $g);
    $n = max(7, min(120, (int)($_GET['days'] ?? 120)));
    $off = count($s) - $n;
    $stats['ma7'] = array_slice($stats['ma7'], $off);
    out(['goals' => $g, 'today' => $today, 'series' => array_slice($s, $off), 'stats' => $stats]);

// ---------- afazeres ----------
case 'plan_task_save':
    $d = input(); $id = (int)($d['id'] ?? 0);
    $title = pl_str($d['title'] ?? '', 120); if ($title === '') fail('Informe o titulo do afazer');
    $prio = in_array($d['prio'] ?? '', PL_PRIO, true) ? $d['prio'] : 'media';
    $rep = in_array($d['repeat'] ?? '', PL_REPEAT, true) ? (string)($d['repeat'] ?? '') : '';
    $days = [];
    foreach (explode(',', (string)($d['repeat_days'] ?? '')) as $x) { $x = (int)$x; if ($x >= 1 && $x <= 7) $days[$x] = $x; }
    if ($rep === 'dias' && !$days) fail('Escolha ao menos um dia da semana');
    $v = [$title, pl_str($d['notes'] ?? '', 1000), pl_date($d['date'] ?? null, pl_today()), $prio, pl_str($d['cat'] ?? '', 40), (int)pl_num($d['est_min'] ?? 0, 0, 1440),
        $rep, $rep === 'dias' ? implode(',', $days) : ''];
    if ($id) {
        if (!pl_one('SELECT 1 FROM plan_tasks WHERE id=?', [$id])) fail('Afazer nao encontrado', 404);
        db()->prepare('UPDATE plan_tasks SET title=?,notes=?,date=?,prio=?,cat=?,est_min=?,repeat=?,repeat_days=? WHERE id=?')->execute([...$v, $id]);
    } else {
        db()->prepare('INSERT INTO plan_tasks(title,notes,date,prio,cat,est_min,repeat,repeat_days,created_at) VALUES(?,?,?,?,?,?,?,?,?)')->execute([...$v, time()]);
        $id = (int)db()->lastInsertId();
    }
    pl_audit('plan_task_save', $title); out(['id' => $id]);

case 'plan_task_toggle':
    $d = input(); $id = (int)($d['id'] ?? 0); $day = pl_date($d['date'] ?? null, pl_today()); $done = !empty($d['done']);
    $t = pl_one('SELECT * FROM plan_tasks WHERE id=?', [$id]) ?: fail('Afazer nao encontrado', 404);
    if ($t['repeat'] === '') db()->prepare('UPDATE plan_tasks SET done_at=? WHERE id=?')->execute([$done ? time() : null, $id]);
    else {
        if (!pl_applies($t, $day)) fail('Esse afazer nao acontece nesse dia');
        if ($done) db()->prepare('INSERT OR REPLACE INTO plan_done(task_id,date,done_at) VALUES(?,?,?)')->execute([$id, $day, time()]);
        else db()->prepare('DELETE FROM plan_done WHERE task_id=? AND date=?')->execute([$id, $day]);
    }
    out(['ok' => 1]);

case 'plan_task_move':
    $d = input(); $id = (int)($d['id'] ?? 0);
    $t = pl_one('SELECT * FROM plan_tasks WHERE id=?', [$id]) ?: fail('Afazer nao encontrado', 404);
    if ($t['repeat'] !== '') fail('Afazeres repetidos nao podem ser movidos: edite a data de inicio.');
    db()->prepare('UPDATE plan_tasks SET date=? WHERE id=?')->execute([pl_date($d['date'] ?? null, pl_today()), $id]); out(['ok' => 1]);

case 'plan_task_delete':
    $id = (int)(input()['id'] ?? 0);
    db()->prepare('DELETE FROM plan_done WHERE task_id=?')->execute([$id]);
    db()->prepare('DELETE FROM plan_tasks WHERE id=?')->execute([$id]);
    pl_audit('plan_task_delete', (string)$id); out(['ok' => 1]);

// ---------- fila de impressoes ----------
case 'plan_print_save':
    $d = input(); $id = (int)($d['id'] ?? 0);
    $name = pl_str($d['name'] ?? '', 120); if ($name === '') fail('Informe o nome da peca');
    $status = in_array($d['status'] ?? '', PL_STATUS, true) ? $d['status'] : 'fila';
    $oc = preg_replace('/[^A-Za-z0-9\-]/', '', pl_str($d['order_code'] ?? '', 20));
    $mid = (int)($d['model_id'] ?? 0) ?: null; $pid = (int)($d['product_id'] ?? 0) ?: null;
    $v = [$name, $mid, $pid, $oc, (int)pl_num($d['qty'] ?? 1, 1, 999, 1), pl_str($d['material'] ?? 'PLA', 20) ?: 'PLA', pl_str($d['color'] ?? '', 30),
        round(pl_num($d['est_h'] ?? 0, 0, 500), 2), round(pl_num($d['weight_g'] ?? 0, 0, 100000), 1), $status, pl_str($d['note'] ?? '', 300),
        pl_date($d['date'] ?? null, pl_today()), pl_str($d['printer'] ?? '', 40) ?: 'A1 Mini'];
    if ($id) {
        $old = pl_one('SELECT * FROM plan_prints WHERE id=?', [$id]) ?: fail('Impressao nao encontrada', 404);
        $doneAt = $status === 'concluida' ? ($old['done_at'] ?? time()) : null;
        db()->prepare('UPDATE plan_prints SET name=?,model_id=?,product_id=?,order_code=?,qty=?,material=?,color=?,est_h=?,weight_g=?,status=?,note=?,date=?,printer=?,done_at=? WHERE id=?')->execute([...$v, $doneAt, $id]);
    } else {
        db()->prepare('INSERT INTO plan_prints(name,model_id,product_id,order_code,qty,material,color,est_h,weight_g,status,note,date,printer,done_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
            ->execute([...$v, $status === 'concluida' ? time() : null, time()]);
        $id = (int)db()->lastInsertId();
    }
    pl_audit('plan_print_save', $name); out(['id' => $id]);

case 'plan_print_status':
    $d = input(); $id = (int)($d['id'] ?? 0); $status = $d['status'] ?? '';
    if (!in_array($status, PL_STATUS, true)) fail('Status invalido');
    $old = pl_one('SELECT * FROM plan_prints WHERE id=?', [$id]) ?: fail('Impressao nao encontrada', 404);
    $note = isset($d['note']) ? pl_str($d['note'], 300) : $old['note'];
    db()->prepare('UPDATE plan_prints SET status=?, note=?, done_at=? WHERE id=?')->execute([$status, $note, $status === 'concluida' ? ($old['done_at'] ?? time()) : null, $id]);
    out(['ok' => 1]);

case 'plan_print_move':
    $d = input(); db()->prepare('UPDATE plan_prints SET date=? WHERE id=?')->execute([pl_date($d['date'] ?? null, pl_today()), (int)($d['id'] ?? 0)]); out(['ok' => 1]);

case 'plan_print_delete':
    db()->prepare('DELETE FROM plan_prints WHERE id=?')->execute([(int)(input()['id'] ?? 0)]); out(['ok' => 1]);

// ---------- metas ----------
case 'plan_goals_get': out(['goals' => pl_goals(), 'defaults' => PL_DEFAULTS]);
case 'plan_goals_save':
    $d = input(); $lim = ['tasks_day' => [0, 100], 'prints_day' => [0, 50], 'hours_day' => [0, 24], 'capacity_h' => [1, 24], 'hit_pct' => [10, 100], 'prints_week' => [0, 500]];
    $st = db()->prepare('INSERT INTO plan_goals(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v');
    foreach ($lim as $k => [$lo, $hi]) if (array_key_exists($k, $d)) $st->execute([$k, pl_num($d[$k], $lo, $hi, PL_DEFAULTS[$k])]);
    pl_audit('plan_goals_save', ''); out(['goals' => pl_goals()]);
}
