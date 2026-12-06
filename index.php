<?php
require __DIR__ . '/inc/bootstrap.php';
$name = setting('store_name', 'For Luna 3D Lab');
$desc = setting('tagline');
$v = @filemtime(__DIR__ . '/assets/app.js') ?: 1;
?><!doctype html>
<html lang="pt-BR" data-theme="lua">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title><?= htmlspecialchars($name) ?> — Impressão 3D sob medida</title>
<meta name="description" content="<?= htmlspecialchars($desc) ?>">
<meta name="theme-color" content="#070912">
<meta property="og:title" content="<?= htmlspecialchars($name) ?>">
<meta property="og:description" content="<?= htmlspecialchars($desc) ?>">
<meta property="og:image" content="assets/logo.jpg">
<link rel="icon" href="assets/favicon.png">
<link rel="stylesheet" href="assets/style.css?v=<?= $v ?>">
<script>try{document.documentElement.dataset.theme=localStorage.getItem('fl_theme')||'lua'}catch(e){}</script>
</head>
<body>
<div id="app"></div>
<noscript><p style="padding:2rem;text-align:center">Ative o JavaScript para ver a loja.</p></noscript>
<script src="assets/app.js?v=<?= $v ?>"></script>
</body>
</html>
