<?php
// Biblioteca de Modelos 3D (admin): guarda STL/3MF/OBJ... fora do public_html e serve so com sessao.
// Incluido pelo `default:` de admin/api.php (sessao + CSRF ja validados; mod_file/mod_thumb sao GET e isentos de CSRF).
if (!defined('ROOT')) { http_response_code(404); exit; }

const MOD_EXT = ['stl', '3mf', 'obj', 'step', 'stp', 'gcode', 'ply', 'amf', 'zip'];
const MOD_MAX = 300 * 1024 * 1024;       // limite por arquivo (o PHP do servidor aceita ate 2 GB)
const MOD_THUMB_MAX = 400 * 1024;

function mod_dir(string $sub = ''): string {
    $d = DATA . '/models' . ($sub ? '/' . $sub : '');
    if (!is_dir($d)) { @mkdir($d, 0750, true); }
    return $d;
}

function mod_migrate(): void {
    db()->exec("CREATE TABLE IF NOT EXISTS models(
        id INTEGER PRIMARY KEY, name TEXT, orig_name TEXT, ext TEXT, size INTEGER DEFAULT 0, file TEXT, notes TEXT DEFAULT '', tags TEXT DEFAULT '',
        material TEXT DEFAULT '', product_id INTEGER, dims_json TEXT DEFAULT '', volume_cm3 REAL, thumb TEXT DEFAULT '', created_at INTEGER)");
}

function mod_audit(string $action, string $detail): void {
    try {
        $f = dirname(__DIR__) . '/inc/erp_schema.php';
        if (!function_exists('erp_audit') && is_file($f)) { require_once $f; if (function_exists('erp_migrate')) erp_migrate(); }
        if (function_exists('erp_audit')) erp_audit($action, $detail);
    } catch (Throwable $e) { error_log('mod_audit: ' . $e->getMessage()); }
}

function mod_tags(string $s): string {
    $out = [];
    foreach (preg_split('/[,;]+/', mb_strtolower($s)) as $t) {
        $t = trim(preg_replace('/[^\p{L}\p{N} _\-+]/u', '', $t));
        if ($t !== '' && mb_strlen($t) <= 24 && !in_array($t, $out, true)) $out[] = $t;
        if (count($out) >= 10) break;
    }
    return implode(',', $out);
}

function mod_clean_name(string $s, int $max = 120): string {
    $s = preg_replace('/[\x00-\x1F\x7F"\\\\\/:*?<>|]/u', '', basename(str_replace('\\', '/', $s)));
    return mb_substr(trim($s), 0, $max);
}

function mod_dims(?string $json): string {
    if (!$json) return '';
    $a = json_decode($json, true);
    if (!is_array($a) || count($a) !== 3) return '';
    $o = [];
    foreach ($a as $v) { if (!is_numeric($v) || $v < 0 || $v > 100000) return ''; $o[] = round((float)$v, 2); }
    return json_encode($o);
}

function mod_vol($v): ?float { return (is_numeric($v) && $v >= 0 && $v < 1e7) ? round((float)$v, 3) : null; }

/** Valida e grava a miniatura (data URL PNG). Retorna o nome do arquivo ou ''. */
function mod_save_thumb(int $id, ?string $dataUrl): string {
    if (!$dataUrl || !preg_match('#^data:image/png;base64,([A-Za-z0-9+/=]+)$#', $dataUrl, $m)) return '';
    if (strlen($m[1]) > MOD_THUMB_MAX * 4 / 3 + 8) return '';
    $bin = base64_decode($m[1], true);
    if ($bin === false || strlen($bin) > MOD_THUMB_MAX || strlen($bin) < 60 || substr($bin, 0, 8) !== "\x89PNG\r\n\x1a\n") return '';
    $dim = @getimagesizefromstring($bin);
    if (!$dim || $dim[2] !== IMAGETYPE_PNG || $dim[0] > 1024 || $dim[1] > 1024) return '';
    $name = $id . '.png';
    file_put_contents(mod_dir('thumbs') . '/' . $name, $bin);
    return $name;
}

function mod_row(array $r): array {
    $r['id'] = (int)$r['id']; $r['size'] = (int)$r['size'];
    $r['product_id'] = $r['product_id'] !== null ? (int)$r['product_id'] : null;
    $r['volume_cm3'] = $r['volume_cm3'] !== null ? (float)$r['volume_cm3'] : null;
    $r['dims'] = json_decode($r['dims_json'] ?: 'null', true);
    $r['tags'] = $r['tags'] === '' ? [] : explode(',', $r['tags']);
    $r['has_thumb'] = $r['thumb'] !== '';
    unset($r['file'], $r['dims_json'], $r['thumb']);
    return $r;
}

