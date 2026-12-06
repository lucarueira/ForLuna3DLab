<?php
// API publica da loja: catalogo, chat do cliente e pedidos
require __DIR__ . '/inc/bootstrap.php';

$a = $_GET['a'] ?? '';
$db = db();

function prod_row(array $p): array {
    $p['images'] = array_map('img_ver', json_decode($p['images'] ?: '[]', true) ?: []);
    $p['price'] = (float)$p['price'];
    $p['old_price'] = $p['old_price'] !== null ? (float)$p['old_price'] : null;
    foreach (['active','featured','made_to_order'] as $k) $p[$k] = (int)$p[$k];
    foreach (['ml_url','amazon_url','shopee_url'] as $k) $p[$k] = https_url((string)$p[$k]);
    return $p;
}

function chat_by_token(string $t): array {
    $st = db()->prepare('SELECT * FROM chats WHERE token=?'); $st->execute([$t]);
    return $st->fetch() ?: fail('Conversa nao encontrada', 404);
}

function add_msg(int $chat, string $sender, string $type, string $body, array $meta = []): int {
    db()->prepare('INSERT INTO messages(chat_id,sender,type,body,meta,created_at) VALUES(?,?,?,?,?,?)')
        ->execute([$chat, $sender, $type, $body, json_encode($meta, JSON_UNESCAPED_UNICODE), now()]);
    $id = (int)db()->lastInsertId();
    db()->prepare('UPDATE chats SET last_at=?, unread_admin=unread_admin+? WHERE id=?')->execute([now(), $sender === 'user' ? 1 : 0, $chat]);
    return $id;
}

function new_chat(string $name, string $phone): array {
    $token = bin2hex(random_bytes(16));
    db()->prepare('INSERT INTO chats(token,name,phone,created_at,last_at) VALUES(?,?,?,?,?)')
        ->execute([$token, mb_substr($name, 0, 60), mb_substr($phone, 0, 30), now(), now()]);
    $id = (int)db()->lastInsertId();
    add_msg($id, 'admin', 'text', setting('chat_greeting'));
    return ['id' => $id, 'token' => $token];
}

function rate_limit(int $chat): void {
    rate_or_fail('chat_msg', 40, 300);
    $n = db()->prepare('SELECT COUNT(*) FROM messages WHERE chat_id=?'); $n->execute([$chat]);
    if ((int)$n->fetchColumn() > 800) fail('Limite da conversa atingido. Fale com a loja por outro canal.', 429);
    $st = db()->prepare("SELECT COUNT(*) FROM messages WHERE chat_id=? AND sender='user' AND created_at>?");
    $st->execute([$chat, now() - 20]);
    if ((int)$st->fetchColumn() >= 10) fail('Calma! Aguarde alguns segundos.', 429);
}

function msg_out(array $m): array {
    $m['meta'] = json_decode($m['meta'] ?: '{}', true) ?: new stdClass();
    return $m;
}

