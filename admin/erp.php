<?php
// Modulos ERP do painel: CRM, financeiro, relatorios, insumos, custos, expedicao, canais/marketplaces.
// Incluido pelo `default:` de admin/api.php (sessao + CSRF ja validados). Tambem pode ser chamado direto
// apenas para o callback OAuth do Mercado Livre (autenticado pelo parametro `state`).
if (!defined('ROOT')) {
    require dirname(__DIR__) . '/inc/bootstrap.php';
    $a = $_GET['a'] ?? ''; $db = db();
    define('ERP_DIRECT', true);
    if ($a !== 'chan_ml_callback') fail('Acesso direto nao permitido', 403);
}
require_once dirname(__DIR__) . '/inc/erp_schema.php';
require_once dirname(__DIR__) . '/inc/prof.php';
require_once dirname(__DIR__) . '/inc/fin.php';
erp_migrate();

// ================= helpers =================
function erp_q(string $sql, array $p = []): array { $st = db()->prepare($sql); $st->execute($p); return $st->fetchAll(); }
function erp_one(string $sql, array $p = []): ?array { $st = db()->prepare($sql); $st->execute($p); return $st->fetch() ?: null; }
function erp_val(string $sql, array $p = []) { $st = db()->prepare($sql); $st->execute($p); return $st->fetchColumn(); }
function erp_in(): array { return input(); }
function erp_date(?string $s, string $def): string { return ($s && preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $s, $m) && checkdate((int)$m[2], (int)$m[3], (int)$m[1])) ? $s : $def; }
function erp_ckey(string $name, string $phone, string $email): string {
    $d = preg_replace('/\D/', '', $phone);
    if (strlen($d) >= 8) return 'p' . substr($d, -11);
    if ($email !== '') return 'e' . strtolower(trim($email));
    return 'n' . strtolower(trim($name));
}
function erp_ord_out(array $o): array {
    $o['items'] = json_decode($o['items'] ?: '[]', true) ?: [];
    $o['total'] = (float)$o['total']; $o['shipping'] = (float)$o['shipping'];
    return $o;
}
function erp_csv_out(string $name, array $head, array $rows): never {
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . $name . '"');
    $f = fopen('php://output', 'w'); fwrite($f, "\xEF\xBB\xBF");
    fputcsv($f, $head, ';');
    foreach ($rows as $r) fputcsv($f, array_map(fn($x) => is_string($x) && preg_match('/^[=+\-@]/', $x) ? "'" . $x : $x, $r), ';');
    fclose($f); exit;
}
function erp_http(string $method, string $url, array $headers = [], $body = null): array {
    $hs = $headers; $payload = is_array($body) ? http_build_query($body) : $body;
    if (is_array($body)) $hs[] = 'Content-Type: application/x-www-form-urlencoded';
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => 1, CURLOPT_TIMEOUT => 25, CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $hs, CURLOPT_FOLLOWLOCATION => 0]);
        if ($payload !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
        $res = curl_exec($ch); $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE); $err = curl_error($ch); curl_close($ch);
        if ($res === false) return ['code' => 0, 'json' => null, 'error' => $err ?: 'falha de rede'];
    } else {
        $ctx = stream_context_create(['http' => ['method' => $method, 'header' => implode("\r\n", $hs), 'content' => $payload ?? '', 'timeout' => 25, 'ignore_errors' => true]]);
        $res = @file_get_contents($url, false, $ctx); $code = 0;
        foreach ($http_response_header ?? [] as $h) if (preg_match('#^HTTP/\S+ (\d+)#', $h, $m)) $code = (int)$m[1];
        if ($res === false) return ['code' => 0, 'json' => null, 'error' => 'falha de rede'];
    }
    return ['code' => $code, 'json' => json_decode($res, true), 'error' => ''];
}

// ---------- Mercado Livre ----------
function erp_ml_redirect(): string {
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
    $dir = rtrim(dirname($_SERVER['SCRIPT_NAME'] ?? '/admin/api.php'), '/');
    return ($https ? 'https' : 'http') . '://' . ($_SERVER['HTTP_HOST'] ?? 'localhost') . $dir . '/erp.php?a=chan_ml_callback';
}
function erp_ml_token_call(array $form): array {
    $r = erp_http('POST', 'https://api.mercadolibre.com/oauth/token', ['Accept: application/json'], $form);
    if ($r['code'] !== 200 || empty($r['json']['access_token'])) return ['error' => $r['json']['message'] ?? $r['json']['error'] ?? $r['error'] ?? 'erro ao autenticar'];
    $j = $r['json'];
    erp_set('ml_access_token', $j['access_token']); erp_set('ml_refresh_token', $j['refresh_token'] ?? '');
    erp_set('ml_user_id', (string)($j['user_id'] ?? erp_get('ml_user_id'))); erp_set('ml_expires_at', (string)(time() + (int)($j['expires_in'] ?? 21600) - 120));
    return ['ok' => 1];
}
function erp_ml_token(): ?string {
    if (erp_get('ml_access_token') === '') return null;
    if (time() >= (int)erp_get('ml_expires_at', '0')) {
        $r = erp_ml_token_call(['grant_type' => 'refresh_token', 'client_id' => erp_get('ml_client_id'), 'client_secret' => erp_get('ml_client_secret'), 'refresh_token' => erp_get('ml_refresh_token')]);
        if (isset($r['error'])) return null;
    }
    return erp_get('ml_access_token');
}
function erp_ml_status_map(string $s): string { return match ($s) { 'paid' => 'pago', 'cancelled', 'invalid' => 'cancelado', default => 'novo' }; }
// converte um pedido da API do ML + envio em linha para erp_order_upsert (testavel offline)
function erp_ml_map_order(array $o, ?array $ship): array {
    $b = $o['buyer'] ?? [];
    $name = trim(($b['first_name'] ?? '') . ' ' . ($b['last_name'] ?? '')) ?: ($b['nickname'] ?? 'Comprador ML');
    $items = [];
    foreach ($o['order_items'] ?? [] as $it) $items[] = ['id' => 0, 'name' => $it['item']['title'] ?? 'Item', 'sku' => $it['item']['seller_sku'] ?? ($it['item']['id'] ?? ''), 'price' => (float)($it['unit_price'] ?? 0), 'qty' => (int)($it['quantity'] ?? 1)];
    $ra = $ship['receiver_address'] ?? [];
    $rec = $ra ? ['name' => $ra['receiver_name'] ?? $name, 'phone' => $ra['receiver_phone'] ?? ($b['phone']['number'] ?? ''), 'doc' => '', 'street' => $ra['street_name'] ?? '', 'number' => (string)($ra['street_number'] ?? ''),
        'comp' => $ra['comment'] ?? '', 'district' => $ra['neighborhood']['name'] ?? '', 'city' => $ra['city']['name'] ?? '', 'state' => substr((string)($ra['state']['id'] ?? ''), -2), 'zip' => $ra['zip_code'] ?? ''] : null;
    return ['channel' => 'mercadolivre', 'external_id' => (string)$o['id'], 'name' => $rec['name'] ?? $name, 'phone' => $rec['phone'] ?? ($b['phone']['number'] ?? ''), 'email' => $b['email'] ?? '',
        'items' => $items, 'shipping' => (float)($ship['shipping_option']['cost'] ?? 0), 'status' => erp_ml_status_map((string)($o['status'] ?? '')),
        'date' => isset($o['date_created']) ? strtotime($o['date_created']) : time(), 'recipient' => $rec, 'tracking' => (string)($ship['tracking_number'] ?? ''), 'carrier' => $ship ? 'Mercado Envios' : ''];
}

