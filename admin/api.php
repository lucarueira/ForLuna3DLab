<?php
// API do painel administrativo (sessao + CSRF)
require dirname(__DIR__) . '/inc/bootstrap.php';

header('Cache-Control: no-store');
ini_set('session.use_strict_mode', '1');
ini_set('session.gc_maxlifetime', '43200');
session_name('flsess');
session_set_cookie_params(['httponly' => true, 'samesite' => 'Strict', 'secure' => !empty($_SERVER['HTTPS']), 'path' => '/']);
session_start();
// app de chat (/chat/): sessao propria por cookie (30 dias), escopo restrito, revalidada no banco a cada requisicao
// (cai sozinha se a senha do admin mudar: pwv gravado na criacao precisa ser igual a admins.pw_ver)
if (($_SESSION['scope'] ?? '') === 'chat') $_SESSION = [];
$appTok = (string)($_COOKIE['flapp'] ?? '');
if (empty($_SESSION['admin']) && preg_match('/^[a-f0-9]{48}$/', $appTok)) {
    $aq = db()->prepare('SELECT s.id AS sid, s.remember, s.last_seen, a.id, a.user, a.pw_ver FROM app_sessions s JOIN admins a ON a.id=s.admin_id WHERE s.hash=? AND s.exp>? AND s.pwv=a.pw_ver');
    $aq->execute([hash('sha256', $appTok), now()]);
    if ($ar = $aq->fetch()) {
        $_SESSION = ['admin' => (int)$ar['id'], 'user' => $ar['user'], 'scope' => 'chat', 'csrf' => substr(hash_hmac('sha256', 'csrf', $appTok), 0, 32),
            'pwv' => (int)$ar['pw_ver'], 'born' => now(), 'seen' => now(), 'ua' => hash('sha256', $_SERVER['HTTP_USER_AGENT'] ?? '')];
        // escopo restrito vale so nesta requisicao: nunca persistir em flsess (label.php e outros leem a sessao PHP direto)
        register_shutdown_function(static function () { $_SESSION = []; });
        // janela deslizante: renova a validade no maximo 1x por hora
        if (now() - (int)$ar['last_seen'] > 3600) db()->prepare('UPDATE app_sessions SET last_seen=?, exp=? WHERE id=?')->execute([now(), now() + ($ar['remember'] ? 2592000 : 86400), $ar['sid']]);
    }
}
// sessao: expira por inatividade (2h) / duracao maxima (12h) e fica presa ao navegador
if (!empty($_SESSION['admin'])) {
    $ua = hash('sha256', $_SERVER['HTTP_USER_AGENT'] ?? '');
    if (now() - ($_SESSION['seen'] ?? 0) > 7200 || now() - ($_SESSION['born'] ?? 0) > 43200 || ($_SESSION['ua'] ?? '') !== $ua) { $_SESSION = []; session_destroy(); fail('Sessao expirada', 401); }
    $pv = db()->prepare('SELECT pw_ver FROM admins WHERE id=?'); $pv->execute([$_SESSION['admin']]); $pvv = (int)$pv->fetchColumn(); $pv->closeCursor();
    if ($pvv !== (int)($_SESSION['pwv'] ?? -1)) { $_SESSION = []; session_destroy(); fail('Sessao expirada', 401); }
    $_SESSION['seen'] = now();
}
$a = $_GET['a'] ?? '';
$db = db();

