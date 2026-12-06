<?php
// For Luna 3D Lab - nucleo: banco SQLite, helpers JSON, configuracoes e Pix
declare(strict_types=1);
date_default_timezone_set('America/Sao_Paulo');

ini_set('display_errors', '0');
ini_set('log_errors', '1');
define('ROOT', dirname(__DIR__));
define('DATA', rtrim(getenv('FORLUNA_DATA') ?: dirname(ROOT) . '/forluna-data', '/\\'));
define('UPLOADS', ROOT . '/uploads');
@mkdir(DATA, 0750, true);
ini_set('error_log', DATA . '/error.log');
set_exception_handler(function (Throwable $e) {
    error_log((string)$e);
    if (!headers_sent()) { http_response_code(500); header('Content-Type: application/json; charset=utf-8'); }
    echo json_encode(['error' => 'Erro interno. Tente novamente em instantes.']);
});
if (!headers_sent()) {
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: strict-origin-when-cross-origin');
    header('Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(self)');
    header('Cross-Origin-Opener-Policy: same-origin');
    if (!empty($_SERVER['HTTPS'])) header('Strict-Transport-Security: max-age=31536000; includeSubDomains');
}
@mkdir(DATA . '/files', 0755, true);
@mkdir(UPLOADS . '/chat', 0755, true);

