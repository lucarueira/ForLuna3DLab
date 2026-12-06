<?php
// API do painel administrativo (sessao + CSRF)
require dirname(__DIR__) . '/inc/bootstrap.php';

header('Cache-Control: no-store');
session_name('flsess');
session_set_cookie_params(['httponly' => true, 'samesite' => 'Strict', 'secure' => !empty($_SERVER['HTTPS']), 'path' => '/']);
session_start();
// sessao: expira por inatividade (2h) / duracao maxima (12h) e fica presa ao navegador
if (!empty($_SESSION['admin'])) {
    $ua = hash('sha256', $_SERVER['HTTP_USER_AGENT'] ?? '');
    if (now() - ($_SESSION['seen'] ?? 0) > 7200 || now() - ($_SESSION['born'] ?? 0) > 43200 || ($_SESSION['ua'] ?? '') !== $ua) { $_SESSION = []; session_destroy(); fail('Sessao expirada', 401); }
    $_SESSION['seen'] = now();
}
$a = $_GET['a'] ?? '';
$db = db();

if ($a === 'login') {
    $in = input();
    if (!rate_ok('login', 8, 900, false)) { sleep(2); fail('Muitas tentativas. Aguarde 15 minutos e tente de novo.', 429); }
    $st = $db->prepare('SELECT * FROM admins WHERE user=?'); $st->execute([trim((string)($in['user'] ?? ''))]);
    $u = $st->fetch();
    if (!$u || !password_verify((string)($in['pass'] ?? ''), $u['hash'])) { rate_ok('login', 8, 900); usleep(600000); fail('Usuario ou senha invalidos', 401); }
    session_regenerate_id(true);
    $_SESSION = ['admin' => (int)$u['id'], 'user' => $u['user'], 'csrf' => bin2hex(random_bytes(16)), 'born' => now(), 'seen' => now(), 'ua' => hash('sha256', $_SERVER['HTTP_USER_AGENT'] ?? '')];
    db()->prepare('DELETE FROM rate WHERE k=?')->execute(['login|' . client_ip()]);
    out(['ok' => 1, 'csrf' => $_SESSION['csrf'], 'user' => $u['user']]);
}
if (empty($_SESSION['admin'])) fail('Nao autenticado', 401);
if ($a === 'me') out(['user' => $_SESSION['user'], 'csrf' => $_SESSION['csrf']]);
if ($a !== 'download' && !hash_equals($_SESSION['csrf'], (string)($_SERVER['HTTP_X_CSRF'] ?? ''))) fail('Sessao invalida', 403);

function add_msg(int $chat, string $sender, string $type, string $body, array $meta = []): int {
    db()->prepare('INSERT INTO messages(chat_id,sender,type,body,meta,created_at) VALUES(?,?,?,?,?,?)')
        ->execute([$chat, $sender, $type, $body, json_encode($meta, JSON_UNESCAPED_UNICODE), now()]);
    db()->prepare('UPDATE chats SET last_at=? WHERE id=?')->execute([now(), $chat]);
    return (int)db()->lastInsertId();
}
function del_upload(?string $url): void {
    if ($url && str_starts_with($url, 'uploads/') && !str_contains($url, '..')) @unlink(ROOT . '/' . $url);
}
function msg_out(array $m): array { $m['meta'] = json_decode($m['meta'] ?: '{}', true) ?: new stdClass(); return $m; }

switch ($a) {
case 'logout': session_destroy(); out(['ok' => 1]);

case 'stats':
    $q = fn($s) => (int)$db->query($s)->fetchColumn();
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
    out(['url' => save_image($_FILES['file'])]);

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
    $db->prepare('UPDATE chats SET closed=? WHERE id=?')->execute([!empty(input()['closed']) ? 1 : 0, (int)input()['id']]); out(['ok' => 1]);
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
    header('Content-Disposition: attachment; filename="' . str_replace('"', '', $m['name']) . '"');
    header('Content-Length: ' . filesize($f)); readfile($f); exit;

// ---------- configuracoes ----------
case 'settings_get':
    $o = []; foreach ($db->query('SELECT k,v FROM settings') as $r) $o[$r['k']] = $r['v']; out($o);
case 'settings_save':
    $st = $db->prepare('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v');
    foreach (input() as $k => $v) if (preg_match('/^[a-z0-9_]+$/', (string)$k) && is_scalar($v)) $st->execute([$k, trim((string)$v)]);
    out(['ok' => 1]);
case 'password':
    $d = input();
    $st = $db->prepare('SELECT hash FROM admins WHERE id=?'); $st->execute([$_SESSION['admin']]);
    if (!password_verify((string)($d['old'] ?? ''), (string)$st->fetchColumn())) fail('Senha atual incorreta');
    if (strlen((string)($d['new'] ?? '')) < 10) fail('A nova senha precisa de 10+ caracteres');
    $db->prepare('UPDATE admins SET hash=? WHERE id=?')->execute([password_hash($d['new'], PASSWORD_DEFAULT), $_SESSION['admin']]);
    session_regenerate_id(true);
    out(['ok' => 1]);

default:
    // modulos ERP (clientes, financeiro, estoque, etiquetas, marketplaces) vivem em erp.php e respondem com out()
    if (is_file(__DIR__ . '/erp.php')) require __DIR__ . '/erp.php';
    fail('Rota invalida', 404);
}