// ---------- pedidos (manual / CSV / ML) ----------
function erp_channel_prefix(string $c): string { return ['mercadolivre' => 'ML', 'shopee' => 'SP', 'amazon' => 'AZ', 'manual' => 'MN', 'site' => 'FL'][$c] ?? 'XX'; }
function erp_find_product(string $channel, string $sku, string $name): int {
    if ($sku !== '') { $r = erp_val('SELECT product_id FROM sku_map WHERE channel=? AND sku=?', [$channel, $sku]); if ($r) return (int)$r; }
    if ($name !== '') { $r = erp_val('SELECT id FROM products WHERE lower(name)=lower(?)', [$name]); if ($r) return (int)$r; }
    return 0;
}
// cria ou atualiza (por channel+external_id) um pedido; retorna ['id'=>, 'created'=>bool]
function erp_order_upsert(array $d): array {
    $db = db(); $channel = $d['channel'] ?: 'manual'; $ext = (string)($d['external_id'] ?? '');
    $items = []; $total = 0.0;
    foreach ($d['items'] as $it) {
        $q = max(1, (int)($it['qty'] ?? 1)); $pr = round((float)($it['price'] ?? 0), 2);
        $pid = (int)($it['id'] ?? 0) ?: erp_find_product($channel, (string)($it['sku'] ?? ''), (string)($it['name'] ?? ''));
        $items[] = ['id' => $pid, 'name' => mb_substr((string)($it['name'] ?? '') ?: 'Item', 0, 140), 'sku' => (string)($it['sku'] ?? ''), 'price' => $pr, 'qty' => $q]; $total += $pr * $q;
    }
    if (!$items) throw new RuntimeException('Pedido sem itens');
    $rec = $d['recipient'] ?? null;
    $addr = trim((string)($d['address'] ?? '')); if ($addr === '' && $rec) $addr = erp_address_line($rec);
    $status = in_array($d['status'] ?? '', ['novo','aguardando','pago','producao','enviado','entregue','cancelado'], true) ? $d['status'] : 'novo';
    $ex = $ext !== '' ? erp_one('SELECT id,status FROM orders WHERE channel=? AND external_id=?', [$channel, $ext]) : null;
    if ($ex) {
        if ($ex['status'] !== $status && !in_array($ex['status'], ['enviado', 'entregue'], true)) {
            $db->prepare('UPDATE orders SET status=?, paid_at=COALESCE(paid_at, ?) WHERE id=?')->execute([$status, in_array($status, ERP_PAID, true) ? time() : null, $ex['id']]);
        }
        require_once ROOT . '/inc/sales.php'; sale_register((int)$ex['id']);
        return ['id' => (int)$ex['id'], 'created' => false];
    }
    $base = erp_channel_prefix($channel) . '-' . ($ext !== '' ? preg_replace('/[^A-Za-z0-9]/', '', $ext) : strtoupper(substr(bin2hex(random_bytes(3)), 0, 5)));
    $base = substr($base, 0, 30); $code = $base; $n = 1;
    while (erp_val('SELECT 1 FROM orders WHERE code=?', [$code])) $code = $base . '-' . (++$n);
    $db->prepare('INSERT INTO orders(code,chat_id,name,phone,email,address,items,total,shipping,status,notes,created_at,channel,external_id,ship_json,tracking,carrier,paid_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
       ->execute([$code, null, mb_substr((string)$d['name'], 0, 80), mb_substr((string)($d['phone'] ?? ''), 0, 30), mb_substr((string)($d['email'] ?? ''), 0, 120), mb_substr($addr, 0, 400),
            json_encode($items, JSON_UNESCAPED_UNICODE), $total, (float)($d['shipping'] ?? 0), $status, mb_substr((string)($d['notes'] ?? ''), 0, 600), (int)($d['date'] ?? time()), $channel, $ext !== '' ? $ext : null,
            $rec ? json_encode($rec, JSON_UNESCAPED_UNICODE) : '', (string)($d['tracking'] ?? ''), (string)($d['carrier'] ?? ''), in_array($status, ERP_PAID, true) ? time() : null]);
    $newId = (int)$db->lastInsertId(); require_once ROOT . '/inc/sales.php'; sale_register($newId);
    return ['id' => $newId, 'created' => true];
}

// ---------- CSV ----------
function erp_csv_parse(string $text): array {
    if (!mb_check_encoding($text, 'UTF-8')) $text = mb_convert_encoding($text, 'UTF-8', 'Windows-1252');
    $text = preg_replace('/^\xEF\xBB\xBF/', '', $text);
    $first = strtok($text, "\n") ?: '';
    $delim = substr_count($first, ';') > substr_count($first, ',') ? ';' : (substr_count($first, "\t") > substr_count($first, ',') ? "\t" : ',');
    $f = fopen('php://memory', 'w+'); fwrite($f, $text); rewind($f);
    $rows = [];
    while (($r = fgetcsv($f, 0, $delim, '"', '')) !== false) { if (count($r) === 1 && trim((string)$r[0]) === '') continue; $rows[] = $r; if (count($rows) > 5001) break; }
    fclose($f);
    return $rows;
}
function erp_norm(string $s): string { return trim(preg_replace('/[^a-z0-9]+/', ' ', strtolower(erp_ascii($s)))); }
function erp_csv_automap(array $head): array {
    $kw = [
        'external_id' => ['n de venda', 'numero da venda', 'numero do pedido', 'order id', 'id do pedido', 'amazon order id', 'order number', 'n pedido', 'pedido'],
        'date' => ['data da venda', 'data de criacao do pedido', 'purchase date', 'data do pedido', 'data'],
        'status' => ['status do pedido', 'order status', 'descricao do status', 'estado', 'status'],
        'name' => ['nome do destinatario', 'recipient name', 'buyer name', 'comprador', 'destinatario', 'cliente', 'nome'],
        'phone' => ['telefone', 'phone', 'celular', 'buyer phone'],
        'email' => ['buyer email', 'e mail', 'email'],
        'item_name' => ['titulo do anuncio', 'nome do produto', 'product name', 'produto', 'titulo', 'item'],
        'sku' => ['numero de referencia sku', 'sku', 'referencia'],
        'qty' => ['unidades', 'quantidade', 'quantity', 'qtd'],
        'price' => ['preco acordado', 'preco unitario', 'preco original', 'preco'],
        'line_total' => ['receita por produtos', 'item price', 'subtotal do produto', 'valor do item'],
        'total' => ['total brl', 'valor total', 'total'],
        'shipping' => ['receita por envio', 'shipping price', 'frete'],
        'address' => ['endereco de entrega', 'endereco completo', 'endereco'],
        'street' => ['ship address 1', 'rua', 'logradouro'], 'number' => ['numero da casa', 'numero'], 'district' => ['bairro', 'ship address 2'],
        'city' => ['ship city', 'cidade', 'municipio'], 'state' => ['ship state', 'uf', 'estado de entrega'], 'zip' => ['ship postal code', 'cep', 'codigo postal'],
        'tracking' => ['numero de rastreamento', 'tracking number', 'rastreio', 'rastreamento'],
    ];
    $map = []; $used = [];
    $norm = array_map('erp_norm', $head);
    foreach ($kw as $field => $words) {
        foreach ($words as $w) {
            foreach ($norm as $i => $h) if (!isset($used[$i]) && $h !== '' && ($h === $w || str_contains($h, $w))) { $map[$field] = $i; $used[$i] = 1; continue 3; }
        }
    }
    return $map;
}
function erp_status_text(string $s): string {
    $s = erp_norm($s);
    if (preg_match('/cancel/', $s)) return 'cancelado';
    if (preg_match('/entreg|deliver|complet|conclu/', $s)) return 'entregue';
    if (preg_match('/unship|a enviar|to ship|ready|pront|pago|paid|aprovad/', $s)) return 'pago';
    if (preg_match('/envia|ship|transit|caminho/', $s)) return 'enviado';
    return 'novo';
}

// ================= rotas =================
switch ($a) {

// ---------- CRM ----------
case 'crm_list':
case 'crm_get':
    $key = (string)($_GET['key'] ?? ''); $map = [];
    $touch = function (string $k, string $name, string $phone, string $email, int $t) use (&$map) {
        $m = &$map[$k]; $m = $m ?? ['key' => $k, 'name' => '', 'phone' => '', 'email' => '', 'orders' => 0, 'spent' => 0.0, 'last' => 0, 'chats' => 0, 'tags' => ''];
        if ($name !== '' && mb_strlen($name) >= mb_strlen($m['name'])) $m['name'] = $name;
        if ($phone !== '') $m['phone'] = $phone; if ($email !== '') $m['email'] = $email; $m['last'] = max($m['last'], $t);
        return $k;
    };
    $ords = []; $chats = [];
    foreach (erp_q('SELECT * FROM orders ORDER BY id DESC') as $o) {
        $k = erp_ckey($o['name'], (string)$o['phone'], (string)$o['email']); if ($key !== '' && $k !== $key) continue;
        $touch($k, $o['name'], (string)$o['phone'], (string)$o['email'], (int)$o['created_at']);
        $map[$k]['orders']++; if (in_array($o['status'], ERP_PAID, true)) $map[$k]['spent'] += $o['total'] + $o['shipping'];
        $ords[] = erp_ord_out($o);
    }
    foreach (erp_q('SELECT id,name,phone,last_at,closed FROM chats') as $c) {
        $k = erp_ckey((string)$c['name'], (string)$c['phone'], ''); if ($key !== '' && $k !== $key) continue;
        $touch($k, (string)$c['name'], (string)$c['phone'], '', (int)$c['last_at']); $map[$k]['chats']++; $chats[] = $c;
    }
    foreach (erp_q('SELECT * FROM crm_meta') as $m) if (isset($map[$m['ckey']])) { $map[$m['ckey']]['tags'] = $m['tags']; if ($m['email'] !== '') $map[$m['ckey']]['email'] = $m['email']; }
    foreach ($map as &$m) $m['spent'] = round($m['spent'], 2); unset($m);
    if ($a === 'crm_list') { usort($map, fn($x, $y) => $y['last'] <=> $x['last']); out(array_values($map)); }
    if (!isset($map[$key])) fail('Cliente nao encontrado', 404);
    out(['customer' => $map[$key], 'orders' => $ords, 'chats' => $chats, 'notes' => erp_q('SELECT * FROM crm_notes WHERE ckey=? ORDER BY id DESC', [$key])]);

case 'crm_save':
    $d = erp_in(); $k = (string)($d['key'] ?? ''); if ($k === '') fail('Cliente invalido');
    $tags = implode(',', array_filter(array_map('trim', explode(',', (string)($d['tags'] ?? '')))));
    db()->prepare('INSERT INTO crm_meta(ckey,tags,email) VALUES(?,?,?) ON CONFLICT(ckey) DO UPDATE SET tags=excluded.tags, email=excluded.email')->execute([$k, mb_substr($tags, 0, 200), mb_substr((string)($d['email'] ?? ''), 0, 120)]);
    erp_audit('crm_save', $k); out(['ok' => 1]);
case 'crm_note_add':
    $d = erp_in(); $n = trim((string)($d['note'] ?? '')); if ($n === '' || ($d['key'] ?? '') === '') fail('Nota vazia');
    db()->prepare('INSERT INTO crm_notes(ckey,note,created_at) VALUES(?,?,?)')->execute([$d['key'], mb_substr($n, 0, 1000), time()]); out(['ok' => 1]);
case 'crm_note_delete':
    db()->prepare('DELETE FROM crm_notes WHERE id=?')->execute([(int)(erp_in()['id'] ?? 0)]); out(['ok' => 1]);

// ---------- Financeiro ----------
case 'fin_list':
    $from = erp_date($_GET['from'] ?? null, date('Y-m-01')); $to = erp_date($_GET['to'] ?? null, date('Y-m-t'));
    $w = ['e.date BETWEEN ? AND ?']; $p = [$from, $to];
    if (in_array($_GET['type'] ?? '', ['receita', 'despesa'], true)) { $w[] = 'e.type=?'; $p[] = $_GET['type']; }
    if (($_GET['status'] ?? '') === 'pago') $w[] = 'e.paid=1'; elseif (($_GET['status'] ?? '') === 'aberto') $w[] = 'e.paid=0';
    out(erp_q('SELECT e.*, o.code AS order_code FROM fin_entries e LEFT JOIN orders o ON o.id=e.order_id WHERE ' . implode(' AND ', $w) . ' ORDER BY e.date DESC, e.id DESC LIMIT 1000', $p));

case 'fin_save':
    $d = erp_in(); $type = $d['type'] ?? '';
    if (!in_array($type, ['receita', 'despesa'], true)) fail('Tipo invalido');
    $amount = round((float)($d['amount'] ?? 0), 2); if ($amount <= 0) fail('Informe um valor maior que zero');
    $date = erp_date($d['date'] ?? null, date('Y-m-d')); $due = ($d['due_date'] ?? '') !== '' ? erp_date($d['due_date'], $date) : null;
    $v = [$type, mb_substr((string)($d['category'] ?? ''), 0, 60), mb_substr((string)($d['description'] ?? ''), 0, 200), $amount, $date, $due, !empty($d['paid']) ? 1 : 0,
        mb_substr((string)($d['method'] ?? ''), 0, 30), ($d['order_id'] ?? '') ? (int)$d['order_id'] : null, ($d['recurring'] ?? '') === 'mensal' ? 'mensal' : ''];
    if (!empty($d['id'])) db()->prepare('UPDATE fin_entries SET type=?,category=?,description=?,amount=?,date=?,due_date=?,paid=?,method=?,order_id=?,recurring=? WHERE id=?')->execute([...$v, (int)$d['id']]);
    else {
        // compra parcelada: N lancamentos mensais (a 1a segue o "ja pago"; as demais ficam em aberto, com vencimento)
        $n = max(1, min(60, (int)($d['installments'] ?? 1)));
        $ins = db()->prepare('INSERT INTO fin_entries(type,category,description,amount,date,due_date,paid,method,order_id,recurring,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
        for ($i = 0; $i < $n; $i++) {
            $row = $v;
            if ($n > 1) {
                $dt = new DateTime($date); $day = (int)$dt->format('d'); $dt->setDate((int)$dt->format('Y'), (int)$dt->format('m'), 1)->modify("+$i month"); $dt->setDate((int)$dt->format('Y'), (int)$dt->format('m'), min($day, (int)$dt->format('t')));
                $row[2] = mb_substr(trim((string)($d['description'] ?? '')) . ' (' . ($i + 1) . '/' . $n . ')', 0, 200);
                $row[4] = $dt->format('Y-m-d'); $row[5] = $i ? $dt->format('Y-m-d') : $due; $row[6] = $i ? 0 : $v[6]; $row[9] = '';
            }
            $ins->execute([...$row, time()]);
        }
    }
    erp_audit('fin_save', "$type $amount " . ($d['description'] ?? '') . (!empty($n) && $n > 1 ? " ({$n}x)" : '')); out(['ok' => 1]);
case 'fin_delete':
    $id = (int)(erp_in()['id'] ?? 0); db()->prepare('DELETE FROM fin_entries WHERE id=?')->execute([$id]); erp_audit('fin_delete', (string)$id); out(['ok' => 1]);
case 'fin_toggle':
    $id = (int)(erp_in()['id'] ?? 0); db()->prepare('UPDATE fin_entries SET paid=1-paid WHERE id=?')->execute([$id]); erp_audit('fin_toggle', (string)$id); out(['ok' => 1]);

case 'fin_summary':
    $m = preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $_GET['month'] ?? '') ? $_GET['month'] : date('Y-m');
    $sum = fn($t, $paid, $extra = '', $p = []) => (float)erp_val("SELECT COALESCE(SUM(amount),0) FROM fin_entries WHERE type=? AND paid=? $extra", [$t, $paid, ...$p]);
    $rec = $sum('receita', 1, "AND substr(date,1,7)=?", [$m]); $des = $sum('despesa', 1, "AND substr(date,1,7)=?", [$m]);
    $today = date('Y-m-d');
    out(['month' => $m, 'receita' => $rec, 'despesa' => $des, 'saldo' => round($rec - $des, 2), 'a_receber' => $sum('receita', 0), 'a_pagar' => $sum('despesa', 0),
        'vencidos' => (int)erp_val("SELECT COUNT(*) FROM fin_entries WHERE paid=0 AND COALESCE(due_date,date)<?", [$today])]);

case 'fin_cashflow':
    $out = [];
    for ($i = 11; $i >= 0; $i--) {
        $m = date('Y-m', strtotime(date('Y-m-01') . " -$i month"));
        $g = fn($t, $paid) => (float)erp_val('SELECT COALESCE(SUM(amount),0) FROM fin_entries WHERE type=? AND paid=? AND substr(date,1,7)=?', [$t, $paid, $m]);
        $out[] = ['m' => $m, 'receita' => $g('receita', 1), 'despesa' => $g('despesa', 1), 'prev_receita' => $g('receita', 0), 'prev_despesa' => $g('despesa', 0)];
    }
    out($out);

case 'fin_totals': // venda, gasto e lucro do periodo (+ comparacao com o periodo anterior)
    $src = ($_GET['source'] ?? '') === 'lancado' ? 'lancado' : 'estimado'; $all = !empty($_GET['all']);
    if ($all) {
        $from = date('Y-m-d', (int)erp_val('SELECT COALESCE(MIN(created_at), ?) FROM orders', [time()]) ?: time());
        $md = (string)erp_val("SELECT MIN(date) FROM fin_entries"); if ($md && $md < $from) $from = $md;
        $to = date('Y-m-d');
    } else { $from = erp_date($_GET['from'] ?? null, date('Y-m-01')); $to = erp_date($_GET['to'] ?? null, date('Y-m-t')); }
    $cur = fin_period($from, $to, $src); $prev = null;
    if (!$all) {
        [$pf, $pt] = fin_prev_range($cur['from'], $cur['to']); $pp = fin_period($pf, $pt, $src);
        $prev = ['from' => $pp['from'], 'to' => $pp['to'], 'venda' => $pp['venda'], 'gasto' => $pp['gasto'], 'lucro' => $pp['lucro'],
            'd_venda' => fin_pct($cur['venda'], $pp['venda']), 'd_gasto' => fin_pct($cur['gasto'], $pp['gasto']), 'd_lucro' => fin_pct($cur['lucro'], $pp['lucro'])];
    }
    out(['cur' => $cur, 'prev' => $prev, 'source' => $src]);
case 'fin_goal': // meta do mes + progresso/projecao/acoes + historico
    $m = preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $_GET['month'] ?? '') ? $_GET['month'] : date('Y-m');
    $src = ($_GET['source'] ?? '') === 'lancado' ? 'lancado' : 'estimado';
    $r = fin_goal_calc($m, $src); $r['history'] = fin_goal_history($src); out($r);
case 'fin_goal_save':
    $d = erp_in(); $m = preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', (string)($d['month'] ?? '')) ? $d['month'] : date('Y-m');
    $g = prof_n($d['profit_goal'] ?? 0, 0, 100000000, 0); $s = prof_n($d['sales_goal'] ?? 0, 0, 100000000, 0); $o = (int)prof_n($d['orders_goal'] ?? 0, 0, 1000000, 0);
    db()->prepare('INSERT INTO fin_goals(month,profit_goal,sales_goal,orders_goal,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(month) DO UPDATE SET profit_goal=excluded.profit_goal, sales_goal=excluded.sales_goal, orders_goal=excluded.orders_goal, updated_at=excluded.updated_at')
        ->execute([$m, $g, $s, $o, time()]);
    erp_audit('fin_goal_save', "$m lucro=$g vendas=$s pedidos=$o"); out(['ok' => 1]);
case 'fin_sync': // lanca receita (idempotente) de pedidos pagos sem lancamento
    $n = 0; $ph = implode(',', array_fill(0, count(ERP_PAID), '?'));
    foreach (erp_q("SELECT * FROM orders WHERE status IN ($ph) AND id NOT IN (SELECT order_id FROM fin_entries WHERE order_id IS NOT NULL AND type='receita')", ERP_PAID) as $o) {
        db()->prepare("INSERT INTO fin_entries(type,category,description,amount,date,paid,method,order_id,created_at) VALUES('receita','Vendas',?,?,?,1,?,?,?)")
            ->execute(["Pedido {$o['code']} ({$o['channel']})", round($o['total'] + $o['shipping'], 2), date('Y-m-d', (int)$o['created_at']), $o['channel'] === 'site' ? 'pix' : (string)$o['channel'], $o['id'], time()]);
        db()->prepare('UPDATE orders SET paid_at=COALESCE(paid_at,?) WHERE id=?')->execute([time(), $o['id']]); $n++;
    }
    if ($n) erp_audit('fin_sync', "$n receita(s) de pedidos");
    out(['created' => $n]);

case 'fin_recurring':
    $n = 0; $cur = date('Y-m'); $today = (int)date('d');
    foreach (erp_q("SELECT * FROM fin_entries WHERE recurring='mensal' AND parent_id IS NULL AND substr(date,1,7)<?", [$cur]) as $e) {
        if (erp_val('SELECT 1 FROM fin_entries WHERE parent_id=? AND substr(date,1,7)=?', [$e['id'], $cur])) continue;
        $day = min((int)substr($e['date'], 8, 2), (int)date('t'));
        db()->prepare('INSERT INTO fin_entries(type,category,description,amount,date,due_date,paid,method,recurring,parent_id,created_at) VALUES(?,?,?,?,?,?,0,?,?,?,?)')
            ->execute([$e['type'], $e['category'], $e['description'], $e['amount'], sprintf('%s-%02d', $cur, $day), sprintf('%s-%02d', $cur, $day), $e['method'], '', $e['id'], time()]); $n++;
    }
    if ($n) erp_audit('fin_recurring', "$n lancamento(s)"); out(['created' => $n]);

// ---------- Relatorios ----------
case 'rep_sales':
    $from = erp_date($_GET['from'] ?? null, date('Y-m-d', strtotime('-29 day'))); $to = erp_date($_GET['to'] ?? null, date('Y-m-d'));
    $t0 = strtotime($from . ' 00:00:00'); $t1 = strtotime($to . ' 23:59:59');
    $ph = implode(',', array_fill(0, count(ERP_PAID), '?')); $rows = erp_q("SELECT * FROM orders WHERE created_at BETWEEN ? AND ? AND status IN ($ph)", [$t0, $t1, ...ERP_PAID]);
    $daily = []; for ($t = $t0; $t <= $t1; $t += 86400) $daily[date('Y-m-d', $t)] = 0.0;
    $chan = []; $prod = []; $rev = 0.0;
    foreach ($rows as $o) {
        $v = $o['total'] + $o['shipping']; $rev += $v; $daily[date('Y-m-d', (int)$o['created_at'])] = ($daily[date('Y-m-d', (int)$o['created_at'])] ?? 0) + $v;
        $c = $o['channel'] ?: 'site'; $chan[$c] = ($chan[$c] ?? ['channel' => $c, 'orders' => 0, 'revenue' => 0.0]); $chan[$c]['orders']++; $chan[$c]['revenue'] += $v;
        foreach (json_decode($o['items'], true) ?: [] as $it) { $n = $it['name'] ?? '?'; $prod[$n] = $prod[$n] ?? ['name' => $n, 'qty' => 0, 'revenue' => 0.0]; $prod[$n]['qty'] += (int)$it['qty']; $prod[$n]['revenue'] += $it['price'] * $it['qty']; }
    }
    usort($prod, fn($x, $y) => $y['revenue'] <=> $x['revenue']);
    $cnt = count($rows);
    out(['from' => $from, 'to' => $to, 'revenue' => round($rev, 2), 'orders' => $cnt, 'ticket' => $cnt ? round($rev / $cnt, 2) : 0,
        'pending' => (int)erp_val("SELECT COUNT(*) FROM orders WHERE created_at BETWEEN ? AND ? AND status IN ('novo','aguardando')", [$t0, $t1]),
        'canceled' => (int)erp_val("SELECT COUNT(*) FROM orders WHERE created_at BETWEEN ? AND ? AND status='cancelado'", [$t0, $t1]),
        'daily' => array_map(fn($d, $v) => ['d' => $d, 'v' => round($v, 2)], array_keys($daily), array_values($daily)),
        'channels' => array_values(array_map(fn($c) => $c + [], $chan)), 'products' => array_slice($prod, 0, 15)]);

case 'rep_dre':
    $from = erp_date($_GET['from'] ?? null, date('Y-m-01')); $to = erp_date($_GET['to'] ?? null, date('Y-m-t'));
    $g = fn($t) => erp_q("SELECT COALESCE(NULLIF(category,''),'Sem categoria') AS category, SUM(amount) AS total FROM fin_entries WHERE type=? AND paid=1 AND date BETWEEN ? AND ? GROUP BY 1 ORDER BY 2 DESC", [$t, $from, $to]);
    $r = $g('receita'); $d = $g('despesa'); $tr = array_sum(array_column($r, 'total')); $td = array_sum(array_column($d, 'total'));
    out(['from' => $from, 'to' => $to, 'receitas' => $r, 'despesas' => $d, 'total_receita' => round($tr, 2), 'total_despesa' => round($td, 2), 'resultado' => round($tr - $td, 2), 'margem' => $tr > 0 ? round(($tr - $td) / $tr * 100, 1) : 0]);

case 'rep_audit': out(erp_q('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200'));

case 'rep_export':
    $kind = $_GET['kind'] ?? '';
    if ($kind === 'orders') {
        $rows = array_map(fn($o) => [$o['code'], date('d/m/Y H:i', (int)$o['created_at']), $o['channel'], $o['name'], $o['phone'], $o['email'], number_format($o['total'], 2, ',', ''), number_format($o['shipping'], 2, ',', ''), $o['status'], $o['tracking'], $o['address']], erp_q('SELECT * FROM orders ORDER BY id DESC'));
        erp_csv_out('pedidos.csv', ['Codigo', 'Data', 'Canal', 'Cliente', 'Telefone', 'Email', 'Total', 'Frete', 'Status', 'Rastreio', 'Endereco'], $rows);
    }
    if ($kind === 'finance') {
        $rows = array_map(fn($e) => [$e['date'], $e['type'], $e['category'], $e['description'], number_format($e['amount'], 2, ',', ''), $e['paid'] ? 'pago' : 'aberto', $e['method'], $e['due_date']], erp_q('SELECT * FROM fin_entries ORDER BY date DESC'));
        erp_csv_out('financeiro.csv', ['Data', 'Tipo', 'Categoria', 'Descricao', 'Valor', 'Situacao', 'Forma', 'Vencimento'], $rows);
    }
    if ($kind === 'customers') {
        $_GET['key'] = ''; $m = [];
        foreach (erp_q('SELECT * FROM orders') as $o) { $k = erp_ckey($o['name'], (string)$o['phone'], (string)$o['email']); $m[$k] ??= [$o['name'], $o['phone'], $o['email'], 0, 0.0]; $m[$k][3]++; if (in_array($o['status'], ERP_PAID, true)) $m[$k][4] += $o['total'] + $o['shipping']; }
        foreach (erp_q('SELECT name,phone FROM chats') as $c) { $k = erp_ckey((string)$c['name'], (string)$c['phone'], ''); $m[$k] ??= [$c['name'], $c['phone'], '', 0, 0.0]; }
        erp_csv_out('clientes.csv', ['Nome', 'Telefone', 'Email', 'Pedidos', 'Total gasto'], array_map(fn($r) => [$r[0], $r[1], $r[2], $r[3], number_format($r[4], 2, ',', '')], array_values($m)));
    }
    if ($kind === 'supplies') {
        erp_csv_out('insumos.csv', ['Nome', 'Marca', 'Tipo', 'Cor', 'Estoque (g)', 'Minimo (g)', 'Custo rolo'], array_map(fn($s) => [$s['name'], $s['brand'], $s['type'], $s['color'], $s['qty_g'], $s['min_g'], number_format($s['cost'], 2, ',', '')], erp_q('SELECT * FROM supplies ORDER BY name')));
    }
    fail('Exportacao invalida');

case 'rep_backup':
    $tmp = DATA . '/backup_' . bin2hex(random_bytes(4)) . '.sqlite';
    // conexao propria: VACUUM INTO falha ("SQL statements in progress") se a conexao principal tiver algum cursor aberto
    $bk = new PDO('sqlite:' . DATA . '/loja.sqlite'); $bk->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION); $bk->exec('PRAGMA busy_timeout=5000');
    try { $bk->exec("VACUUM INTO '" . str_replace("'", "''", $tmp) . "'"); }
    catch (Throwable $e) { @unlink($tmp); error_log('backup: ' . $e->getMessage()); fail('Nao foi possivel gerar o backup agora. Tente de novo.', 500); }
    unset($bk);
    erp_audit('backup', 'download do banco');
    header('Content-Type: application/octet-stream');
    header('Content-Disposition: attachment; filename="forluna-backup-' . date('Ymd-His') . '.sqlite"');
    header('Content-Length: ' . filesize($tmp)); readfile($tmp); @unlink($tmp); exit;