function login_ok(array $u): never {
    session_regenerate_id(true);
    $_SESSION = ['admin' => (int)$u['id'], 'user' => $u['user'], 'csrf' => bin2hex(random_bytes(16)), 'pwv' => (int)($u['pw_ver'] ?? 0), 'born' => now(), 'seen' => now(), 'ua' => hash('sha256', $_SERVER['HTTP_USER_AGENT'] ?? '')];
    db()->prepare('DELETE FROM rate WHERE k=?')->execute(['login|' . client_ip()]);
    out(['ok' => 1, 'csrf' => $_SESSION['csrf'], 'user' => $u['user']]);
}
// envia (ou reenvia) o codigo de 6 digitos por e-mail para o administrador pendente
function send_login_code(array $u): void {
    $code = (string)random_int(100000, 999999);
    $db = db(); $cid = (int)($_SESSION['code_id'] ?? 0);
    $salt = $_SESSION['salt'] = $_SESSION['salt'] ?? bin2hex(random_bytes(8));
    $h = hash('sha256', $code . $salt);
    if ($cid) $db->prepare('UPDATE login_codes SET hash=?, exp=?, tries=0, sent=sent+1, last_sent=? WHERE id=?')->execute([$h, now() + 600, now(), $cid]);
    else { $db->prepare('INSERT INTO login_codes(admin_id,hash,exp,sent,last_sent) VALUES(?,?,?,1,?)')->execute([$u['id'], $h, now() + 600, now()]); $_SESSION['code_id'] = (int)$db->lastInsertId(); }
    $ok = send_mail($u['user'], "Seu código de acesso: $code", "Olá!\n\nSeu código de verificação do painel For Luna 3D Lab é:\n\n    $code\n\nEle vale por 10 minutos. Se não foi você, ignore este e-mail e troque sua senha.\n\nIP da tentativa: " . client_ip() . "\n");
    if (!$ok) fail('Nao foi possivel enviar o e-mail com o codigo. Tente novamente.', 503);
}
function mask_email(string $e): string { [$a, $d] = explode('@', $e) + ['', '']; return substr($a, 0, 2) . '***@' . $d; }