function db(): PDO {
    static $pdo = null;
    if ($pdo) return $pdo;
    $new = !file_exists(DATA . '/loja.sqlite');
    $pdo = new PDO('sqlite:' . DATA . '/loja.sqlite');
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $pdo->exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
    $pdo->exec("
    CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS admins(id INTEGER PRIMARY KEY, user TEXT UNIQUE, hash TEXT);
    CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY, name TEXT, slug TEXT UNIQUE, sort INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS products(
      id INTEGER PRIMARY KEY, name TEXT, slug TEXT, description TEXT DEFAULT '', price REAL DEFAULT 0, old_price REAL,
      category_id INTEGER, images TEXT DEFAULT '[]', stock INTEGER, active INTEGER DEFAULT 1, featured INTEGER DEFAULT 0,
      made_to_order INTEGER DEFAULT 0, material TEXT DEFAULT '', ml_url TEXT DEFAULT '', amazon_url TEXT DEFAULT '',
      shopee_url TEXT DEFAULT '', created_at INTEGER);
    CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY, title TEXT, body TEXT, image TEXT DEFAULT '', published INTEGER DEFAULT 1, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS chats(id INTEGER PRIMARY KEY, token TEXT UNIQUE, name TEXT, phone TEXT, created_at INTEGER, last_at INTEGER,
      unread_admin INTEGER DEFAULT 0, closed INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, chat_id INTEGER, sender TEXT, type TEXT DEFAULT 'text', body TEXT, meta TEXT DEFAULT '{}', created_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_msg_chat ON messages(chat_id, id);
    CREATE TABLE IF NOT EXISTS login_codes(id INTEGER PRIMARY KEY, admin_id INTEGER, hash TEXT, exp INTEGER, tries INTEGER DEFAULT 0, sent INTEGER DEFAULT 0, last_sent INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS pw_resets(id INTEGER PRIMARY KEY, admin_id INTEGER, hash TEXT, exp INTEGER, tries INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS app_codes(id INTEGER PRIMARY KEY, admin_id INTEGER, hash TEXT, salt TEXT, exp INTEGER, tries INTEGER DEFAULT 0, last_sent INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS app_sessions(id INTEGER PRIMARY KEY, admin_id INTEGER, hash TEXT UNIQUE, created INTEGER, last_seen INTEGER, exp INTEGER, remember INTEGER DEFAULT 1, pwv INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS rate(k TEXT, ts INTEGER);
    CREATE INDEX IF NOT EXISTS idx_rate ON rate(k, ts);
    CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, code TEXT UNIQUE, chat_id INTEGER, name TEXT, phone TEXT, email TEXT, address TEXT,
      items TEXT, total REAL, shipping REAL DEFAULT 0, status TEXT DEFAULT 'novo', notes TEXT DEFAULT '', created_at INTEGER);
    ");
    if (!in_array('pw_ver', array_column($pdo->query('PRAGMA table_info(admins)')->fetchAll(), 'name'), true)) $pdo->exec('ALTER TABLE admins ADD COLUMN pw_ver INTEGER DEFAULT 0');
    if (!in_array('pwv', array_column($pdo->query('PRAGMA table_info(app_sessions)')->fetchAll(), 'name'), true)) $pdo->exec('ALTER TABLE app_sessions ADD COLUMN pwv INTEGER DEFAULT 0');
    if (!in_array('notified_at', array_column($pdo->query('PRAGMA table_info(chats)')->fetchAll(), 'name'), true)) $pdo->exec('ALTER TABLE chats ADD COLUMN notified_at INTEGER DEFAULT 0');
    if ($new) seed($pdo);
    // instalacoes antigas: garante os padroes do aviso por e-mail / app de chat
    if (!$pdo->query("SELECT 1 FROM settings WHERE k='notify_email'")->fetchColumn())
        $pdo->exec("INSERT OR IGNORE INTO settings(k,v) VALUES('notify_email','lucas.arueira@icloud.com'),('site_url','https://forluna3dlab.com.br')");
    return $pdo;
}

function seed(PDO $pdo): void {
    $defaults = [
        'store_name' => 'For Luna 3D Lab', 'tagline' => 'Do Sol à Lua, imprimimos o seu universo em 3D',
        'hero_title' => 'Seu universo, impresso em 3D', 'hero_sub' => 'Peças decorativas, utilidades, action figures e projetos sob medida. Fale com a gente no chat e feche seu pedido em minutos.',
        'whatsapp' => '', 'instagram' => '', 'email' => '', 'notice' => 'Frete para todo o Brasil • Pagamento via Pix com 5% de desconto',
        'pix_key' => '', 'pix_name' => 'FOR LUNA 3D LAB', 'pix_city' => 'BRASIL', 'pix_discount' => '5', 'pay_link' => '',
        'price_gram' => '0.45', 'price_hour' => '3.5', 'min_quote' => '25', 'chat_greeting' => 'Olá! 🌙 Bem-vindo(a) à For Luna 3D Lab. Como podemos ajudar?',
        'about' => 'Oi, eu sou o Lucas! Sou engenheiro da computação e trabalho com impressão 3D desde 2023.\n\nTudo começou como curiosidade: passava os dias programando e sentia falta de transformar o que eu criava em algo que desse para segurar na mão. Comprei minha primeira impressora, errei muito (camadas tortas, filamento embolado, madrugadas de calibragem) e cada peça que saía certa me deixava mais apaixonado pelo processo.\n\nAos poucos, amigos começaram a pedir chaveiros, vasos e suportes, e dali nasceu a For Luna 3D Lab. O nome vem da ideia do logo: o Sol é a energia de criar, a Lua é a calma de acertar cada detalhe.\n\nHoje trabalho com PLA e PETG e cuido de cada pedido pessoalmente, da modelagem ao acabamento e à embalagem. Tem uma ideia, uma peça quebrada ou um presente diferente em mente? Me chama no chat que a gente tira do papel!',
        'notify_email' => 'lucas.arueira@icloud.com', 'site_url' => 'https://forluna3dlab.com.br',
    ];
    $st = $pdo->prepare('INSERT OR IGNORE INTO settings(k,v) VALUES(?,?)');
    foreach ($defaults as $k => $v) $st->execute([$k, $v]);
    foreach (['Decoração', 'Utilidades', 'Colecionáveis', 'Chaveiros', 'Sob encomenda'] as $i => $c)
        $pdo->prepare('INSERT INTO categories(name,slug,sort) VALUES(?,?,?)')->execute([$c, slugify($c), $i]);
}

function ascii(string $s): string {
    $s = strtr($s, ['á'=>'a','à'=>'a','â'=>'a','ã'=>'a','ä'=>'a','é'=>'e','ê'=>'e','è'=>'e','ë'=>'e','í'=>'i','ì'=>'i','î'=>'i','ó'=>'o','ô'=>'o','õ'=>'o','ò'=>'o','ö'=>'o','ú'=>'u','ù'=>'u','û'=>'u','ü'=>'u','ç'=>'c','ñ'=>'n',
        'Á'=>'A','À'=>'A','Â'=>'A','Ã'=>'A','Ä'=>'A','É'=>'E','Ê'=>'E','È'=>'E','Í'=>'I','Ó'=>'O','Ô'=>'O','Õ'=>'O','Ö'=>'O','Ú'=>'U','Ü'=>'U','Ç'=>'C','Ñ'=>'N']);
    if (function_exists('iconv')) { $r = @iconv('UTF-8', 'ASCII//IGNORE', $s); if ($r !== false) return $r; }
    return preg_replace('/[^ -~]/', '', $s);
}

function slugify(string $s): string {
    $s = ascii($s);
    $s = strtolower(trim(preg_replace('/[^A-Za-z0-9]+/', '-', $s), '-'));
    return $s ?: 'item';
}

function setting(string $k, string $d = ''): string {
    static $cache = null;
    if ($cache === null) { $cache = []; foreach (db()->query('SELECT k,v FROM settings') as $r) $cache[$r['k']] = $r['v']; }
    return $cache[$k] ?? $d;
}

function public_settings(): array {
    $keys = ['quote_email', 'store_name','tagline','hero_title','hero_sub','whatsapp','instagram','email','notice','pix_discount','price_gram','price_hour','min_quote','chat_greeting','about'];
    $o = []; foreach ($keys as $k) $o[$k] = setting($k, $k === 'quote_email' ? 'orcamento@forluna3dlab.com.br' : '');
    foreach (['ml_store', 'amazon_store', 'shopee_store'] as $k) $o[$k] = https_url(setting($k));
    $o['pix_enabled'] = setting('pix_key') !== '';
    return $o;
}

function out($data, int $code = 200): never {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function fail(string $msg, int $code = 400): never { out(['error' => $msg], $code); }

function input(): array {
    static $in = null;
    if ($in !== null) return $in;
    $raw = file_get_contents('php://input');
    $j = $raw ? json_decode($raw, true) : null;
    return $in = is_array($j) ? $j : $_POST;
}

function now(): int { return time(); }

// ---------- Pix (BR Code estatico) ----------
function pix_field(string $id, string $val): string { return $id . str_pad((string)strlen($val), 2, '0', STR_PAD_LEFT) . $val; }
function pix_clean(string $s, int $max): string {
    $s = ascii($s);
    return strtoupper(substr(trim(preg_replace('/[^A-Za-z0-9 ]/', '', $s)), 0, $max));
}
function crc16(string $s): string {
    $crc = 0xFFFF;
    for ($i = 0, $n = strlen($s); $i < $n; $i++) {
        $crc ^= ord($s[$i]) << 8;
        for ($b = 0; $b < 8; $b++) $crc = ($crc & 0x8000) ? (($crc << 1) ^ 0x1021) & 0xFFFF : ($crc << 1) & 0xFFFF;
    }
    return strtoupper(str_pad(dechex($crc), 4, '0', STR_PAD_LEFT));
}
function pix_payload(string $key, float $amount, string $name, string $city, string $txid = '***'): string {
    $acct = pix_field('00', 'BR.GOV.BCB.PIX') . pix_field('01', $key);
    $p = pix_field('00', '01') . pix_field('01', '12') . pix_field('26', $acct) . pix_field('52', '0000') . pix_field('53', '986');
    if ($amount > 0) $p .= pix_field('54', number_format($amount, 2, '.', ''));
    $p .= pix_field('58', 'BR') . pix_field('59', pix_clean($name, 25) ?: 'LOJA') . pix_field('60', pix_clean($city, 15) ?: 'BRASIL');
    $p .= pix_field('62', pix_field('05', preg_replace('/[^A-Za-z0-9]/', '', $txid) ?: '***'));
    $p .= '6304';
    return $p . crc16($p);
}

// ---------- Imagens ----------
function save_image(array $file, string $dir = '', int $max = 1600, bool $mark = false): string {
    if (($file['error'] ?? 1) !== UPLOAD_ERR_OK) fail('Falha no upload');
    if ($file['size'] > 12 * 1024 * 1024) fail('Imagem muito grande (max 12MB)');
    $mime = (new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
    $gi = @getimagesize($file['tmp_name']);
    if (!$gi || $gi[0] < 1 || $gi[1] < 1 || $gi[0] * $gi[1] > 36000000) fail('Imagem invalida ou grande demais (max 36 megapixels)');
    $src = match ($mime) {
        'image/jpeg' => @imagecreatefromjpeg($file['tmp_name']),
        'image/png' => @imagecreatefrompng($file['tmp_name']),
        'image/webp' => @imagecreatefromwebp($file['tmp_name']),
        'image/gif' => @imagecreatefromgif($file['tmp_name']),
        default => fail('Formato de imagem nao suportado'),
    };
    if (!$src) fail('Imagem invalida');
    $w = imagesx($src); $h = imagesy($src);
    if (max($w, $h) > $max) {
        $r = $max / max($w, $h); $nw = (int)($w * $r); $nh = (int)($h * $r);
        $dst = imagecreatetruecolor($nw, $nh); imagealphablending($dst, false); imagesavealpha($dst, true);
        imagecopyresampled($dst, $src, 0, 0, 0, 0, $nw, $nh, $w, $h); $src = $dst;
    }
    if ($mark) watermark($src);
    $sub = $dir ? trim($dir, '/') . '/' : '';
    $name = $sub . bin2hex(random_bytes(8)) . '.webp';
    imagewebp($src, UPLOADS . '/' . $name, 85);
    return 'uploads/' . $name;
}

function img_ver(string $u): string {
    if ($u === '' || !str_starts_with($u, 'uploads/') || str_contains($u, '..')) return $u;
    $t = @filemtime(ROOT . '/' . $u);
    return $t ? $u . '?v=' . $t : $u;
}

function brl(float $v): string { return 'R$ ' . number_format($v, 2, ',', '.'); }

// ---------- Seguranca: IP, limite de taxa, URLs ----------
function client_ip(): string { return $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0'; }

/** Retorna false se o IP passou de $limit usos do bucket em $window segundos; registra o uso quando $count. */
function rate_ok(string $bucket, int $limit, int $window, bool $count = true): bool {
    $ip = client_ip();
    if ($ip === '127.0.0.1' || $ip === '::1') return true; // desenvolvimento local
    $k = $bucket . '|' . $ip; $pdo = db();
    if (mt_rand(1, 50) === 1) $pdo->prepare('DELETE FROM rate WHERE ts<?')->execute([now() - 86400]);
    $st = $pdo->prepare('SELECT COUNT(*) FROM rate WHERE k=? AND ts>?'); $st->execute([$k, now() - $window]);
    if ((int)$st->fetchColumn() >= $limit) return false;
    if ($count) $pdo->prepare('INSERT INTO rate(k,ts) VALUES(?,?)')->execute([$k, now()]);
    return true;
}
function rate_or_fail(string $bucket, int $limit, int $window): void {
    if (!rate_ok($bucket, $limit, $window)) fail('Muitas tentativas. Aguarde um pouco e tente de novo.', 429);
}
function https_url(string $u): string { $u = trim($u); return preg_match('#^https://[^\s<>"\']+$#i', $u) ? $u : ''; }

// ---------- E-mail (SMTP se existir DATA/mail.json, senao mail() do servidor) ----------
function send_mail(string $to, string $subject, string $text): bool {
    $to = trim($to);
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) { error_log('send_mail: destinatario invalido'); return false; } // recusa CR/LF e lixo
    if ($log = getenv('FORLUNA_MAILLOG')) { file_put_contents($log, $subject . "
" . $text, FILE_APPEND); return true; } // teste local
    $cfgFile = DATA . '/mail.json';
    $cfg = is_file($cfgFile) ? (json_decode((string)file_get_contents($cfgFile), true) ?: []) : [];
    $from = filter_var((string)($cfg['from'] ?? ''), FILTER_VALIDATE_EMAIL) ?: 'verifica@forluna3dlab.com.br';
    $name = 'For Luna 3D Lab';
    $head = "From: =?UTF-8?B?" . base64_encode($name) . "?= <$from>\r\nReply-To: $from\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\nX-Mailer: ForLuna";
    $subj = '=?UTF-8?B?' . base64_encode($subject) . '?=';
    $body = chunk_split(base64_encode($text));
    if (empty($cfg['host']) || empty($cfg['pass'])) return @mail($to, $subj, $body, $head, '-f' . $from);
    $port = (int)($cfg['port'] ?? 465);
    $s = @stream_socket_client(($port === 465 ? 'ssl://' : 'tcp://') . $cfg['host'] . ':' . $port, $en, $es, 15);
    if (!$s) { error_log("smtp connect: $es"); return false; }
    stream_set_timeout($s, 15);
    $rd = function () use ($s) { $o = ''; while (($l = fgets($s, 515)) !== false) { $o .= $l; if (strlen($l) < 4 || $l[3] === ' ') break; } return $o; };
    $cmd = function (string $c, string $ok) use ($s, $rd) { fwrite($s, $c . "\r\n"); return str_starts_with($rd(), $ok); };
    $rd();
    $good = $cmd('EHLO forluna', '250') && $cmd('AUTH LOGIN', '334') && $cmd(base64_encode(preg_replace('/[\r\n]/', '', (string)($cfg['user'] ?? $from))), '334') && $cmd(base64_encode(preg_replace('/[\r\n]/', '', (string)$cfg['pass'])), '235')
        && $cmd("MAIL FROM:<$from>", '250') && $cmd("RCPT TO:<$to>", '250') && $cmd('DATA', '354');
    if ($good) { fwrite($s, "To: <$to>\r\nSubject: $subj\r\nDate: " . date('r') . "\r\n$head\r\n\r\n" . $body . "\r\n.\r\n"); $good = str_starts_with($rd(), '250'); }
    @fwrite($s, "QUIT\r\n"); fclose($s);
    if (!$good) error_log('smtp: falha no envio');
    return $good;
}

/** Marca d'agua (logo) no canto inferior direito; ocupa ~22% da largura. */
function watermark(GdImage &$img): void {
    $f = ROOT . '/assets/watermark.png';
    if (!is_file($f) || !($wm = @imagecreatefrompng($f))) return;
    if (!imageistruecolor($img)) imagepalettetotruecolor($img);
    imagealphablending($img, true);
    $w = imagesx($img); $h = imagesy($img);
    $tw = (int)max(90, min($w * 0.22, 420)); $th = (int)($tw * imagesy($wm) / imagesx($wm));
    $m = (int)max(8, $w * 0.025);
    imagecopyresampled($img, $wm, $w - $tw - $m, $h - $th - $m, 0, 0, $tw, $th, imagesx($wm), imagesy($wm));
}

// ---------- Aviso por e-mail de mensagem nova no chat ----------
/** Agenda o aviso para DEPOIS da resposta ao cliente (nao atrasa o chat). Limites: 1 e-mail/conversa a cada 10 min e 20/hora no total. */
function notify_admin(int $chatId, string $preview): void {
    register_shutdown_function(function () use ($chatId, $preview) {
        if (function_exists('fastcgi_finish_request')) @fastcgi_finish_request();
        elseif (function_exists('litespeed_finish_request')) @litespeed_finish_request();
        try { notify_admin_now($chatId, $preview); } catch (Throwable $e) { error_log('notify_admin: ' . $e); }
    });
}
function notify_admin_now(int $chatId, string $preview): void {
    $to = trim(setting('notify_email'));
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) return;
    $pdo = db(); $now = now();
    // reserva o direito de avisar esta conversa (atomico: evita e-mails duplicados em mensagens simultaneas)
    $claim = $pdo->prepare('UPDATE chats SET notified_at=? WHERE id=? AND (notified_at IS NULL OR notified_at < ?)');
    $claim->execute([$now, $chatId, $now - 600]);
    if ($claim->rowCount() === 0) return;
    $cnt = $pdo->prepare("SELECT COUNT(*) FROM rate WHERE k='notify_all' AND ts>?"); $cnt->execute([$now - 3600]);
    if ((int)$cnt->fetchColumn() >= 20) return;
    $pdo->prepare("INSERT INTO rate(k,ts) VALUES('notify_all',?)")->execute([$now]);
    $c = $pdo->prepare('SELECT name,phone FROM chats WHERE id=?'); $c->execute([$chatId]); $c = $c->fetch();
    if (!$c) return;
    $clean = fn(string $s, int $n) => mb_substr(trim(preg_replace('/\s+/u', ' ', preg_replace('/[\x00-\x1F\x7F]/u', ' ', strip_tags($s)))), 0, $n);
    $name = $clean((string)$c['name'], 60) ?: 'Cliente';
    $url = rtrim(https_url(setting('site_url')) ?: 'https://forluna3dlab.com.br', '/') . '/chat/'; // nunca derivado de HTTP_HOST
    send_mail($to, "Nova mensagem de $name no chat",
        "Você recebeu uma nova mensagem na loja.\n\nCliente: $name" . ($c['phone'] ? "\nTelefone: " . $clean((string)$c['phone'], 30) : '') .
        "\n\nMensagem:\n" . $clean($preview, 200) . "\n\nResponda pelo app de chat:\n$url\n\n(Você recebe no máximo 1 aviso a cada 10 minutos por conversa.)\n");
}