// ---------- Fornecedores ----------
case 'sup_list': out(erp_q('SELECT * FROM suppliers ORDER BY name'));
case 'sup_save':
    $d = erp_in(); $n = trim((string)($d['name'] ?? '')); if ($n === '') fail('Informe o nome');
    $v = [$n, (string)($d['contact'] ?? ''), (string)($d['phone'] ?? ''), (string)($d['email'] ?? ''), (string)($d['site'] ?? ''), (string)($d['notes'] ?? '')];
    if (!empty($d['id'])) db()->prepare('UPDATE suppliers SET name=?,contact=?,phone=?,email=?,site=?,notes=? WHERE id=?')->execute([...$v, (int)$d['id']]);
    else db()->prepare('INSERT INTO suppliers(name,contact,phone,email,site,notes) VALUES(?,?,?,?,?,?)')->execute($v);
    erp_audit('sup_save', $n); out(['ok' => 1]);
case 'sup_delete':
    $id = (int)(erp_in()['id'] ?? 0); db()->prepare('UPDATE supplies SET supplier_id=NULL WHERE supplier_id=?')->execute([$id]);
    db()->prepare('DELETE FROM suppliers WHERE id=?')->execute([$id]); erp_audit('sup_delete', (string)$id); out(['ok' => 1]);

