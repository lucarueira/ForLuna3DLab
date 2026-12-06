<?php
// App de chat do administrador (PWA estilo iOS). O acesso aos dados e feito por codigo de e-mail em admin/api.php (escopo restrito ao chat).
require dirname(__DIR__) . '/inc/bootstrap.php'; // cabecalhos de seguranca (HSTS, nosniff...)
header("Content-Security-Policy: default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");
header('X-Robots-Tag: noindex, nofollow');
header('Cache-Control: no-cache');
$v = max(@filemtime(__DIR__ . '/app.js'), @filemtime(__DIR__ . '/app.css')) ?: 1;
?><!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Chat Luna">
<meta name="format-detection" content="telephone=no">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#f2f2f7" media="(prefers-color-scheme: light)">
<title>Chat · For Luna</title>
<link rel="manifest" href="manifest.php">
<link rel="apple-touch-icon" href="icon-180.png">
<link rel="icon" href="icon-192.png">
<link rel="stylesheet" href="app.css?v=<?= $v ?>">
</head>
<body>
<div id="app"></div>
<noscript><p style="padding:2rem;text-align:center">Ative o JavaScript para usar o app.</p></noscript>
<script src="app.js?v=<?= $v ?>"></script>
</body>
</html>