switch ($a) {
case 'catalog':
    require_once __DIR__ . '/inc/monthly_report.php'; monthly_report_maybe(); // relatorio mensal por e-mail (1x por mes)
    $cats = $db->query('SELECT id,name,slug FROM categories ORDER BY sort,name')->fetchAll();
    $prods = array_map('prod_row', $db->query('SELECT * FROM products WHERE active=1 ORDER BY featured DESC, id DESC')->fetchAll());
    $posts = $db->query('SELECT id,title,body,image,created_at FROM posts WHERE published=1 ORDER BY id DESC LIMIT 9')->fetchAll();
    foreach ($posts as &$po) $po['image'] = img_ver((string)$po['image']);
    unset($po);
    out(['settings' => public_settings(), 'categories' => $cats, 'products' => $prods, 'posts' => $posts]);

case 'chat_start':
    $in = input();
    rate_or_fail('chat_start', 6, 600);
    $name = trim((string)($in['name'] ?? '')); $phone = trim((string)($in['phone'] ?? ''));
    if ($name === '') fail('Informe seu nome');
    $c = new_chat($name, $phone);
    out(['token' => $c['token']]);

case 'chat_poll':
    rate_or_fail('poll', 400, 300);
    $c = chat_by_token((string)($_GET['token'] ?? ''));
    $after = (int)($_GET['after'] ?? 0);
    $st = $db->prepare('SELECT id,sender,type,body,meta,created_at FROM messages WHERE chat_id=? AND id>? ORDER BY id LIMIT 100');
    $st->execute([$c['id'], $after]);
    out(['messages' => array_map('msg_out', $st->fetchAll()), 'closed' => (int)$c['closed'], 'name' => $c['name']]);

case 'chat_send':
    $in = input();
    $c = chat_by_token((string)($in['token'] ?? ''));
    rate_limit((int)$c['id']);
    $body = trim((string)($in['body'] ?? ''));
    if ($body === '') fail('Mensagem vazia');
    $type = ($in['type'] ?? '') === 'paid' ? 'paid' : 'text';
    $id = add_msg((int)$c['id'], 'user', $type, mb_substr($body, 0, 2000));
    if ($c['closed']) $db->prepare('UPDATE chats SET closed=0 WHERE id=?')->execute([$c['id']]);
    notify_admin((int)$c['id'], $body);
    out(['id' => $id]);

case 'chat_upload':
    $c = chat_by_token((string)($_POST['token'] ?? ''));
    rate_limit((int)$c['id']);
    rate_or_fail('chat_up', 8, 600);
    $nf = $db->prepare("SELECT COUNT(*) FROM messages WHERE chat_id=? AND sender='user' AND type IN ('image','file')"); $nf->execute([$c['id']]);
    if ((int)$nf->fetchColumn() >= 15) fail('Limite de anexos desta conversa atingido. Fale com a loja por outro canal.', 429);
    $f = $_FILES['file'] ?? null;
    if (!$f || $f['error'] !== UPLOAD_ERR_OK) fail('Falha no upload');
    $ext = strtolower(pathinfo($f['name'], PATHINFO_EXTENSION));
    if (in_array($ext, ['jpg','jpeg','png','webp','gif'], true)) {
        $url = save_image($f, 'chat', 1400);
        add_msg((int)$c['id'], 'user', 'image', '', ['url' => $url]);
        notify_admin((int)$c['id'], '[enviou uma imagem]');
    } elseif (in_array($ext, ['stl','3mf','obj','step','stp','zip'], true)) {
        if ($f['size'] > 40 * 1024 * 1024) fail('Arquivo muito grande (max 40MB)');
        $fid = bin2hex(random_bytes(10)) . '.' . $ext;
        move_uploaded_file($f['tmp_name'], DATA . '/files/' . $fid);
        add_msg((int)$c['id'], 'user', 'file', '', ['file' => $fid, 'name' => mb_substr(basename($f['name']), 0, 80), 'size' => (int)$f['size']]);
        notify_admin((int)$c['id'], '[enviou um arquivo 3D: ' . mb_substr(basename($f['name']), 0, 60) . ']');
    } else fail('Envie imagem (jpg/png/webp) ou modelo 3D (stl, 3mf, obj, step, zip)');
    out(['ok' => 1]);

case 'order_create':
    $in = input();
    rate_or_fail('order', 10, 3600);
    if (count((array)($in['items'] ?? [])) > 40) fail('Itens demais no carrinho');
    $name = trim((string)($in['name'] ?? '')); $phone = trim((string)($in['phone'] ?? ''));
    if ($name === '' || $phone === '') fail('Nome e WhatsApp sao obrigatorios');
    $items = []; $total = 0.0;
    $want = [];
    foreach ((array)($in['items'] ?? []) as $it) { $pid = (int)($it['id'] ?? 0); if ($pid > 0) $want[$pid] = min(99, ($want[$pid] ?? 0) + max(1, (int)($it['qty'] ?? 1))); }
    foreach ($want as $pid => $wq) {
        $it = ['id' => $pid, 'qty' => $wq];
        $st = $db->prepare('SELECT * FROM products WHERE id=? AND active=1'); $st->execute([(int)($it['id'] ?? 0)]);
        $p = $st->fetch(); if (!$p) continue;
        $q = max(1, min(99, (int)($it['qty'] ?? 1)));
        if ($p['stock'] !== null && !$p['made_to_order'] && $p['stock'] < $q) fail('Estoque insuficiente: ' . $p['name']);
        $items[] = ['id' => (int)$p['id'], 'name' => $p['name'], 'price' => (float)$p['price'], 'qty' => $q];
        $total += $p['price'] * $q;
    }
    if (!$items) fail('Carrinho vazio');
    $token = (string)($in['token'] ?? '');
    $chat = null;
    if ($token) { $st = $db->prepare('SELECT * FROM chats WHERE token=?'); $st->execute([$token]); $chat = $st->fetch() ?: null; }
    if (!$chat) { $n = new_chat($name, $phone); $token = $n['token']; $chat = ['id' => $n['id']]; }
    else $db->prepare('UPDATE chats SET name=?, phone=? WHERE id=?')->execute([$name, $phone, $chat['id']]);
    $code = 'FL-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
    $db->prepare('INSERT INTO orders(code,chat_id,name,phone,email,address,items,total,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
        ->execute([$code, $chat['id'], $name, $phone, mb_substr((string)($in['email'] ?? ''), 0, 120), mb_substr((string)($in['address'] ?? ''), 0, 400),
            json_encode($items, JSON_UNESCAPED_UNICODE), $total, mb_substr((string)($in['notes'] ?? ''), 0, 600), now()]);
    foreach ($items as $it) $db->prepare('UPDATE products SET stock=stock-? WHERE id=? AND stock IS NOT NULL AND made_to_order=0')->execute([$it['qty'], $it['id']]);
    $lines = array_map(fn($i) => $i['qty'] . 'x ' . $i['name'] . ' — ' . brl($i['price'] * $i['qty']), $items);
    add_msg((int)$chat['id'], 'user', 'order', "Novo pedido $code\n" . implode("\n", $lines) . "\nSubtotal: " . brl($total), ['code' => $code, 'total' => $total]);
    add_msg((int)$chat['id'], 'admin', 'text', "Recebemos seu pedido $code! 🚀 Vamos confirmar o frete e te enviar a cobrança por aqui mesmo.");
    notify_admin((int)$chat['id'], "Novo pedido $code — " . brl($total) . ' (' . count($items) . ' item(ns))');
    out(['code' => $code, 'token' => $token, 'total' => $total]);

default:
    fail('Rota invalida', 404);
}