// ---------- Insumos / estoque ----------
case 'inv_list':
    $rows = erp_q('SELECT s.*, f.name AS supplier FROM supplies s LEFT JOIN suppliers f ON f.id=s.supplier_id ORDER BY s.name');
    foreach ($rows as &$r) { $r['low'] = $r['min_g'] > 0 && $r['qty_g'] <= $r['min_g'] ? 1 : 0; $r['cost_g'] = $r['roll_g'] > 0 ? round($r['cost'] / $r['roll_g'], 4) : 0; }
    out($rows);
case 'inv_save':
    $d = erp_in(); $n = trim((string)($d['name'] ?? '')); if ($n === '') fail('Informe o nome');
    $v = [$n, (string)($d['brand'] ?? ''), (string)($d['type'] ?? ''), (string)($d['color'] ?? ''), max(1, (float)($d['roll_g'] ?? 1000)), max(0, (float)($d['cost'] ?? 0)),
        max(0, (float)($d['min_g'] ?? 0)), ($d['supplier_id'] ?? '') ? (int)$d['supplier_id'] : null, (string)($d['notes'] ?? '')];
    if (!empty($d['id'])) db()->prepare('UPDATE supplies SET name=?,brand=?,type=?,color=?,roll_g=?,cost=?,min_g=?,supplier_id=?,notes=? WHERE id=?')->execute([...$v, (int)$d['id']]);
    else {
        db()->prepare('INSERT INTO supplies(name,brand,type,color,roll_g,cost,min_g,supplier_id,notes,qty_g) VALUES(?,?,?,?,?,?,?,?,?,0)')->execute($v);
        $sid = (int)db()->lastInsertId(); $q = max(0, (float)($d['qty_g'] ?? 0));
        if ($q > 0) { db()->prepare('UPDATE supplies SET qty_g=? WHERE id=?')->execute([$q, $sid]); db()->prepare("INSERT INTO supply_moves(supply_id,kind,qty_g,note,created_at) VALUES(?,'ajuste',?,'Saldo inicial',?)")->execute([$sid, $q, time()]); }
    }
    erp_audit('inv_save', $n); out(['ok' => 1]);