function mod_find(int $id): array {
    $st = db()->prepare('SELECT * FROM models WHERE id=?'); $st->execute([$id]);
    return $st->fetch() ?: fail('Modelo nao encontrado', 404);
}

function mod_stream(string $path, string $filename, bool $inline): never {
    if (!is_file($path)) fail('Arquivo nao encontrado no servidor', 404);
    while (ob_get_level()) ob_end_clean();
    header('Content-Type: application/octet-stream');
    header('X-Content-Type-Options: nosniff');
    header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . '; filename="' . str_replace('"', '', mod_clean_name($filename) ?: 'modelo') . '"');
    header('Content-Length: ' . filesize($path));
    header('Cache-Control: private, no-store');
    readfile($path); exit;
}

if (!in_array($a, ['mod_list', 'mod_upload', 'mod_update', 'mod_delete', 'mod_file', 'mod_thumb', 'mod_stats'], true)) return;
mod_migrate();
if (in_array($a, ['mod_file', 'mod_thumb'], true) && $_SERVER['REQUEST_METHOD'] !== 'GET') fail('Metodo invalido', 405);

switch ($a) {
case 'mod_list':
    $q = trim((string)($_GET['q'] ?? '')); $tag = mb_strtolower(trim((string)($_GET['tag'] ?? '')));
    $sql = 'SELECT m.*, p.name AS product_name FROM models m LEFT JOIN products p ON p.id=m.product_id';
    $par = [];
    if ($q !== '') { $sql .= ' WHERE m.name LIKE ? OR m.orig_name LIKE ? OR m.notes LIKE ? OR m.tags LIKE ?'; $par = array_fill(0, 4, '%' . $q . '%'); }
    $st = db()->prepare($sql . ' ORDER BY m.id DESC LIMIT 1000'); $st->execute($par);
    $rows = array_map(function ($r) { $p = $r['product_name']; $o = mod_row($r); $o['product_name'] = $p; return $o; }, $st->fetchAll());
    $all = [];
    foreach (db()->query("SELECT tags FROM models WHERE tags<>''") as $t) foreach (explode(',', $t['tags']) as $x) $all[$x] = ($all[$x] ?? 0) + 1;
    arsort($all);
    if ($tag !== '') $rows = array_values(array_filter($rows, fn($r) => in_array($tag, $r['tags'], true)));
    out(['models' => $rows, 'tags' => array_map(fn($k, $v) => ['tag' => (string)$k, 'n' => $v], array_keys($all), $all)]);

case 'mod_stats':
    $r = db()->query('SELECT COUNT(*) n, COALESCE(SUM(size),0) bytes FROM models')->fetch();
    $free = @disk_free_space(DATA);
    out(['count' => (int)$r['n'], 'bytes' => (int)$r['bytes'], 'free' => $free === false ? null : (int)$free, 'max_upload' => MOD_MAX]);

case 'mod_upload':
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('Metodo invalido', 405);
    $f = $_FILES['file'] ?? null;
    if (!$f) fail('Nenhum arquivo recebido (o arquivo pode ser maior que o limite do servidor)');
    $errs = [UPLOAD_ERR_INI_SIZE => 'Arquivo maior que o limite do servidor', UPLOAD_ERR_FORM_SIZE => 'Arquivo muito grande', UPLOAD_ERR_PARTIAL => 'Envio incompleto, tente de novo', UPLOAD_ERR_NO_FILE => 'Nenhum arquivo enviado'];
    if ($f['error'] !== UPLOAD_ERR_OK) fail($errs[$f['error']] ?? 'Falha no upload');
    if ($f['size'] > MOD_MAX) fail('Arquivo maior que ' . (MOD_MAX / 1048576) . ' MB');
    $orig = mod_clean_name((string)$f['name']) ?: 'modelo';
    $ext = strtolower(pathinfo($orig, PATHINFO_EXTENSION));
    if (!in_array($ext, MOD_EXT, true)) fail('Formato nao suportado. Use: ' . implode(', ', MOD_EXT));
    $head = (string)file_get_contents($f['tmp_name'], false, null, 0, 4);
    if (in_array($ext, ['3mf', 'zip'], true) && substr($head, 0, 2) !== 'PK') fail('Arquivo ' . strtoupper($ext) . ' invalido (nao e um pacote zip)');
    $stored = bin2hex(random_bytes(12)) . '.' . $ext;
    if (!move_uploaded_file($f['tmp_name'], mod_dir() . '/' . $stored)) fail('Nao foi possivel salvar o arquivo no servidor', 500);
    $name = trim((string)($_POST['name'] ?? '')); if ($name === '') $name = pathinfo($orig, PATHINFO_FILENAME);
    $pid = (int)($_POST['product_id'] ?? 0); if ($pid && !db()->query('SELECT 1 FROM products WHERE id=' . $pid)->fetchColumn()) $pid = 0;
    db()->prepare('INSERT INTO models(name,orig_name,ext,size,file,notes,tags,material,product_id,dims_json,volume_cm3,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        ->execute([mb_substr($name, 0, 120), $orig, $ext, (int)$f['size'], $stored, mb_substr((string)($_POST['notes'] ?? ''), 0, 2000), mod_tags((string)($_POST['tags'] ?? '')),
            mb_substr((string)($_POST['material'] ?? ''), 0, 40), $pid ?: null, mod_dims($_POST['dims_json'] ?? null), mod_vol($_POST['volume_cm3'] ?? null), now()]);
    $id = (int)db()->lastInsertId();
    $th = mod_save_thumb($id, $_POST['thumb'] ?? null);
    if ($th) db()->prepare('UPDATE models SET thumb=? WHERE id=?')->execute([$th, $id]);
    mod_audit('mod_upload', "$orig ({$f['size']} bytes)");
    out(['id' => $id]);

