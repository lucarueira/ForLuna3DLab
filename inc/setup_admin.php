<?php
// Uso (so linha de comando): php inc/setup_admin.php <usuario/e-mail> [senha]
// Prefira passar a senha pela variavel de ambiente ADMIN_PASS (argumentos aparecem na lista de processos do servidor).
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/bootstrap.php';
$u = trim((string)($argv[1] ?? ''));
$p = (string)($argv[2] ?? getenv('ADMIN_PASS') ?: '');
if ($u === '' || strlen($p) < 10) exit("Uso: ADMIN_PASS='senha(10+)' php setup_admin.php usuario\n");
// pw_ver+1: derruba as sessoes abertas (painel e app de chat) ao trocar a senha por aqui
db()->prepare('INSERT INTO admins(user,hash) VALUES(?,?) ON CONFLICT(user) DO UPDATE SET hash=excluded.hash, pw_ver=COALESCE(pw_ver,0)+1')->execute([$u, password_hash($p, PASSWORD_DEFAULT)]);
echo "Admin '$u' pronto.\n";