case 'inv_delete':
    $id = (int)(erp_in()['id'] ?? 0); foreach (['supply_moves', 'recipes'] as $t) db()->prepare("DELETE FROM $t WHERE supply_id=?")->execute([$id]);
    db()->prepare('DELETE FROM supplies WHERE id=?')->execute([$id]); erp_audit('inv_delete', (string)$id); out(['ok' => 1]);
case 'inv_move':
    $d = erp_in(); $s = erp_one('SELECT * FROM supplies WHERE id=?', [(int)($d['supply_id'] ?? 0)]); if (!$s) fail('Insumo nao encontrado');
    $kind = $d['kind'] ?? ''; $q = (float)($d['qty_g'] ?? 0);
    if (!in_array($kind, ['entrada', 'saida', 'ajuste'], true)) fail('Tipo invalido');
    if ($kind !== 'ajuste' && $q <= 0) fail('Informe a quantidade em gramas'); if ($q < 0) fail('Quantidade invalida');
    $new = $kind === 'entrada' ? $s['qty_g'] + $q : ($kind === 'saida' ? max(0, $s['qty_g'] - $q) : $q);
    db()->prepare('UPDATE supplies SET qty_g=? WHERE id=?')->execute([$new, $s['id']]);
    db()->prepare('INSERT INTO supply_moves(supply_id,kind,qty_g,note,created_at) VALUES(?,?,?,?,?)')->execute([$s['id'], $kind, $q, mb_substr((string)($d['note'] ?? ''), 0, 200), time()]);
    $val = round((float)($d['value'] ?? 0), 2);
    if ($kind === 'entrada' && $val > 0) {
        db()->prepare('UPDATE supplies SET cost=? WHERE id=?')->execute([round($val / $q * $s['roll_g'], 2), $s['id']]);
        if (!empty($d['launch'])) db()->prepare("INSERT INTO fin_entries(type,category,description,amount,date,paid,method,created_at) VALUES('despesa','Insumos',?,?,?,1,'',?)")->execute(["Compra: {$s['name']} ({$q}g)", $val, date('Y-m-d'), time()]);
    }
    erp_audit('inv_move', "$kind {$s['name']} {$q}g"); out(['ok' => 1, 'qty_g' => $new]);
case 'inv_moves': out(erp_q('SELECT m.*, o.code AS order_code FROM supply_moves m LEFT JOIN orders o ON o.id=m.order_id WHERE m.supply_id=? ORDER BY m.id DESC LIMIT 100', [(int)($_GET['supply_id'] ?? 0)]));
case 'inv_recipe_get':
    out(erp_q('SELECT r.supply_id, r.grams, s.name FROM recipes r JOIN supplies s ON s.id=r.supply_id WHERE r.product_id=?', [(int)($_GET['product_id'] ?? 0)]));
case 'inv_recipe_save':
    $d = erp_in(); $pid = (int)($d['product_id'] ?? 0); if (!$pid) fail('Produto invalido');
    db()->prepare('DELETE FROM recipes WHERE product_id=?')->execute([$pid]);
    foreach ((array)($d['items'] ?? []) as $it) if ((int)($it['supply_id'] ?? 0) && (float)($it['grams'] ?? 0) > 0)
        db()->prepare('INSERT OR REPLACE INTO recipes(product_id,supply_id,grams) VALUES(?,?,?)')->execute([$pid, (int)$it['supply_id'], (float)$it['grams']]);
    erp_audit('inv_recipe_save', (string)$pid); out(['ok' => 1]);
