<?php
require __DIR__ . '/inc/bootstrap.php';
$name = setting('store_name', 'For Luna 3D Lab');
$desc = setting('tagline');
header("Content-Security-Policy: default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");
$base = rtrim(setting('site_url', 'https://forluna3dlab.com.br') ?: 'https://forluna3dlab.com.br', '/');
$desc = $desc !== '' ? $desc : 'Peças impressas em 3D sob medida: decoração, chaveiros e colecionáveis.';
$v = max(@filemtime(__DIR__ . '/assets/app.js'), @filemtime(__DIR__ . '/assets/style.css'), @filemtime(__DIR__ . '/assets/theme.js')) ?: 1;
?><!doctype html>
<html lang="pt-BR" data-theme="lua">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title><?= htmlspecialchars($name) ?> — Impressão 3D sob medida</title>
<meta name="description" content="<?= htmlspecialchars($desc) ?>">
<meta name="theme-color" content="#070912">
<link rel="canonical" href="<?= htmlspecialchars($base) ?>/">
<meta property="og:type" content="website">
<meta property="og:locale" content="pt_BR">
<meta property="og:site_name" content="<?= htmlspecialchars($name) ?>">
<meta property="og:url" content="<?= htmlspecialchars($base) ?>/">
<meta property="og:title" content="<?= htmlspecialchars($name) ?> — Impressão 3D sob medida">
<meta property="og:description" content="<?= htmlspecialchars($desc) ?>">
<meta property="og:image" content="<?= htmlspecialchars($base) ?>/assets/logo.jpg?v=3">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="assets/favicon.png">
<link rel="apple-touch-icon" href="assets/favicon.png">
<link rel="stylesheet" href="assets/style.css?v=<?= $v ?>">
<script src="assets/theme.js?v=<?= $v ?>"></script>
</head>
<body>
<div id="app"></div>
<noscript><p style="padding:2rem;text-align:center">Ative o JavaScript para ver a loja.</p></noscript>
<script src="assets/app.js?v=<?= $v ?>"></script>
</body>
</html>