case 'mod_update':
    $d = input(); $id = (int)($d['id'] ?? 0); $m = mod_find($id);
    $name = array_key_exists('name', $d) ? trim((string)$d['name']) : $m['name']; if ($name === '') fail('Informe o nome');
    $notes = array_key_exists('notes', $d) ? mb_substr((string)$d['notes'], 0, 2000) : $m['notes'];
    $tags = array_key_exists('tags', $d) ? mod_tags((string)$d['tags']) : $m['tags'];
    $mat = array_key_exists('material', $d) ? mb_substr((string)$d['material'], 0, 40) : $m['material'];
    $pid = $m['product_id'];
    if (array_key_exists('product_id', $d)) { $pid = (int)$d['product_id']; if ($pid && !db()->query('SELECT 1 FROM products WHERE id=' . $pid)->fetchColumn()) $pid = 0; $pid = $pid ?: null; }
    $dims = array_key_exists('dims_json', $d) ? mod_dims(is_string($d['dims_json']) ? $d['dims_json'] : json_encode($d['dims_json'])) : $m['dims_json'];
    $vol = array_key_exists('volume_cm3', $d) ? mod_vol($d['volume_cm3']) : $m['volume_cm3'];
    $th = $m['thumb'];
    if (!empty($d['thumb'])) $th = mod_save_thumb($id, (string)$d['thumb']) ?: $th;
    db()->prepare('UPDATE models SET name=?,notes=?,tags=?,material=?,product_id=?,dims_json=?,volume_cm3=?,thumb=? WHERE id=?')
        ->execute([mb_substr($name, 0, 120), $notes, $tags, $mat, $pid, $dims, $vol, $th, $id]);
    out(['ok' => 1]);

case 'mod_delete':
    $id = (int)(input()['id'] ?? 0); $m = mod_find($id);
    @unlink(mod_dir() . '/' . basename($m['file']));
    if ($m['thumb'] !== '') @unlink(mod_dir('thumbs') . '/' . basename($m['thumb']));
    db()->prepare('DELETE FROM models WHERE id=?')->execute([$id]);
    mod_audit('mod_delete', $m['orig_name']);
    out(['ok' => 1]);

case 'mod_file':
    $m = mod_find((int)($_GET['id'] ?? 0));
    mod_stream(mod_dir() . '/' . basename($m['file']), $m['orig_name'], !empty($_GET['inline']));

case 'mod_thumb':
    $m = mod_find((int)($_GET['id'] ?? 0));
    if ($m['thumb'] === '') fail('Sem miniatura', 404);
    $p = mod_dir('thumbs') . '/' . basename($m['thumb']);
    if (!is_file($p)) fail('Sem miniatura', 404);
    while (ob_get_level()) ob_end_clean();
    header('Content-Type: image/png'); header('X-Content-Type-Options: nosniff'); header('Cache-Control: private, max-age=300'); header('Content-Length: ' . filesize($p));
    readfile($p); exit;
}