case 'inv_pending': // pedidos em producao sem baixa de insumos
    $rows = erp_q("SELECT * FROM orders WHERE status='producao' AND stock_deducted=0 ORDER BY id");
    foreach ($rows as &$o) {
        $o = erp_ord_out($o); $use = []; $miss = 0;
        foreach ($o['items'] as $it) {
            $rs = erp_q('SELECT r.grams, s.name FROM recipes r JOIN supplies s ON s.id=r.supply_id WHERE r.product_id=?', [(int)($it['id'] ?? 0)]);
            if (!$rs) $miss++;
            foreach ($rs as $r) $use[] = $r['name'] . ': ' . round($r['grams'] * max(1, (int)($it['qty'] ?? 1))) . 'g';
        }
        $o['use'] = $use; $o['missing'] = $miss;
    }
    out($rows);
case 'inv_consume':
    $o = erp_one('SELECT * FROM orders WHERE id=?', [(int)(erp_in()['order_id'] ?? 0)]); if (!$o) fail('Pedido nao encontrado');
    if ($o['stock_deducted']) fail('Este pedido ja teve baixa de insumos');
    $n = 0; $warn = [];
    foreach (json_decode($o['items'], true) ?: [] as $it) {
        $rs = erp_q('SELECT * FROM recipes WHERE product_id=?', [(int)($it['id'] ?? 0)]);
        if (!$rs) { $warn[] = $it['name']; continue; }
        foreach ($rs as $r) {
            $g = $r['grams'] * max(1, (int)($it['qty'] ?? 1));
            db()->prepare('UPDATE supplies SET qty_g=MAX(0,qty_g-?) WHERE id=?')->execute([$g, $r['supply_id']]);
            db()->prepare("INSERT INTO supply_moves(supply_id,kind,qty_g,note,order_id,created_at) VALUES(?,'saida',?,?,?,?)")->execute([$r['supply_id'], $g, 'Producao ' . $o['code'], $o['id'], time()]); $n++;
        }
    }
    db()->prepare('UPDATE orders SET stock_deducted=1 WHERE id=?')->execute([$o['id']]);
    erp_audit('inv_consume', $o['code']); out(['moves' => $n, 'without_recipe' => $warn]);

// ---------- Custos / precificacao ----------
case 'cost_settings':
    out(['cost_hour' => (float)erp_get('cost_hour', '2.5'), 'cost_fee_default' => (float)erp_get('cost_fee_default', '14'), 'cost_margin_default' => (float)erp_get('cost_margin_default', '30'), 'cost_pack_default' => (float)erp_get('cost_pack_default', '2')]);
case 'cost_settings_save':
    $d = erp_in(); foreach (['cost_hour', 'cost_fee_default', 'cost_margin_default', 'cost_pack_default'] as $k) if (isset($d[$k])) erp_set($k, (string)max(0, (float)$d[$k]));
    erp_audit('cost_settings_save'); out(['ok' => 1]);
case 'cost_list':
    $fee0 = (float)erp_get('cost_fee_default', '14'); $out = [];
    foreach (erp_q('SELECT id,name,price,images FROM products ORDER BY name') as $p) {
        $c = erp_one('SELECT * FROM product_cost WHERE product_id=?', [$p['id']]);
        $items = erp_q('SELECT supply_id, grams FROM recipes WHERE product_id=?', [$p['id']]);
        $calc = erp_cost_calc($items, $c ?: ['hours' => 0, 'packaging' => (float)erp_get('cost_pack_default', '2'), 'fee_pct' => $fee0, 'margin_pct' => (float)erp_get('cost_margin_default', '30')]);
        $fee = $c['fee_pct'] ?? $fee0;
        $out[] = ['id' => (int)$p['id'], 'name' => $p['name'], 'price' => (float)$p['price'], 'configured' => $c ? 1 : 0, 'cost' => $calc['base'], 'suggested' => $calc['suggested'],
            'margin_now' => $p['price'] > 0 ? round(($p['price'] - $calc['base'] - $p['price'] * $fee / 100) / $p['price'] * 100, 1) : 0];
    }
    out($out);
case 'cost_get':
    $pid = (int)($_GET['product_id'] ?? 0); $p = erp_one('SELECT id,name,price FROM products WHERE id=?', [$pid]); if (!$p) fail('Produto nao encontrado', 404);
    $c = erp_one('SELECT * FROM product_cost WHERE product_id=?', [$pid]) ?: ['hours' => 0, 'packaging' => (float)erp_get('cost_pack_default', '2'), 'extra' => 0, 'fee_pct' => (float)erp_get('cost_fee_default', '14'), 'margin_pct' => (float)erp_get('cost_margin_default', '30')];
    $items = erp_q('SELECT supply_id, grams FROM recipes WHERE product_id=?', [$pid]);
    out(['product' => $p, 'params' => $c, 'items' => $items, 'calc' => erp_cost_calc($items, $c)]);
case 'cost_calc':
    $d = erp_in(); out(erp_cost_calc((array)($d['items'] ?? []), (array)($d['params'] ?? [])));
case 'cost_save':
    $d = erp_in(); $pid = (int)($d['product_id'] ?? 0); if (!$pid) fail('Produto invalido'); $p = (array)($d['params'] ?? []);
    db()->prepare('INSERT INTO product_cost(product_id,hours,packaging,extra,fee_pct,margin_pct) VALUES(?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET hours=excluded.hours,packaging=excluded.packaging,extra=excluded.extra,fee_pct=excluded.fee_pct,margin_pct=excluded.margin_pct')
        ->execute([$pid, (float)($p['hours'] ?? 0), (float)($p['packaging'] ?? 0), (float)($p['extra'] ?? 0), (float)($p['fee_pct'] ?? 0), (float)($p['margin_pct'] ?? 0)]);
    db()->prepare('DELETE FROM recipes WHERE product_id=?')->execute([$pid]);
    foreach ((array)($d['items'] ?? []) as $it) if ((int)($it['supply_id'] ?? 0) && (float)($it['grams'] ?? 0) > 0)
        db()->prepare('INSERT OR REPLACE INTO recipes(product_id,supply_id,grams) VALUES(?,?,?)')->execute([$pid, (int)$it['supply_id'], (float)$it['grams']]);
    erp_audit('cost_save', (string)$pid); out(['ok' => 1]);
case 'cost_apply':
    $d = erp_in(); $price = round((float)($d['price'] ?? 0), 2); if ($price <= 0) fail('Preco invalido');
    db()->prepare('UPDATE products SET price=? WHERE id=?')->execute([$price, (int)($d['product_id'] ?? 0)]);
    erp_audit('cost_apply', ($d['product_id'] ?? '') . " => $price"); out(['ok' => 1]);

// ---------- Expedicao ----------
case 'ship_queue':
    $scope = $_GET['scope'] ?? 'fila';
    $where = $scope === 'enviados' ? "status IN ('enviado','entregue')" : ($scope === 'todos' ? "status!='cancelado'" : "status IN ('pago','producao')");
    $rows = array_map(function ($o) { $o = erp_ord_out($o); $o['recipient'] = erp_recipient($o); return $o; }, erp_q("SELECT * FROM orders WHERE $where ORDER BY id DESC LIMIT 300"));
    out($rows);
case 'ship_save':
    $d = erp_in(); $id = (int)($d['id'] ?? 0); $o = erp_one('SELECT * FROM orders WHERE id=?', [$id]); if (!$o) fail('Pedido nao encontrado');
    $r = (array)($d['recipient'] ?? []); $keep = [];
    foreach (['name', 'phone', 'doc', 'street', 'number', 'comp', 'district', 'city', 'state', 'zip'] as $k) $keep[$k] = mb_substr(trim((string)($r[$k] ?? '')), 0, 100);
    $keep['state'] = strtoupper(substr($keep['state'], 0, 2));
    if ($keep['zip'] !== '' && !preg_match('/^\d{5}-?\d{3}$/', $keep['zip'])) fail('CEP invalido (use 00000-000)');
    if ($keep['zip'] !== '' && strlen($keep['zip']) === 8) $keep['zip'] = substr($keep['zip'], 0, 5) . '-' . substr($keep['zip'], 5);
    db()->prepare('UPDATE orders SET ship_json=?, address=?, weight_g=?, dims=?, carrier=?, tracking=? WHERE id=?')
        ->execute([json_encode($keep, JSON_UNESCAPED_UNICODE), erp_address_line($keep), max(0, (int)($d['weight_g'] ?? 0)), mb_substr((string)($d['dims'] ?? ''), 0, 30), mb_substr((string)($d['carrier'] ?? ''), 0, 40), mb_substr(trim((string)($d['tracking'] ?? '')), 0, 40), $id]);
    erp_audit('ship_save', $o['code']); out(['ok' => 1]);
