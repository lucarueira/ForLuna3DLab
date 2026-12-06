<?php
// Registro de vendas por e-mail: cada venda gera UM e-mail para vendas@forluna3dlab.com.br
// (setting 'sales_email'), na primeira vez que o pedido entra em estado "pago" (pago, producao, enviado ou entregue).

const SALE_STATES = ['pago', 'producao', 'enviado', 'entregue'];

function sale_schema(int $except = 0): void {
    static $done = false;
    if ($done) return; $done = true;
    $db = db();
    $cols = array_column($db->query('PRAGMA table_info(orders)')->fetchAll(), 'name');
    if (!in_array('sale_logged', $cols, true)) {
        $db->exec('ALTER TABLE orders ADD COLUMN sale_logged INTEGER');
        // vendas ja existentes antes deste recurso nao geram e-mail retroativo
        $db->prepare("UPDATE orders SET sale_logged=strftime('%s','now') WHERE status IN ('pago','producao','enviado','entregue') AND id<>?")->execute([$except]);
    }
}

/** Chame depois de criar/atualizar um pedido: se virou venda e ainda nao foi registrada, enfileira o e-mail. */
function sale_register(int $orderId): void {
    sale_schema($orderId);
    $db = db();
    $st = $db->prepare("SELECT * FROM orders WHERE id=? AND sale_logged IS NULL AND status IN ('pago','producao','enviado','entregue')");
    $st->execute([$orderId]);
    $o = $st->fetch();
    if (!$o) return;
    $db->prepare('UPDATE orders SET sale_logged=? WHERE id=? AND sale_logged IS NULL')->execute([time(), $orderId]);
    sale_queue($o);
}

function sale_queue(array $o): void {
    static $q = [], $armed = false;
    $q[] = $o;
    if ($armed) return; $armed = true;
    register_shutdown_function(function () use (&$q) {
        if (function_exists('fastcgi_finish_request')) @fastcgi_finish_request();
        elseif (function_exists('litespeed_finish_request')) @litespeed_finish_request();
        try { sale_send($q); } catch (Throwable $e) { error_log('sale_send: ' . $e); }
    });
}

function sale_lines(array $o): string {
    $items = json_decode((string)$o['items'], true) ?: [];
    $out = [];
    foreach ($items as $i) {
        $qty = (int)($i['qty'] ?? 1); $price = (float)($i['price'] ?? 0);
        $out[] = ' - ' . $qty . 'x ' . ($i['name'] ?? 'Item') . '  (' . brl($price) . ' cada = ' . brl($price * $qty) . ')';
    }
    return $out ? implode("\n", $out) : ' - (sem itens detalhados)';
}

function sale_send(array $orders): void {
    if (!$orders) return;
    $to = setting('sales_email', 'vendas@forluna3dlab.com.br') ?: 'vendas@forluna3dlab.com.br';
    $base = rtrim(setting('site_url', 'https://forluna3dlab.com.br') ?: 'https://forluna3dlab.com.br', '/');
    $line = fn($o) => $o['code'] . ' | ' . date('d/m/Y H:i', (int)($o['paid_at'] ?? $o['created_at'] ?? time())) . ' | ' . ($o['channel'] ?? 'site') . ' | ' . $o['name'] . ' | ' . brl((float)$o['total'] + (float)($o['shipping'] ?? 0));
    if (count($orders) > 5) { // importacao em lote: um unico resumo
        $sum = array_sum(array_map(fn($o) => (float)$o['total'] + (float)($o['shipping'] ?? 0), $orders));
        send_mail($to, 'Vendas registradas: ' . count($orders) . ' pedidos (' . brl($sum) . ')',
            "Foram registradas " . count($orders) . " vendas de uma vez (importacao/sincronizacao).\nTotal: " . brl($sum) . "\n\n" . implode("\n", array_map($line, $orders)) . "\n\nPainel: $base/admin/\n");
        return;
    }
    foreach ($orders as $o) {
        $total = (float)$o['total'] + (float)($o['shipping'] ?? 0);
        $body = "VENDA REGISTRADA\n\n"
            . "Pedido: {$o['code']}\n"
            . 'Data: ' . date('d/m/Y H:i', (int)($o['paid_at'] ?? time())) . "\n"
            . 'Canal: ' . ($o['channel'] ?? 'site') . "\n"
            . 'Status: ' . $o['status'] . "\n\n"
            . "CLIENTE\n" . $o['name'] . "\n"
            . ($o['phone'] ? 'Telefone: ' . $o['phone'] . "\n" : '')
            . ($o['email'] ? 'E-mail: ' . $o['email'] . "\n" : '')
            . ($o['address'] ? 'Endereco: ' . $o['address'] . "\n" : '')
            . "\nITENS\n" . sale_lines($o) . "\n\n"
            . 'Subtotal: ' . brl((float)$o['total']) . "\n"
            . 'Frete: ' . brl((float)($o['shipping'] ?? 0)) . "\n"
            . 'TOTAL: ' . brl($total) . "\n"
            . (!empty($o['notes']) ? "\nObservacoes: " . $o['notes'] . "\n" : '')
            . "\nPainel: $base/admin/\n";
        send_mail($to, 'Venda registrada: ' . $o['code'] . ' - ' . brl($total) . ' (' . ($o['channel'] ?? 'site') . ')', $body);
    }
}
