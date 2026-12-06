<?php
// Feed privado de projetos (estilo Instagram pessoal) no Planner do admin.
// Incluido por admin/planner.php (sessao + CSRF ja validados por admin/api.php). Rotas feed_*.
// As fotos ficam em DATA/feed (fora do public_html) e so saem pela rota autenticada feed_img.
if (!defined('ROOT')) { http_response_code(404); exit; }

const FEED_ROUTES = ['feed_list', 'feed_save', 'feed_update', 'feed_delete', 'feed_toggle', 'feed_tags', 'feed_profile_get', 'feed_profile_save', 'feed_img'];
const FEED_MAX_FILES = 10;
const FEED_MAX_BYTES = 15 * 1024 * 1024;
const FEED_PAGE = 12;

if (!in_array($a, FEED_ROUTES, true)) return;

function feed_dir(): string {
    $d = DATA . '/feed';
    if (!is_dir($d)) @mkdir($d, 0750, true);
    return $d;
}

function feed_migrate(): void {
    db()->exec("
    CREATE TABLE IF NOT EXISTS feed_posts(id INTEGER PRIMARY KEY, caption TEXT DEFAULT '', taken_at INTEGER, place TEXT DEFAULT '', model_id INTEGER, product_id INTEGER,
        order_code TEXT DEFAULT '', is_project INTEGER DEFAULT 0, favorite INTEGER DEFAULT 0, saved INTEGER DEFAULT 0, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS feed_images(id INTEGER PRIMARY KEY, post_id INTEGER, file TEXT, thumb TEXT, w INTEGER, h INTEGER, pos INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS feed_profile(k TEXT PRIMARY KEY, v TEXT);
    CREATE INDEX IF NOT EXISTS idx_feed_posts_taken ON feed_posts(taken_at);
    CREATE INDEX IF NOT EXISTS idx_feed_images_post ON feed_images(post_id, pos);");
}

function feed_audit(string $action, string $detail): void {
    try {
        $f = dirname(__DIR__) . '/inc/erp_schema.php';
        if (!function_exists('erp_audit') && is_file($f)) { require_once $f; if (function_exists('erp_migrate')) erp_migrate(); }
        if (function_exists('erp_audit')) erp_audit($action, $detail);
    } catch (Throwable $e) { error_log('feed_audit: ' . $e->getMessage()); }
}

function feed_q(string $sql, array $p = []): array { $st = db()->prepare($sql); $st->execute($p); return $st->fetchAll(); }
function feed_one(string $sql, array $p = []): ?array { $st = db()->prepare($sql); $st->execute($p); return $st->fetch() ?: null; }

/** Aceita 'YYYY-MM-DD' ou 'YYYY-MM-DDTHH:MM' (horario de Sao Paulo); devolve timestamp. */
function feed_ts($s): int {
    $s = is_string($s) ? trim($s) : '';
    if ($s === '') return now();
    if (preg_match('/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/', $s, $m) && checkdate((int)$m[2], (int)$m[3], (int)$m[1])) {
        $t = mktime(isset($m[4]) ? (int)$m[4] : 12, isset($m[5]) ? (int)$m[5] : 0, 0, (int)$m[2], (int)$m[3], (int)$m[1]);
        if ($t !== false && $t > 0) return min($t, now() + 86400);
    }
    return now();
}

function feed_tags_of(string $caption): array {
    preg_match_all('/#([\p{L}\p{N}_]+)/u', $caption, $m);
    $o = [];
    foreach ($m[1] as $t) $o[mb_strtolower($t)] = true;
    return array_keys($o);
}

/** Le a foto, corrige a rotacao EXIF, reduz e grava .webp (grande + miniatura) em DATA/feed. */
function feed_store_image(array $f): array {
    if (($f['error'] ?? 1) !== UPLOAD_ERR_OK) fail('Falha no envio de uma das fotos');
    if ($f['size'] > FEED_MAX_BYTES) fail('Cada foto pode ter no maximo 15 MB');
    $mime = (new finfo(FILEINFO_MIME_TYPE))->file($f['tmp_name']);
    @ini_set('memory_limit', '512M');
    $src = match ($mime) {
        'image/jpeg' => @imagecreatefromjpeg($f['tmp_name']),
        'image/png' => @imagecreatefrompng($f['tmp_name']),
        'image/webp' => @imagecreatefromwebp($f['tmp_name']),
        'image/gif' => @imagecreatefromgif($f['tmp_name']),
        default => fail('Formato nao suportado (use JPG, PNG, WebP ou GIF)'),
    };
    if (!$src) fail('Imagem invalida ou corrompida');
    if ($mime === 'image/jpeg' && function_exists('exif_read_data')) {
        $ex = @exif_read_data($f['tmp_name']);
        $rot = [3 => 180, 6 => -90, 8 => 90][$ex['Orientation'] ?? 1] ?? 0;
        if ($rot) { $r = imagerotate($src, $rot, 0); if ($r) $src = $r; }
    }
    if (!imageistruecolor($src)) imagepalettetotruecolor($src);
    $w = imagesx($src); $h = imagesy($src);
    if ($w < 1 || $h < 1) fail('Imagem invalida');
    $scale = function ($img, int $max) use (&$w, &$h) {
        if (max($w, $h) <= $max) return [$img, $w, $h];
        $r = $max / max($w, $h); $nw = max(1, (int)round($w * $r)); $nh = max(1, (int)round($h * $r));
        $d = imagecreatetruecolor($nw, $nh); imagealphablending($d, false); imagesavealpha($d, true);
        imagecopyresampled($d, $img, 0, 0, 0, 0, $nw, $nh, $w, $h);
        return [$d, $nw, $nh];
    };
    [$big, $bw, $bh] = $scale($src, 2000);
    [$thumb] = $scale($src, 480);
    $name = bin2hex(random_bytes(12));
    $dir = feed_dir();
    if (!imagewebp($big, "$dir/$name.webp", 88) || !imagewebp($thumb, "$dir/t_$name.webp", 82)) { @unlink("$dir/$name.webp"); @unlink("$dir/t_$name.webp"); fail('Nao foi possivel salvar a foto'); }
    return ['file' => "$name.webp", 'thumb' => "t_$name.webp", 'w' => $bw, 'h' => $bh];
}

function feed_rm_files(array $imgs): void {
    $dir = feed_dir();
    foreach ($imgs as $i) { @unlink($dir . '/' . basename((string)$i['file'])); @unlink($dir . '/' . basename((string)$i['thumb'])); }
}

function feed_link_int($v): ?int { $v = (int)$v; return $v > 0 ? $v : null; }

function feed_post_out(array $p, array $imgs, array $names): array {
    $mid = $p['model_id'] !== null ? (int)$p['model_id'] : null; $pid = $p['product_id'] !== null ? (int)$p['product_id'] : null;
    return [
        'id' => (int)$p['id'], 'caption' => (string)$p['caption'], 'taken_at' => (int)$p['taken_at'], 'place' => (string)$p['place'],
        'model_id' => $mid, 'model_name' => $mid ? ($names['m'][$mid] ?? null) : null, 'product_id' => $pid, 'product_name' => $pid ? ($names['p'][$pid] ?? null) : null,
        'order_code' => (string)$p['order_code'], 'is_project' => (int)$p['is_project'], 'favorite' => (int)$p['favorite'], 'saved' => (int)$p['saved'],
        'tags' => feed_tags_of((string)$p['caption']),
        'images' => array_map(fn($i) => ['id' => (int)$i['id'], 'w' => (int)$i['w'], 'h' => (int)$i['h']], $imgs),
    ];
}

function feed_names(array $posts): array {
    $m = $p = [];
    $mids = array_values(array_unique(array_filter(array_map(fn($x) => $x['model_id'], $posts))));
    $pids = array_values(array_unique(array_filter(array_map(fn($x) => $x['product_id'], $posts))));
    if ($mids && feed_one("SELECT name FROM sqlite_master WHERE type='table' AND name='models'"))
        foreach (feed_q('SELECT id,name FROM models WHERE id IN (' . implode(',', array_map('intval', $mids)) . ')') as $r) $m[(int)$r['id']] = $r['name'];
    if ($pids) foreach (feed_q('SELECT id,name FROM products WHERE id IN (' . implode(',', array_map('intval', $pids)) . ')') as $r) $p[(int)$r['id']] = $r['name'];
    return ['m' => $m, 'p' => $p];
}

feed_migrate();
$isGet = ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET';
if (in_array($a, ['feed_list', 'feed_tags', 'feed_profile_get', 'feed_img'], true) && !$isGet) fail('Metodo invalido', 405);
if (!in_array($a, ['feed_list', 'feed_tags', 'feed_profile_get', 'feed_img'], true) && $isGet) fail('Metodo invalido', 405);

switch ($a) {
case 'feed_list':
    $where = []; $par = [];
    if (!empty($_GET['fav'])) $where[] = 'favorite=1';
    if (!empty($_GET['saved'])) $where[] = 'saved=1';
    if (!empty($_GET['project'])) $where[] = 'is_project=1';
    $month = (string)($_GET['month'] ?? '');
    if (preg_match('/^(\d{4})-(\d{2})$/', $month, $mm) && (int)$mm[2] >= 1 && (int)$mm[2] <= 12) {
        $where[] = 'taken_at>=? AND taken_at<?'; $par[] = mktime(0, 0, 0, (int)$mm[2], 1, (int)$mm[1]); $par[] = mktime(0, 0, 0, (int)$mm[2] + 1, 1, (int)$mm[1]);
    }
    $q = trim((string)($_GET['q'] ?? ''));
    if ($q !== '') { $esc = addcslashes($q, '%_\\'); $where[] = "(caption LIKE ? ESCAPE '\\' OR place LIKE ? ESCAPE '\\' OR order_code LIKE ? ESCAPE '\\')"; array_push($par, "%$esc%", "%$esc%", "%$esc%"); }
    $tag = mb_strtolower(ltrim(trim((string)($_GET['tag'] ?? '')), '#'));
    if ($tag !== '') { $esc = addcslashes($tag, '%_\\'); $where[] = "caption LIKE ? ESCAPE '\\'"; $par[] = "%#$esc%"; }
    $rows = feed_q('SELECT * FROM feed_posts' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY taken_at DESC, id DESC LIMIT 5000', $par);
    if ($tag !== '') $rows = array_values(array_filter($rows, fn($r) => in_array($tag, feed_tags_of((string)$r['caption']), true)));
    $offset = max(0, (int)($_GET['offset'] ?? 0)); $limit = max(1, min(48, (int)($_GET['limit'] ?? FEED_PAGE)));
    $slice = array_slice($rows, $offset, $limit);
    $imgs = [];
    if ($slice) {
        $ids = implode(',', array_map(fn($r) => (int)$r['id'], $slice));
        foreach (feed_q("SELECT * FROM feed_images WHERE post_id IN ($ids) ORDER BY pos, id") as $i) $imgs[(int)$i['post_id']][] = $i;
    }
    $names = feed_names($slice);
    $st = feed_one('SELECT COUNT(*) AS posts, COALESCE(SUM(is_project),0) AS projects, COALESCE(SUM(favorite),0) AS favs, COALESCE(SUM(saved),0) AS saved FROM feed_posts');
    $st['photos'] = (int)(feed_one('SELECT COUNT(*) AS n FROM feed_images')['n'] ?? 0);
    $months = array_map(fn($r) => $r['m'], feed_q("SELECT strftime('%Y-%m', taken_at, 'unixepoch', 'localtime') AS m FROM feed_posts GROUP BY m ORDER BY m DESC LIMIT 36"));
    out(['posts' => array_map(fn($r) => feed_post_out($r, $imgs[(int)$r['id']] ?? [], $names), $slice), 'total' => count($rows), 'more' => $offset + $limit < count($rows),
         'stats' => array_map('intval', $st), 'months' => $months]);

case 'feed_save':
    $files = [];
    $up = $_FILES['images'] ?? ($_FILES['image'] ?? null);
    if ($up) {
        if (is_array($up['name'])) foreach ($up['name'] as $k => $_) $files[] = ['name' => $up['name'][$k], 'tmp_name' => $up['tmp_name'][$k], 'error' => $up['error'][$k], 'size' => $up['size'][$k]];
        else $files[] = $up;
    }
    $files = array_values(array_filter($files, fn($f) => ($f['error'] ?? 0) !== UPLOAD_ERR_NO_FILE));
    if (!$files) fail('Escolha ao menos uma foto');
    if (count($files) > FEED_MAX_FILES) fail('No maximo ' . FEED_MAX_FILES . ' fotos por post');
    $saved = [];
    try {
        foreach ($files as $f) $saved[] = feed_store_image($f);
    } catch (Throwable $e) { feed_rm_files($saved); throw $e; }
    $caption = mb_substr(trim((string)($_POST['caption'] ?? '')), 0, 2200);
    $pdo = db();
    $pdo->prepare('INSERT INTO feed_posts(caption,taken_at,place,model_id,product_id,order_code,is_project,created_at) VALUES(?,?,?,?,?,?,?,?)')->execute([
        $caption, feed_ts($_POST['taken_at'] ?? ''), mb_substr(trim((string)($_POST['place'] ?? '')), 0, 80), feed_link_int($_POST['model_id'] ?? 0), feed_link_int($_POST['product_id'] ?? 0),
        mb_substr(trim((string)($_POST['order_code'] ?? '')), 0, 30), !empty($_POST['is_project']) && $_POST['is_project'] !== '0' ? 1 : 0, now()]);
    $pid = (int)$pdo->lastInsertId();
    $ins = $pdo->prepare('INSERT INTO feed_images(post_id,file,thumb,w,h,pos) VALUES(?,?,?,?,?,?)');
    foreach ($saved as $i => $s) $ins->execute([$pid, $s['file'], $s['thumb'], $s['w'], $s['h'], $i]);
    feed_audit('feed_save', "post $pid (" . count($saved) . ' foto(s))');
    out(['ok' => 1, 'id' => $pid, 'photos' => count($saved)]);

case 'feed_update':
    $d = input(); $id = (int)($d['id'] ?? 0);
    if (!feed_one('SELECT id FROM feed_posts WHERE id=?', [$id])) fail('Post nao encontrado', 404);
    db()->prepare('UPDATE feed_posts SET caption=?, taken_at=?, place=?, model_id=?, product_id=?, order_code=?, is_project=? WHERE id=?')->execute([
        mb_substr(trim((string)($d['caption'] ?? '')), 0, 2200), feed_ts($d['taken_at'] ?? ''), mb_substr(trim((string)($d['place'] ?? '')), 0, 80),
        feed_link_int($d['model_id'] ?? 0), feed_link_int($d['product_id'] ?? 0), mb_substr(trim((string)($d['order_code'] ?? '')), 0, 30), !empty($d['is_project']) ? 1 : 0, $id]);
    feed_audit('feed_update', "post $id");
    out(['ok' => 1]);

case 'feed_delete':
    $id = (int)(input()['id'] ?? 0);
    if (!feed_one('SELECT id FROM feed_posts WHERE id=?', [$id])) fail('Post nao encontrado', 404);
    feed_rm_files(feed_q('SELECT file,thumb FROM feed_images WHERE post_id=?', [$id]));
    db()->prepare('DELETE FROM feed_images WHERE post_id=?')->execute([$id]);
    db()->prepare('DELETE FROM feed_posts WHERE id=?')->execute([$id]);
    feed_audit('feed_delete', "post $id");
    out(['ok' => 1]);

case 'feed_toggle':
    $d = input(); $id = (int)($d['id'] ?? 0); $field = (string)($d['field'] ?? '');
    if (!in_array($field, ['favorite', 'saved'], true)) fail('Campo invalido');
    $p = feed_one("SELECT $field AS v FROM feed_posts WHERE id=?", [$id]); if (!$p) fail('Post nao encontrado', 404);
    $val = array_key_exists('value', $d) ? (!empty($d['value']) ? 1 : 0) : ($p['v'] ? 0 : 1);
    db()->prepare("UPDATE feed_posts SET $field=? WHERE id=?")->execute([$val, $id]);
    out(['ok' => 1, 'value' => $val]);

case 'feed_tags':
    $cnt = [];
    foreach (feed_q("SELECT caption FROM feed_posts WHERE caption LIKE '%#%'") as $r) foreach (feed_tags_of((string)$r['caption']) as $t) $cnt[$t] = ($cnt[$t] ?? 0) + 1;
    arsort($cnt);
    $o = []; foreach (array_slice($cnt, 0, 30, true) as $t => $n) $o[] = ['tag' => (string)$t, 'n' => $n];
    out(['tags' => $o]);

case 'feed_profile_get':
    $p = []; foreach (feed_q('SELECT k,v FROM feed_profile') as $r) $p[$r['k']] = $r['v'];
    out(['name' => $p['name'] ?? setting('store_name', 'For Luna 3D Lab'), 'bio' => $p['bio'] ?? 'For Luna 3D Lab • nossos projetos']);

case 'feed_profile_save':
    $d = input();
    $st = db()->prepare('INSERT INTO feed_profile(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v');
    $st->execute(['name', mb_substr(trim((string)($d['name'] ?? '')), 0, 40)]);
    $st->execute(['bio', mb_substr(trim((string)($d['bio'] ?? '')), 0, 200)]);
    out(['ok' => 1]);

case 'feed_img':
    $i = feed_one('SELECT * FROM feed_images WHERE id=?', [(int)($_GET['id'] ?? 0)]);
    if (!$i) fail('Imagem nao encontrada', 404);
    $thumb = ($_GET['size'] ?? 'full') === 'thumb';
    $path = feed_dir() . '/' . basename((string)($thumb ? $i['thumb'] : $i['file']));
    if (!is_file($path)) fail('Arquivo nao encontrado no servidor', 404);
    $etag = '"' . md5($path . filesize($path) . filemtime($path)) . '"';
    while (ob_get_level()) ob_end_clean();
    header('ETag: ' . $etag);
    header('Cache-Control: private, max-age=86400');
    header('X-Content-Type-Options: nosniff');
    if (($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === $etag) { http_response_code(304); exit; }
    header('Content-Type: image/webp');
    if (!empty($_GET['download'])) header('Content-Disposition: attachment; filename="forluna-projeto-' . (int)$i['id'] . '.webp"');
    header('Content-Length: ' . filesize($path));
    readfile($path); exit;
}