case 'ship_printed':
    $ids = array_filter(array_map('intval', (array)(erp_in()['ids'] ?? []))); if (!$ids) fail('Nenhum pedido');
    db()->prepare('UPDATE orders SET label_printed=1 WHERE id IN (' . implode(',', $ids) . ')')->execute(); erp_audit('ship_printed', implode(',', $ids)); out(['ok' => count($ids)]);
case 'ship_dispatch':
    $d = erp_in(); $o = erp_one('SELECT * FROM orders WHERE id=?', [(int)($d['id'] ?? 0)]); if (!$o) fail('Pedido nao encontrado');
    $track = trim((string)($d['tracking'] ?? $o['tracking'])); $carrier = trim((string)($d['carrier'] ?? $o['carrier']));
    db()->prepare("UPDATE orders SET status='enviado', tracking=?, carrier=?, shipped_at=?, paid_at=COALESCE(paid_at,?) WHERE id=?")->execute([$track, $carrier, time(), time(), $o['id']]);
    require_once ROOT . '/inc/sales.php'; sale_register((int)$o['id']);
    if (!empty($d['notify']) && $o['chat_id']) {
        $body = "Seu pedido {$o['code']} foi enviado! 📦" . ($track !== '' ? " Código de rastreio: $track" . ($carrier !== '' ? " ($carrier)" : '') : '');
        if ($track !== '') erp_chat_msg((int)$o['chat_id'], 'link', $body, ['url' => erp_tracking_url($carrier, $track), 'label' => 'Rastrear pedido', 'amount' => 0]);
        else erp_chat_msg((int)$o['chat_id'], 'text', $body);
    }
    erp_audit('ship_dispatch', "{$o['code']} $track"); out(['ok' => 1]);

// ---------- Canais / marketplaces ----------
case 'chan_status':
    $ml = erp_get('ml_access_token') !== '';
    $cnt = []; foreach (erp_q("SELECT COALESCE(channel,'site') c, COUNT(*) n FROM orders GROUP BY 1") as $r) $cnt[$r['c']] = (int)$r['n'];
    out(['counts' => $cnt, 'ml' => ['configured' => erp_get('ml_client_id') !== '' && erp_get('ml_client_secret') !== '', 'connected' => $ml, 'user_id' => erp_get('ml_user_id'), 'client_id' => erp_get('ml_client_id'),
        'has_secret' => erp_get('ml_client_secret') !== '', 'redirect' => erp_ml_redirect(), 'last_sync' => (int)erp_get('ml_last_sync', '0'), 'last_sync_note' => erp_get('ml_last_sync_note')]]);
case 'chan_ml_save':
    $d = erp_in(); erp_set('ml_client_id', trim((string)($d['client_id'] ?? '')));
    if (trim((string)($d['client_secret'] ?? '')) !== '') erp_set('ml_client_secret', trim((string)$d['client_secret']));
    erp_audit('chan_ml_save'); out(['ok' => 1]);
case 'chan_ml_auth_url':
    if (erp_get('ml_client_id') === '' || erp_get('ml_client_secret') === '') fail('Salve o Client ID e o Client Secret antes de conectar');
    $st = bin2hex(random_bytes(16)); erp_set('ml_state', $st . '.' . (time() + 600));
    out(['url' => 'https://auth.mercadolivre.com.br/authorization?' . http_build_query(['response_type' => 'code', 'client_id' => erp_get('ml_client_id'), 'redirect_uri' => erp_ml_redirect(), 'state' => $st])]);
case 'chan_ml_callback':
    [$expect, $exp] = array_pad(explode('.', erp_get('ml_state'), 2), 2, '0');
    $go = rtrim(dirname($_SERVER['SCRIPT_NAME'] ?? '/admin/erp.php'), '/') . '/#canais';
    if (!isset($_GET['code'], $_GET['state']) || $expect === '' || !hash_equals($expect, (string)$_GET['state']) || time() > (int)$exp) { http_response_code(400); exit('Autorizacao invalida ou expirada. Volte ao painel e tente conectar novamente.'); }
    erp_set('ml_state', '');
    $r = erp_ml_token_call(['grant_type' => 'authorization_code', 'client_id' => erp_get('ml_client_id'), 'client_secret' => erp_get('ml_client_secret'), 'code' => (string)$_GET['code'], 'redirect_uri' => erp_ml_redirect()]);
    if (isset($r['error'])) { http_response_code(502); exit('Mercado Livre recusou a autorizacao: ' . htmlspecialchars((string)$r['error'])); }
    erp_audit('chan_ml_connect', 'user ' . erp_get('ml_user_id')); header('Location: ' . $go); exit;
case 'chan_ml_disconnect':
    foreach (['ml_access_token', 'ml_refresh_token', 'ml_user_id', 'ml_expires_at'] as $k) erp_set($k, ''); erp_audit('chan_ml_disconnect'); out(['ok' => 1]);
case 'chan_ml_sync':
    $tok = erp_ml_token(); if (!$tok) fail('Mercado Livre nao conectado (ou autorizacao expirada). Conecte novamente.');
    $hdr = ['Authorization: Bearer ' . $tok, 'Accept: application/json'];
    $r = erp_http('GET', 'https://api.mercadolibre.com/orders/search?' . http_build_query(['seller' => erp_get('ml_user_id'), 'sort' => 'date_desc', 'limit' => 50]), $hdr);
    if ($r['code'] !== 200 || !isset($r['json']['results'])) fail('Mercado Livre respondeu erro: ' . ($r['json']['message'] ?? $r['error'] ?: ('HTTP ' . $r['code'])), 502);
    $created = 0; $updated = 0;
    foreach ($r['json']['results'] as $o) {
        $ship = null;
        if (!empty($o['shipping']['id'])) { $s = erp_http('GET', 'https://api.mercadolibre.com/shipments/' . (int)$o['shipping']['id'], [...$hdr, 'x-format-new: true']); if ($s['code'] === 200) $ship = $s['json']; }
        try { $res = erp_order_upsert(erp_ml_map_order($o, $ship)); $res['created'] ? $created++ : $updated++; } catch (Throwable $e) { /* ignora pedido invalido */ }
    }
    erp_set('ml_last_sync', (string)time()); erp_set('ml_last_sync_note', "$created novo(s), $updated ja existente(s)"); erp_audit('chan_ml_sync', "$created novos");
    out(['created' => $created, 'existing' => $updated]);

case 'chan_order_save': // pedido manual (qualquer canal)
    $d = erp_in(); $rec = ($d['recipient'] ?? null); if (!is_array($rec)) $rec = null;
    if (trim((string)($d['name'] ?? '')) === '') fail('Informe o nome do cliente');
    $ch = in_array($d['channel'] ?? '', ['site', 'mercadolivre', 'amazon', 'shopee', 'manual'], true) ? $d['channel'] : 'manual';
    try { $res = erp_order_upsert(['channel' => $ch, 'external_id' => trim((string)($d['external_id'] ?? '')), 'name' => $d['name'], 'phone' => $d['phone'] ?? '', 'email' => $d['email'] ?? '', 'address' => $d['address'] ?? '',
        'items' => (array)($d['items'] ?? []), 'shipping' => (float)($d['shipping'] ?? 0), 'status' => $d['status'] ?? 'pago', 'notes' => $d['notes'] ?? '', 'recipient' => $rec, 'date' => erp_parse_date((string)($d['date'] ?? ''))]); }
    catch (RuntimeException $e) { fail($e->getMessage()); }
    erp_audit('chan_order_save', "$ch #{$res['id']}"); out($res);

case 'chan_csv_preview':
    $d = erp_in(); $rows = erp_csv_parse((string)($d['csv'] ?? '')); if (count($rows) < 2) fail('CSV vazio ou ilegivel');
    $head = array_map('trim', array_shift($rows));
    out(['headers' => $head, 'mapping' => erp_csv_automap($head), 'sample' => array_slice($rows, 0, 5), 'total' => count($rows)]);
