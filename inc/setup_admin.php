<?php
// Uso (so linha de comando): php inc/setup_admin.php <usuario> <senha>
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/bootstrap.php';
[$u, $p] = [$argv[1] ?? '', $argv[2] ?? ''];
if ($u === '' || strlen($p) < 10) exit("Uso: php setup_admin.php usuario senha(10+)\n");
db()->prepare('INSERT INTO admins(user,hash) VALUES(?,?) ON CONFLICT(user) DO UPDATE SET hash=excluded.hash')->execute([$u, password_hash($p, PASSWORD_DEFAULT)]);
echo "Admin '$u' pronto.\n";