// esqueci a senha: envia codigo de 6 digitos ao e-mail do admin (resposta sempre generica)
if ($a === 'forgot') {
    $email = strtolower(trim((string)(input()['email'] ?? '')));
    if (rate_ok('forgot', 4, 3600)) {
        $st = $db->prepare('SELECT * FROM admins WHERE lower(user)=?'); $st->execute([$email]); $u = $st->fetch();
        if ($u && str_contains($u['user'], '@')) {
            $code = (string)random_int(100000, 999999);
            $db->prepare('DELETE FROM pw_resets WHERE admin_id=?')->execute([$u['id']]);
            $db->prepare('INSERT INTO pw_resets(admin_id,hash,exp) VALUES(?,?,?)')->execute([$u['id'], hash('sha256', $code . $u['hash']), now() + 900]);
            send_mail($u['user'], "Redefinir senha: $code", "Olá!\n\nRecebemos um pedido para redefinir a senha do painel For Luna 3D Lab.\n\nSeu código é:\n\n    $code\n\nEle vale por 15 minutos. Se não foi você, ignore este e-mail: sua senha continua a mesma.\n\nIP do pedido: " . client_ip() . "\n");
        }
    }
    usleep(random_int(200000, 500000));
    out(['ok' => 1]);
}
if ($a === 'reset') {
    $in = input();
    if (!rate_ok('reset', 10, 3600)) fail('Muitas tentativas. Aguarde e tente de novo.', 429);
    $email = strtolower(trim((string)($in['email'] ?? ''))); $code = preg_replace('/\D/', '', (string)($in['code'] ?? '')); $new = (string)($in['password'] ?? '');
    if (strlen($new) < 10) fail('A nova senha precisa de 10+ caracteres');
    $st = $db->prepare('SELECT * FROM admins WHERE lower(user)=?'); $st->execute([$email]); $u = $st->fetch();
    $r = null;
    if ($u) { $q = $db->prepare('SELECT * FROM pw_resets WHERE admin_id=?'); $q->execute([$u['id']]); $r = $q->fetch(); }
    if (!$u || !$r || $r['exp'] < now() || $r['tries'] >= 5) fail('Codigo invalido ou expirado. Peca um novo.', 422);
    if (!hash_equals($r['hash'], hash('sha256', $code . $u['hash']))) { $db->prepare('UPDATE pw_resets SET tries=tries+1 WHERE id=?')->execute([$r['id']]); usleep(500000); fail('Codigo incorreto', 422); }
    $db->prepare('UPDATE admins SET hash=?, pw_ver=pw_ver+1 WHERE id=?')->execute([password_hash($new, PASSWORD_DEFAULT), $u['id']]);
    $db->prepare('DELETE FROM pw_resets WHERE admin_id=?')->execute([$u['id']]);
    $db->prepare('DELETE FROM rate WHERE k LIKE ?')->execute(['login|%']);
    out(['ok' => 1]);
}
if ($a === 'login') {
    $in = input();
    if (!rate_ok('login', 8, 900, false)) { sleep(2); fail('Muitas tentativas. Aguarde 15 minutos e tente de novo.', 429); }
    $st = $db->prepare('SELECT * FROM admins WHERE lower(user)=lower(?)'); $st->execute([trim((string)($in['user'] ?? ''))]);
    $u = $st->fetch();
    // hash fixo (descartavel) para gastar o mesmo tempo quando o usuario nao existe
    $okPass = password_verify((string)($in['pass'] ?? ''), $u ? $u['hash'] : '$2y$10$G4hq7VJL8b7m3zfUuX.hbOFX30cTvfwTbqBIeCAugMvYJRBLQATbK') && $u;
    if (!$okPass) { rate_ok('login', 8, 900); usleep(600000); fail('E-mail ou senha invalidos', 401); }
    // 2FA por e-mail (desliga so via SSH: criar o arquivo forluna-data/disable_2fa)
    if (is_file(DATA . '/disable_2fa') || !str_contains($u['user'], '@')) login_ok($u);
    if (!rate_ok('logincode', 10, 3600)) fail('Muitos codigos solicitados. Aguarde um pouco.', 429);
    session_regenerate_id(true);
    $_SESSION = ['pending' => (int)$u['id']];
    send_login_code($u);
    out(['need_code' => 1, 'email' => mask_email($u['user'])]);
}
if ($a === 'login_verify' || $a === 'login_resend') {
    $uid = (int)($_SESSION['pending'] ?? 0); if (!$uid) fail('Faca login novamente', 401);
    $st = $db->prepare('SELECT * FROM admins WHERE id=?'); $st->execute([$uid]); $u = $st->fetch() ?: fail('Faca login novamente', 401);
    $row = $db->prepare('SELECT * FROM login_codes WHERE id=?'); $row->execute([(int)($_SESSION['code_id'] ?? 0)]); $row = $row->fetch();
    if (!$row) fail('Faca login novamente', 401);
    if ($a === 'login_resend') {
        if (now() - $row['last_sent'] < 45) fail('Aguarde alguns segundos para reenviar.', 429);
        if ($row['sent'] >= 4) fail('Limite de reenvios atingido. Faca login novamente mais tarde.', 429);
        send_login_code($u); out(['ok' => 1, 'email' => mask_email($u['user'])]);
    }
    if (!rate_ok('login', 8, 900, false)) fail('Muitas tentativas. Aguarde 15 minutos.', 429);
    if ($row['exp'] < now() || $row['tries'] >= 5) { $_SESSION = []; fail('Codigo expirado. Faca login novamente.', 401); }
    $code = preg_replace('/\D/', '', (string)(input()['code'] ?? ''));
    if (!hash_equals($row['hash'], hash('sha256', $code . ($_SESSION['salt'] ?? '')))) {
        $db->prepare('UPDATE login_codes SET tries=tries+1 WHERE id=?')->execute([$row['id']]); rate_ok('login', 8, 900); usleep(500000);
        fail('Codigo incorreto', 422);
    }
    $db->prepare('DELETE FROM login_codes WHERE id=?')->execute([$row['id']]);
    login_ok($u);
}
// app de chat: acesso so com codigo de 6 digitos enviado ao e-mail do administrador (sem senha)
if ($a === 'chatapp_code') {
    if (!rate_ok('appcode', 4, 3600)) fail('Muitos pedidos de codigo. Aguarde um pouco e tente de novo.', 429);
    $email = strtolower(trim((string)(input()['email'] ?? '')));
    $st = $db->prepare('SELECT * FROM admins WHERE lower(user)=?'); $st->execute([$email]); $u = $st->fetch();
    if ($u && str_contains($u['user'], '@')) {
        $last = $db->prepare('SELECT last_sent FROM app_codes WHERE admin_id=?'); $last->execute([$u['id']]); $last = (int)$last->fetchColumn();
        if (now() - $last >= 45) { // reenvio minimo de 45 s (silencioso: a resposta e sempre a mesma)
            $code = (string)random_int(100000, 999999); $salt = bin2hex(random_bytes(8));
            $db->prepare('DELETE FROM app_codes WHERE admin_id=?')->execute([$u['id']]);
            $db->prepare('INSERT INTO app_codes(admin_id,hash,salt,exp,last_sent) VALUES(?,?,?,?,?)')->execute([$u['id'], hash('sha256', $code . $salt), $salt, now() + 600, now()]);
            send_mail($u['user'], "Código do app de chat: $code", "Olá!\n\nSeu código para entrar no app de chat da For Luna 3D Lab é:\n\n    $code\n\nEle vale por 10 minutos. Se não foi você, ignore este e-mail.\n\nIP do pedido: " . client_ip() . "\n");
        }
    }
    usleep(random_int(200000, 500000));
    out(['ok' => 1]);
}
if ($a === 'chatapp_verify') {
    $in = input();
    if (!rate_ok('appverify', 10, 900, false)) fail('Muitas tentativas. Aguarde 15 minutos.', 429);
    $email = strtolower(trim((string)($in['email'] ?? ''))); $code = preg_replace('/\D/', '', (string)($in['code'] ?? '')); $remember = !isset($in['remember']) || !empty($in['remember']);
    $st = $db->prepare('SELECT * FROM admins WHERE lower(user)=?'); $st->execute([$email]); $u = $st->fetch();
    $r = null; if ($u) { $q = $db->prepare('SELECT * FROM app_codes WHERE admin_id=?'); $q->execute([$u['id']]); $r = $q->fetch(); }
    if (!$u || !$r || $r['exp'] < now() || $r['tries'] >= 5) { rate_ok('appverify', 10, 900); usleep(400000); fail('Codigo invalido ou expirado. Peca um novo.', 422); }
    if (!hash_equals($r['hash'], hash('sha256', $code . $r['salt']))) { $db->prepare('UPDATE app_codes SET tries=tries+1 WHERE id=?')->execute([$r['id']]); rate_ok('appverify', 10, 900); usleep(400000); fail('Codigo incorreto', 422); }
    $db->prepare('DELETE FROM app_codes WHERE admin_id=?')->execute([$u['id']]);
    $db->prepare('DELETE FROM app_sessions WHERE exp<?')->execute([now()]);
    $tok = bin2hex(random_bytes(24)); $ttl = $remember ? 2592000 : 86400;
    $db->prepare('INSERT INTO app_sessions(admin_id,hash,created,last_seen,exp,remember,pwv) VALUES(?,?,?,?,?,?,?)')->execute([$u['id'], hash('sha256', $tok), now(), now(), now() + $ttl, $remember ? 1 : 0, (int)$u['pw_ver']]);
    setcookie('flapp', $tok, ['expires' => $remember ? now() + $ttl : 0, 'path' => '/', 'secure' => !empty($_SERVER['HTTPS']), 'httponly' => true, 'samesite' => 'Strict']);
    out(['ok' => 1, 'csrf' => substr(hash_hmac('sha256', 'csrf', $tok), 0, 32), 'user' => $u['user']]);
}
if (empty($_SESSION['admin'])) fail('Nao autenticado', 401);
// sessao do app de chat: so as rotas do atendimento (nada de produtos, pedidos, financeiro, configuracoes...)
if (($_SESSION['scope'] ?? '') === 'chat' && !in_array($a, ['me', 'logout', 'stats', 'chats', 'chat_messages', 'chat_send', 'chat_upload', 'chat_pix', 'chat_link', 'chat_close', 'download'], true)) fail('Acesso restrito ao chat', 403);
if ($a === 'me') out(['user' => $_SESSION['user'], 'csrf' => $_SESSION['csrf'], 'scope' => $_SESSION['scope'] ?? 'admin']);
// GETs de leitura de arquivos (download, modelos 3D, miniaturas) dispensam o header CSRF: usados em <a>/<img>; exigem sessao + cookie SameSite=Strict
if (!in_array($a, ['download', 'mod_file', 'mod_thumb'], true) && !hash_equals($_SESSION['csrf'], (string)($_SERVER['HTTP_X_CSRF'] ?? ''))) fail('Sessao invalida', 403);