case 'chan_csv_import':
    $d = erp_in(); $ch = $d['channel'] ?? ''; if (!in_array($ch, ['mercadolivre', 'amazon', 'shopee', 'manual'], true)) fail('Canal invalido');
    $rows = erp_csv_parse((string)($d['csv'] ?? '')); array_shift($rows); $map = (array)($d['mapping'] ?? []);
    $col = fn($r, $f) => isset($map[$f]) && $map[$f] !== '' && $map[$f] !== null && isset($r[(int)$map[$f]]) ? trim((string)$r[(int)$map[$f]]) : '';
    if (!isset($map['item_name']) && !isset($map['total'])) fail('Mapeie ao menos a coluna do produto ou do total');
    $groups = []; $i = 0;
    foreach ($rows as $r) { $ext = $col($r, 'external_id'); $k = $ext !== '' ? $ext : 'row' . $i; $groups[$k][] = $r; $i++; }
    $created = 0; $skipped = 0; $errors = [];
    foreach ($groups as $k => $rs) {
        $r0 = $rs[0]; $items = []; $tot = 0.0;
        foreach ($rs as $r) {
            $q = max(1, (int)erp_num($col($r, 'qty') ?: 1)); $pr = erp_num($col($r, 'price')); $t = erp_num($col($r, 'total')); $lt = erp_num($col($r, 'line_total'));
            if ($pr <= 0 && $lt > 0) $pr = round($lt / $q, 2);
            elseif ($pr <= 0 && $t > 0) $pr = round($t / $q, 2);
            $items[] = ['name' => $col($r, 'item_name') ?: 'Item do pedido', 'sku' => $col($r, 'sku'), 'qty' => $q, 'price' => $pr];
        }
        $ext = str_starts_with((string)$k, 'row') ? '' : (string)$k;
        $addr = $col($r0, 'address'); $rec = null;
        if ($col($r0, 'street') !== '' || $col($r0, 'zip') !== '' || $col($r0, 'city') !== '') {
            $rec = ['name' => $col($r0, 'name'), 'phone' => $col($r0, 'phone'), 'doc' => '', 'street' => $col($r0, 'street') ?: $addr, 'number' => $col($r0, 'number'), 'comp' => '', 'district' => $col($r0, 'district'), 'city' => $col($r0, 'city'), 'state' => strtoupper(substr($col($r0, 'state'), 0, 2)), 'zip' => $col($r0, 'zip')];
        } elseif ($addr !== '') $rec = array_merge(['name' => $col($r0, 'name'), 'phone' => $col($r0, 'phone'), 'doc' => ''], erp_parse_address($addr));
        try {
            $res = erp_order_upsert(['channel' => $ch, 'external_id' => $ext, 'name' => $col($r0, 'name') ?: 'Cliente ' . strtoupper($ch), 'phone' => $col($r0, 'phone'), 'email' => $col($r0, 'email'), 'address' => $addr, 'items' => $items,
                'shipping' => erp_num($col($r0, 'shipping')), 'status' => $col($r0, 'status') !== '' ? erp_status_text($col($r0, 'status')) : 'pago', 'date' => erp_parse_date($col($r0, 'date')), 'recipient' => $rec, 'tracking' => $col($r0, 'tracking')]);
            $res['created'] ? $created++ : $skipped++;
        } catch (Throwable $e) { if (count($errors) < 5) $errors[] = "Linha/pedido $k: " . $e->getMessage(); }
    }
    erp_audit('chan_csv_import', "$ch: $created novos, $skipped ja existentes"); out(['created' => $created, 'skipped' => $skipped, 'errors' => $errors]);

case 'chan_sku_list': out(erp_q('SELECT m.*, p.name AS product FROM sku_map m LEFT JOIN products p ON p.id=m.product_id ORDER BY m.channel, m.sku'));
case 'chan_sku_save':
    $d = erp_in(); $sku = trim((string)($d['sku'] ?? '')); if ($sku === '' || !(int)($d['product_id'] ?? 0)) fail('Informe SKU e produto');
    if (!in_array($d['channel'] ?? '', ['mercadolivre', 'amazon', 'shopee'], true)) fail('Canal invalido');
    db()->prepare('INSERT INTO sku_map(channel,sku,product_id) VALUES(?,?,?) ON CONFLICT(channel,sku) DO UPDATE SET product_id=excluded.product_id')->execute([$d['channel'], $sku, (int)$d['product_id']]);
    erp_audit('chan_sku_save', "{$d['channel']} $sku"); out(['ok' => 1]);
case 'chan_sku_delete': db()->prepare('DELETE FROM sku_map WHERE id=?')->execute([(int)(erp_in()['id'] ?? 0)]); out(['ok' => 1]);

// ---------- Lucro & Precificacao (prof_*) ----------
case 'prof_config': out(prof_cfg());
case 'prof_config_save':
    $d = erp_in(); $cur = prof_cfg(); unset($cur['fixed_total'], $cur['fixed_hour'], $cur['energy_hour']);
    $new = prof_clean_cfg($d, $cur); erp_set('prof_cfg', json_encode($new, JSON_UNESCAPED_UNICODE));
    erp_audit('prof_config_save'); out(prof_cfg());
case 'prof_calc':
    $d = erp_in(); out(prof_calc(prof_cfg(), $d));
case 'prof_get':
    $pid = (int)($_GET['product_id'] ?? 0); $p = erp_one('SELECT id,name,price FROM products WHERE id=?', [$pid]); if (!$p) fail('Produto nao encontrado', 404);
    $f = prof_ficha($pid); $cfg = prof_cfg();
    $items = array_map(fn($i) => ['supply_id' => (int)$i['supply_id'], 'grams' => (float)$i['grams']], $f['items']);
    out(['product' => $p, 'has' => $f['has'], 'items' => $items, 'params' => $f['params'], 'calc' => prof_calc($cfg, $f['params'] + ['items' => $items, 'price' => $p['price']]), 'cfg' => $cfg]);
case 'prof_save':
    $d = erp_in(); $pid = (int)($d['product_id'] ?? 0); if (!erp_val('SELECT 1 FROM products WHERE id=?', [$pid])) fail('Produto invalido');
    $p = (array)($d['params'] ?? []); $cfg = prof_cfg();
    $hours = prof_n($p['hours'] ?? 0, 0, 1000, 0); $post = prof_n($p['post_min'] ?? 0, 0, 10000, 0); $extra = prof_n($p['extra'] ?? 0, 0, 100000, 0);
    $pack = ($p['packaging'] ?? '') === '' || $p['packaging'] === null ? null : prof_n($p['packaging'], 0, 1000, 0);
    $mar = ($p['margin_pct'] ?? '') === '' || $p['margin_pct'] === null ? null : prof_n($p['margin_pct'], 0, 90, 0);
    db()->prepare('INSERT INTO product_prof(product_id,hours,post_min,packaging,extra,margin_pct,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET hours=excluded.hours,post_min=excluded.post_min,packaging=excluded.packaging,extra=excluded.extra,margin_pct=excluded.margin_pct,updated_at=excluded.updated_at')
        ->execute([$pid, $hours, $post, $pack, $extra, $mar, time()]);
    // espelha no modulo "Custos e precos" antigo para os dois ficarem coerentes
    db()->prepare('INSERT INTO product_cost(product_id,hours,packaging,extra,fee_pct,margin_pct) VALUES(?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET hours=excluded.hours,packaging=excluded.packaging,extra=excluded.extra,fee_pct=excluded.fee_pct,margin_pct=excluded.margin_pct')
        ->execute([$pid, $hours, $pack ?? $cfg['packaging'], $extra, $cfg['channels']['site']['fee_pct'] + $cfg['tax_pct'], $mar ?? $cfg['margin_target']]);
    db()->prepare('DELETE FROM recipes WHERE product_id=?')->execute([$pid]);
    foreach ((array)($d['items'] ?? []) as $it) if ((int)($it['supply_id'] ?? 0) && (float)($it['grams'] ?? 0) > 0)
        db()->prepare('INSERT OR REPLACE INTO recipes(product_id,supply_id,grams) VALUES(?,?,?)')->execute([$pid, (int)$it['supply_id'], prof_n($it['grams'], 0, 100000, 0)]);
    erp_audit('prof_save', (string)$pid); out(['ok' => 1]);
case 'prof_apply':
    $d = erp_in(); $price = round((float)($d['price'] ?? 0), 2); $pid = (int)($d['product_id'] ?? 0);
    if ($price <= 0 || $price > 100000) fail('Preco invalido'); if (!erp_val('SELECT 1 FROM products WHERE id=?', [$pid])) fail('Produto invalido');
    db()->prepare('UPDATE products SET price=? WHERE id=?')->execute([$price, $pid]); erp_audit('prof_apply', "$pid => $price"); out(['ok' => 1]);
case 'prof_products': out(prof_products(prof_cfg()));
case 'prof_panel':
    $from = erp_date($_GET['from'] ?? null, date('Y-m-01')); $to = erp_date($_GET['to'] ?? null, date('Y-m-t'));
    out(prof_panel(prof_cfg(), $from, $to, ($_GET['source'] ?? '') === 'lancado' ? 'lancado' : 'estimado'));
}
