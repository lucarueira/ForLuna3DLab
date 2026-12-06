<?php
// ERP For Luna: migracoes do banco e funcoes compartilhadas (admin/erp.php e admin/label.php)

const ERP_PAID = ['pago', 'producao', 'enviado', 'entregue'];
const ERP_UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];

function erp_migrate(): void {
    $db = db();
    if (erp_get('erp_schema_v') === '4') return;
    $db->exec("
    CREATE TABLE IF NOT EXISTS crm_meta(ckey TEXT PRIMARY KEY, tags TEXT DEFAULT '', email TEXT DEFAULT '');
    CREATE TABLE IF NOT EXISTS crm_notes(id INTEGER PRIMARY KEY, ckey TEXT, note TEXT, created_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_crm_notes ON crm_notes(ckey);
    CREATE TABLE IF NOT EXISTS fin_entries(id INTEGER PRIMARY KEY, type TEXT, category TEXT DEFAULT '', description TEXT DEFAULT '', amount REAL DEFAULT 0,
      date TEXT, due_date TEXT, paid INTEGER DEFAULT 1, method TEXT DEFAULT '', order_id INTEGER, recurring TEXT DEFAULT '', parent_id INTEGER, created_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_fin_date ON fin_entries(date);
    CREATE INDEX IF NOT EXISTS idx_fin_order ON fin_entries(order_id);
    CREATE TABLE IF NOT EXISTS suppliers(id INTEGER PRIMARY KEY, name TEXT, contact TEXT DEFAULT '', phone TEXT DEFAULT '', email TEXT DEFAULT '', site TEXT DEFAULT '', notes TEXT DEFAULT '');
    CREATE TABLE IF NOT EXISTS supplies(id INTEGER PRIMARY KEY, name TEXT, brand TEXT DEFAULT '', type TEXT DEFAULT 'PLA', color TEXT DEFAULT '', roll_g REAL DEFAULT 1000,
      cost REAL DEFAULT 0, qty_g REAL DEFAULT 0, min_g REAL DEFAULT 0, supplier_id INTEGER, notes TEXT DEFAULT '');
    CREATE TABLE IF NOT EXISTS supply_moves(id INTEGER PRIMARY KEY, supply_id INTEGER, kind TEXT, qty_g REAL, note TEXT DEFAULT '', order_id INTEGER, created_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_moves_supply ON supply_moves(supply_id, id);
    CREATE TABLE IF NOT EXISTS recipes(product_id INTEGER, supply_id INTEGER, grams REAL DEFAULT 0, PRIMARY KEY(product_id, supply_id));
    CREATE TABLE IF NOT EXISTS product_cost(product_id INTEGER PRIMARY KEY, hours REAL DEFAULT 0, packaging REAL DEFAULT 0, extra REAL DEFAULT 0, fee_pct REAL DEFAULT 0, margin_pct REAL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS product_prof(product_id INTEGER PRIMARY KEY, hours REAL DEFAULT 0, post_min REAL DEFAULT 0, packaging REAL, extra REAL DEFAULT 0, margin_pct REAL, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS fin_goals(month TEXT PRIMARY KEY, profit_goal REAL DEFAULT 0, sales_goal REAL DEFAULT 0, orders_goal INTEGER DEFAULT 0, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS sku_map(id INTEGER PRIMARY KEY, channel TEXT, sku TEXT, product_id INTEGER, UNIQUE(channel, sku));
    CREATE TABLE IF NOT EXISTS audit_log(id INTEGER PRIMARY KEY, user TEXT, action TEXT, detail TEXT DEFAULT '', created_at INTEGER);
    ");
    $have = array_column($db->query('PRAGMA table_info(orders)')->fetchAll(), 'name');
    $cols = ['channel' => "TEXT DEFAULT 'site'", 'external_id' => 'TEXT', 'tracking' => "TEXT DEFAULT ''", 'carrier' => "TEXT DEFAULT ''", 'weight_g' => 'INTEGER DEFAULT 0',
        'dims' => "TEXT DEFAULT ''", 'ship_json' => "TEXT DEFAULT ''", 'paid_at' => 'INTEGER', 'label_printed' => 'INTEGER DEFAULT 0', 'stock_deducted' => 'INTEGER DEFAULT 0', 'shipped_at' => 'INTEGER'];
    foreach ($cols as $c => $def) if (!in_array($c, $have, true)) $db->exec("ALTER TABLE orders ADD COLUMN $c $def");
    $db->exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_orders_ext ON orders(channel, external_id) WHERE external_id IS NOT NULL AND external_id != ''");
    $db->prepare("INSERT INTO settings(k,v) VALUES('erp_schema_v','4') ON CONFLICT(k) DO UPDATE SET v=excluded.v")->execute();
}

function erp_set(string $k, string $v): void {
    db()->prepare('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v')->execute([$k, $v]);
}
function erp_get(string $k, string $d = ''): string {
    $st = db()->prepare('SELECT v FROM settings WHERE k=?'); $st->execute([$k]);
    $v = $st->fetchColumn(); return $v === false ? $d : (string)$v;
}

function erp_audit(string $action, string $detail = ''): void {
    $u = $_SESSION['user'] ?? 'sistema';
    db()->prepare('INSERT INTO audit_log(user,action,detail,created_at) VALUES(?,?,?,?)')->execute([$u, $action, mb_substr($detail, 0, 300), time()]);
}

// mensagem do admin no chat do cliente (sem depender das funcoes de admin/api.php)
function erp_chat_msg(int $chat, string $type, string $body, array $meta = []): void {
    $db = db();
    $db->prepare('INSERT INTO messages(chat_id,sender,type,body,meta,created_at) VALUES(?,?,?,?,?,?)')
       ->execute([$chat, 'admin', $type, $body, json_encode($meta, JSON_UNESCAPED_UNICODE), time()]);
    $db->prepare('UPDATE chats SET last_at=? WHERE id=?')->execute([time(), $chat]);
}

function erp_tracking_url(string $carrier, string $code): string {
    $c = urlencode($code);
    $k = strtolower($carrier);
    if (str_contains($k, 'correios') || str_contains($k, 'sedex') || str_contains($k, 'pac')) return "https://rastreamento.correios.com.br/app/index.php?objetos=$c";
    if (str_contains($k, 'jadlog')) return "https://www.jadlog.com.br/tracking?cte=$c";
    if (str_contains($k, 'loggi')) return "https://www.loggi.com/rastreio/$c";
    return "https://www.google.com/search?q=" . urlencode("rastreio $carrier $code");
}

// transliteracao deterministica (iconv //TRANSLIT varia por sistema: "í" vira "'i" ou "?")
function erp_ascii(string $s): string {
    static $map = null;
    $map ??= array_combine(
        ['á','à','â','ã','ä','å','é','è','ê','ë','í','ì','î','ï','ó','ò','ô','õ','ö','ú','ù','û','ü','ç','ñ','ý','ÿ','Á','À','Â','Ã','Ä','É','È','Ê','Ë','Í','Ì','Î','Ï','Ó','Ò','Ô','Õ','Ö','Ú','Ù','Û','Ü','Ç','Ñ','º','ª','°'],
        ['a','a','a','a','a','a','e','e','e','e','i','i','i','i','o','o','o','o','o','u','u','u','u','c','n','y','y','A','A','A','A','A','E','E','E','E','I','I','I','I','O','O','O','O','O','U','U','U','U','C','N','','','']);
    return preg_replace('/[^\x00-\x7F]+/', ' ', strtr($s, $map));
}

// ---------- numeros e datas ----------
function erp_num($v): float {
    $s = preg_replace('/[^0-9,.\-]/', '', (string)$v);
    if ($s === '' || $s === '-') return 0.0;
    $c = strrpos($s, ','); $p = strrpos($s, '.');
    if ($c !== false && $p !== false) $s = $c > $p ? str_replace(',', '.', str_replace('.', '', $s)) : str_replace(',', '', $s);
    elseif ($c !== false) $s = str_replace(',', '.', $s);
    return (float)$s;
}

function erp_parse_date(string $s): int {
    $s = trim($s); if ($s === '') return time();
    static $mes = ['janeiro'=>1,'fevereiro'=>2,'marco'=>3,'março'=>3,'abril'=>4,'maio'=>5,'junho'=>6,'julho'=>7,'agosto'=>8,'setembro'=>9,'outubro'=>10,'novembro'=>11,'dezembro'=>12];
    if (preg_match('#^(\d{1,2})/(\d{1,2})/(\d{4})(?:[ T]+(\d{1,2}):(\d{2}))?#', $s, $m)) return (int)mktime((int)($m[4] ?? 0), (int)($m[5] ?? 0), 0, (int)$m[2], (int)$m[1], (int)$m[3]);
    if (preg_match('/^(\d{1,2}) de ([a-zç]+) de (\d{4})(?:\D+(\d{1,2}):(\d{2}))?/iu', $s, $m) && isset($mes[mb_strtolower($m[2])]))
        return (int)mktime((int)($m[4] ?? 0), (int)($m[5] ?? 0), 0, $mes[mb_strtolower($m[2])], (int)$m[1], (int)$m[3]);
    $t = strtotime($s);
    return $t ?: time();
}

// ---------- endereco ----------
function erp_parse_address(string $txt): array {
    $r = ['street' => '', 'number' => '', 'comp' => '', 'district' => '', 'city' => '', 'state' => '', 'zip' => ''];
    $txt = trim($txt); if ($txt === '') return $r;
    if (preg_match('/\b(\d{5})-?(\d{3})\b/', $txt, $m)) { $r['zip'] = $m[1] . '-' . $m[2]; $txt = str_replace($m[0], '', $txt); }
    $txt = trim($txt, " ,;-\n\r\t");
    if (preg_match('#(?:^|[\s,/\-])([A-Za-z]{2})$#', $txt, $m) && in_array(strtoupper($m[1]), ERP_UFS, true)) {
        $r['state'] = strtoupper($m[1]); $txt = trim(substr($txt, 0, -2), " ,;-/\n\r\t");
    }
    $parts = array_values(array_filter(array_map('trim', preg_split('/[,;\n]+|\s+-\s+/', $txt)), fn($x) => $x !== ''));
    if (!$parts) return $r;
    $r['street'] = array_shift($parts);
    if ($parts && preg_match('/^(?:n[º°o.]*\s*)?(\d+[a-zA-Z]?|s\/?n)\b\s*(.*)$/iu', $parts[0], $m)) { $r['number'] = $m[1]; $r['comp'] = trim($m[2]); array_shift($parts); }
    elseif (preg_match('/^(.*?\S)\s+(\d+[a-zA-Z]?|s\/?n)(?:\s+((?:apto?|ap|bloco|casa|sala|fundos|cj|conj)\b.*))?$/iu', $r['street'], $m)) { $r['street'] = $m[1]; $r['number'] = $m[2]; $r['comp'] = trim($m[3] ?? ''); }
    if ($parts && $r['comp'] === '' && preg_match('/^(apto?|ap|bloco|casa|sala|fundos|cj|conj)\b/i', $parts[0])) $r['comp'] = array_shift($parts);
    $n = count($parts);
    if ($n >= 2) { $r['district'] = $parts[0]; $r['city'] = $parts[1]; if ($n >= 3 && $r['state'] === '' && in_array(strtoupper($parts[2]), ERP_UFS, true)) $r['state'] = strtoupper($parts[2]); }
    elseif ($n === 1) $r['city'] = $parts[0];
    return $r;
}

function erp_recipient(array $o): array {
    $j = json_decode($o['ship_json'] ?? '', true);
    $base = ['name' => $o['name'] ?? '', 'phone' => $o['phone'] ?? '', 'doc' => '', 'street' => '', 'number' => '', 'comp' => '', 'district' => '', 'city' => '', 'state' => '', 'zip' => ''];
    if (is_array($j) && $j) return array_merge($base, array_intersect_key($j, $base));
    return array_merge($base, erp_parse_address((string)($o['address'] ?? '')));
}

function erp_address_line(array $r): string {
    $a = trim($r['street'] . ($r['number'] !== '' ? ', ' . $r['number'] : '') . ($r['comp'] !== '' ? ' - ' . $r['comp'] : ''));
    return implode(', ', array_filter([$a, $r['district'], trim($r['city'] . ($r['state'] ? '/' . $r['state'] : '')), $r['zip']]));
}

// ---------- custo ----------
function erp_cost_calc(array $items, array $p): array {
    $db = db(); $mat = 0.0; $lines = [];
    foreach ($items as $it) {
        $st = $db->prepare('SELECT name,cost,roll_g FROM supplies WHERE id=?'); $st->execute([(int)($it['supply_id'] ?? 0)]);
        $s = $st->fetch(); if (!$s) continue;
        $g = max(0, (float)($it['grams'] ?? 0)); $perG = $s['roll_g'] > 0 ? $s['cost'] / $s['roll_g'] : 0;
        $c = $g * $perG; $mat += $c; $lines[] = ['supply_id' => (int)$it['supply_id'], 'name' => $s['name'], 'grams' => $g, 'cost' => round($c, 2)];
    }
    $hour = (float)erp_get('cost_hour', '2.5');
    $machine = max(0, (float)($p['hours'] ?? 0)) * $hour;
    $pack = max(0, (float)($p['packaging'] ?? 0)); $extra = max(0, (float)($p['extra'] ?? 0));
    $base = $mat + $machine + $pack + $extra;
    $fee = max(0, min(90, (float)($p['fee_pct'] ?? 0))); $mar = max(0, min(90, (float)($p['margin_pct'] ?? 0)));
    $den = 1 - ($fee + $mar) / 100; if ($den < 0.05) $den = 0.05;
    $price = $base / $den;
    return ['material' => round($mat, 2), 'machine' => round($machine, 2), 'packaging' => round($pack, 2), 'extra' => round($extra, 2), 'base' => round($base, 2),
        'suggested' => round($price, 2), 'fee_value' => round($price * $fee / 100, 2), 'profit' => round($price - $base - $price * $fee / 100, 2), 'lines' => $lines];
}