function add_msg(int $chat, string $sender, string $type, string $body, array $meta = []): int {
    db()->prepare('INSERT INTO messages(chat_id,sender,type,body,meta,created_at) VALUES(?,?,?,?,?,?)')
        ->execute([$chat, $sender, $type, $body, json_encode($meta, JSON_UNESCAPED_UNICODE), now()]);
    db()->prepare('UPDATE chats SET last_at=? WHERE id=?')->execute([now(), $chat]);
    return (int)db()->lastInsertId();
}
function del_upload(?string $url): void {
    if ($url && str_starts_with($url, 'uploads/') && !str_contains($url, '..')) @unlink(ROOT . '/' . $url);
}
function SECRET_SETTINGS_RE(string $k): bool { return (bool)preg_match('/^(ml_(client_secret|access_token|refresh_token|state|expires_at|user_id)|smtp_.*|.*_secret|.*_password)$/', $k); }
function msg_out(array $m): array { $m['meta'] = json_decode($m['meta'] ?: '{}', true) ?: new stdClass(); return $m; }

switch ($a) {
case 'logout':
    if (($_SESSION['scope'] ?? '') === 'chat' && preg_match('/^[a-f0-9]{48}$/', $appTok)) {
        $db->prepare('DELETE FROM app_sessions WHERE hash=?')->execute([hash('sha256', $appTok)]);
        setcookie('flapp', '', ['expires' => 1, 'path' => '/', 'secure' => !empty($_SERVER['HTTPS']), 'httponly' => true, 'samesite' => 'Strict']);
    }
    session_destroy(); out(['ok' => 1]);

case 'stats':
    $q = fn($s) => (int)$db->query($s)->fetchColumn();
    if (($_SESSION['scope'] ?? '') === 'chat') out(['unread' => $q('SELECT COALESCE(SUM(unread_admin),0) FROM chats')]); // app: so o contador
    out([
        'unread' => $q('SELECT COALESCE(SUM(unread_admin),0) FROM chats'),
        'orders_new' => $q("SELECT COUNT(*) FROM orders WHERE status='novo'"),
        'orders_total' => $q('SELECT COUNT(*) FROM orders'),
        'revenue' => (float)$db->query("SELECT COALESCE(SUM(total+shipping),0) FROM orders WHERE status IN ('pago','enviado','entregue')")->fetchColumn(),
        'products' => $q('SELECT COUNT(*) FROM products'),
        'chats' => $q('SELECT COUNT(*) FROM chats WHERE closed=0'),
    ]);

// ---------- produtos ----------
case 'products':
    out($db->query('SELECT p.*, c.name AS category FROM products p LEFT JOIN categories c ON c.id=p.category_id ORDER BY p.id DESC')->fetchAll());

case 'product_save':
    $d = input(); $id = (int)($d['id'] ?? 0);
    $name = trim((string)($d['name'] ?? '')); if ($name === '') fail('Informe o nome');
    $vals = [$name, slugify($name), (string)($d['description'] ?? ''), (float)($d['price'] ?? 0),
        ($d['old_price'] ?? '') !== '' && $d['old_price'] !== null ? (float)$d['old_price'] : null,
        ($d['category_id'] ?? '') ? (int)$d['category_id'] : null, json_encode(array_values((array)($d['images'] ?? []))),
        ($d['stock'] ?? '') !== '' && $d['stock'] !== null ? (int)$d['stock'] : null,
        !empty($d['active']) ? 1 : 0, !empty($d['featured']) ? 1 : 0, !empty($d['made_to_order']) ? 1 : 0,
        (string)($d['material'] ?? ''), https_url((string)($d['ml_url'] ?? '')), https_url((string)($d['amazon_url'] ?? '')), https_url((string)($d['shopee_url'] ?? ''))];
    if ($id) {
        $db->prepare('UPDATE products SET name=?,slug=?,description=?,price=?,old_price=?,category_id=?,images=?,stock=?,active=?,featured=?,made_to_order=?,material=?,ml_url=?,amazon_url=?,shopee_url=? WHERE id=?')
            ->execute([...$vals, $id]);
    } else {
        $db->prepare('INSERT INTO products(name,slug,description,price,old_price,category_id,images,stock,active,featured,made_to_order,material,ml_url,amazon_url,shopee_url,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
            ->execute([...$vals, now()]);
        $id = (int)$db->lastInsertId();
    }
    out(['id' => $id]);

case 'product_delete':
    $id = (int)(input()['id'] ?? 0);
    $st = $db->prepare('SELECT images FROM products WHERE id=?'); $st->execute([$id]);
    foreach (json_decode((string)$st->fetchColumn() ?: '[]', true) as $u) del_upload($u);
    $db->prepare('DELETE FROM products WHERE id=?')->execute([$id]);
    out(['ok' => 1]);

case 'upload':
    if (empty($_FILES['file'])) fail('Sem arquivo');
    out(['url' => save_image($_FILES['file'], '', 1600, true)]);

// ---------- categorias ----------
case 'categories': out($db->query('SELECT * FROM categories ORDER BY sort,name')->fetchAll());
case 'category_save':
    $d = input(); $name = trim((string)($d['name'] ?? '')); if ($name === '') fail('Informe o nome');
    if (!empty($d['id'])) $db->prepare('UPDATE categories SET name=?, slug=?, sort=? WHERE id=?')->execute([$name, slugify($name), (int)($d['sort'] ?? 0), (int)$d['id']]);
    else $db->prepare('INSERT OR IGNORE INTO categories(name,slug,sort) VALUES(?,?,?)')->execute([$name, slugify($name), (int)($d['sort'] ?? 0)]);
    out(['ok' => 1]);
case 'category_delete':
    $id = (int)(input()['id'] ?? 0);
    $db->prepare('UPDATE products SET category_id=NULL WHERE category_id=?')->execute([$id]);
    $db->prepare('DELETE FROM categories WHERE id=?')->execute([$id]);
    out(['ok' => 1]);

// ---------- postagens ----------
case 'posts': out($db->query('SELECT * FROM posts ORDER BY id DESC')->fetchAll());
case 'post_save':
    $d = input(); $t = trim((string)($d['title'] ?? '')); if ($t === '') fail('Informe o titulo');
    $v = [$t, (string)($d['body'] ?? ''), (string)($d['image'] ?? ''), !empty($d['published']) ? 1 : 0];
    if (!empty($d['id'])) $db->prepare('UPDATE posts SET title=?,body=?,image=?,published=? WHERE id=?')->execute([...$v, (int)$d['id']]);
    else $db->prepare('INSERT INTO posts(title,body,image,published,created_at) VALUES(?,?,?,?,?)')->execute([...$v, now()]);
    out(['ok' => 1]);
case 'post_delete':
    $id = (int)(input()['id'] ?? 0);
    $st = $db->prepare('SELECT image FROM posts WHERE id=?'); $st->execute([$id]); del_upload($st->fetchColumn() ?: null);
    $db->prepare('DELETE FROM posts WHERE id=?')->execute([$id]);
    out(['ok' => 1]);

// ---------- pedidos ----------
case 'orders':
    $rows = $db->query('SELECT * FROM orders ORDER BY id DESC LIMIT 300')->fetchAll();
    foreach ($rows as &$r) $r['items'] = json_decode($r['items'], true);
    out($rows);
case 'order_update':
    $d = input(); $id = (int)($d['id'] ?? 0);
    $status = (string)($d['status'] ?? '');
    if (!in_array($status, ['novo','aguardando','pago','producao','enviado','entregue','cancelado'], true)) fail('Status invalido');
    $db->prepare('UPDATE orders SET status=?, shipping=? WHERE id=?')->execute([$status, (float)($d['shipping'] ?? 0), $id]);
    require_once ROOT . '/inc/sales.php'; sale_register($id); // venda registrada por e-mail (vendas@)
    $o = $db->prepare('SELECT * FROM orders WHERE id=?'); $o->execute([$id]); $o = $o->fetch();
    if ($o && !empty($d['notify']) && $o['chat_id']) {
        $labels = ['aguardando' => 'aguardando pagamento', 'pago' => 'pagamento confirmado ✅', 'producao' => 'em produção na impressora 🖨️', 'enviado' => 'enviado 📦', 'entregue' => 'entregue 🎉', 'cancelado' => 'cancelado'];
        if (isset($labels[$status])) add_msg((int)$o['chat_id'], 'admin', 'text', "Atualização do pedido {$o['code']}: {$labels[$status]}");
    }
    out(['ok' => 1]);
case 'order_delete':
    $db->prepare('DELETE FROM orders WHERE id=?')->execute([(int)(input()['id'] ?? 0)]); out(['ok' => 1]);

// ---------- chat ----------
case 'chats':
    out($db->query("SELECT c.*, (SELECT body FROM messages m WHERE m.chat_id=c.id ORDER BY id DESC LIMIT 1) AS last_body,
        (SELECT type FROM messages m WHERE m.chat_id=c.id ORDER BY id DESC LIMIT 1) AS last_type
        FROM chats c ORDER BY c.last_at DESC LIMIT 200")->fetchAll());
case 'chat_messages':
    $id = (int)($_GET['id'] ?? 0); $after = (int)($_GET['after'] ?? 0);
    $st = $db->prepare('SELECT * FROM messages WHERE chat_id=? AND id>? ORDER BY id'); $st->execute([$id, $after]);
    $db->prepare('UPDATE chats SET unread_admin=0 WHERE id=?')->execute([$id]);
    $oc = $db->prepare('SELECT id,code,total,shipping,status FROM orders WHERE chat_id=? ORDER BY id DESC'); $oc->execute([$id]);
    out(['messages' => array_map('msg_out', $st->fetchAll()), 'orders' => $oc->fetchAll()]);
case 'chat_send':
    $d = input(); $body = trim((string)($d['body'] ?? '')); if ($body === '') fail('Mensagem vazia');
    out(['id' => add_msg((int)$d['id'], 'admin', 'text', mb_substr($body, 0, 2000))]);
case 'chat_upload':
    if (empty($_FILES['file'])) fail('Sem arquivo');
    out(['id' => add_msg((int)$_POST['id'], 'admin', 'image', '', ['url' => save_image($_FILES['file'], 'chat', 1400)])]);
case 'chat_pix':
    $d = input(); $amount = round((float)($d['amount'] ?? 0), 2);
    if (setting('pix_key') === '') fail('Configure a chave Pix em Configuracoes');
    if ($amount <= 0) fail('Informe o valor');
    $code = trim((string)($d['order'] ?? ''));
    $payload = pix_payload(setting('pix_key'), $amount, setting('pix_name'), setting('pix_city'), $code ?: 'FORLUNA');
    $id = add_msg((int)$d['id'], 'admin', 'pix', trim((string)($d['note'] ?? '')) ?: 'Cobrança via Pix', ['payload' => $payload, 'amount' => $amount, 'order' => $code]);
    if ($code) $db->prepare("UPDATE orders SET status='aguardando' WHERE code=? AND status='novo'")->execute([$code]);
    out(['id' => $id]);
case 'chat_link':
    $d = input(); $url = https_url((string)($d['url'] ?? ''));
    if ($url === '') fail('Informe um link https:// valido');
    out(['id' => add_msg((int)$d['id'], 'admin', 'link', trim((string)($d['note'] ?? '')) ?: 'Link de pagamento', ['url' => $url, 'amount' => (float)($d['amount'] ?? 0)])]);
case 'chat_close':
    $db->prepare('UPDATE chats SET closed=? WHERE id=?')->execute([!empty(input()['closed']) ? 1 : 0, (int)(input()['id'] ?? 0)]); out(['ok' => 1]);
case 'chat_delete':
    $id = (int)(input()['id'] ?? 0);
    $db->prepare('DELETE FROM messages WHERE chat_id=?')->execute([$id]);
    $db->prepare('UPDATE orders SET chat_id=NULL WHERE chat_id=?')->execute([$id]);
    $db->prepare('DELETE FROM chats WHERE id=?')->execute([$id]);
    out(['ok' => 1]);
case 'download':
    $st = $db->prepare('SELECT meta FROM messages WHERE id=? AND type=?'); $st->execute([(int)($_GET['id'] ?? 0), 'file']);
    $m = json_decode((string)$st->fetchColumn(), true);
    $f = DATA . '/files/' . basename($m['file'] ?? '');
    if (!$m || !is_file($f)) fail('Arquivo nao encontrado', 404);
    header('Content-Type: application/octet-stream');
    header('Content-Disposition: attachment; filename="' . (preg_replace('/[\x00-\x1F\x7F"\\\\\/]/', '', (string)$m['name']) ?: 'arquivo') . '"');
    header('Content-Length: ' . filesize($f)); readfile($f); exit;

// ---------- configuracoes ----------
case 'settings_get':
    // segredos das integracoes nunca voltam para o navegador (ficam so no servidor, via modulo Canais)
    $o = []; foreach ($db->query('SELECT k,v FROM settings') as $r) if (!SECRET_SETTINGS_RE($r['k'])) $o[$r['k']] = $r['v']; out($o);
case 'settings_save':
    $st = $db->prepare('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v');
    foreach (input() as $k => $v) {
        if (!preg_match('/^[a-z0-9_]+$/', (string)$k) || !is_scalar($v)) continue;
        if (SECRET_SETTINGS_RE((string)$k) || str_starts_with((string)$k, 'report_sent_')) continue; // gerenciados so pelo servidor
        $v = trim((string)$v);
        if (str_ends_with((string)$k, '_store') || $k === 'site_url') $v = https_url($v);
        elseif (str_ends_with((string)$k, '_email')) $v = filter_var($v, FILTER_VALIDATE_EMAIL) ?: '';
        $st->execute([$k, $v]);
    }
    out(['ok' => 1]);
case 'password':
    $d = input();
    $st = $db->prepare('SELECT hash FROM admins WHERE id=?'); $st->execute([$_SESSION['admin']]);
    if (!password_verify((string)($d['old'] ?? ''), (string)$st->fetchColumn())) fail('Senha atual incorreta');
    if (strlen((string)($d['new'] ?? '')) < 10) fail('A nova senha precisa de 10+ caracteres');
    $db->prepare('UPDATE admins SET hash=?, pw_ver=pw_ver+1 WHERE id=?')->execute([password_hash($d['new'], PASSWORD_DEFAULT), $_SESSION['admin']]);
    $_SESSION['pwv'] = (int)$db->query('SELECT pw_ver FROM admins WHERE id=' . (int)$_SESSION['admin'])->fetchColumn();
    session_regenerate_id(true);
    out(['ok' => 1]);

default:
    // planner (afazeres, fila de impressoes e metas)
    if (is_file(__DIR__ . '/planner.php')) require __DIR__ . '/planner.php';
    // biblioteca de modelos 3D (models.php) e modulos ERP
    if (is_file(__DIR__ . '/models.php')) require __DIR__ . '/models.php';
    // modulos ERP (clientes, financeiro, estoque, etiquetas, marketplaces) vivem em erp.php e respondem com out()
    if (is_file(__DIR__ . '/erp.php')) require __DIR__ . '/erp.php';
    fail('Rota invalida', 404);
}
