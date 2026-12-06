<?php
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');
// CSP do painel: scripts proprios + CDNs usados (qrcode, three.js/loaders/fflate); sem inline script, sem frames, sem plugins
header("Content-Security-Policy: default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: same-origin');
$v = max(@filemtime(__DIR__ . '/admin.js'), @filemtime(__DIR__ . '/admin.css')) ?: 1;
$ev = @filemtime(__DIR__ . '/erp.js') ?: 1;
$mv = @filemtime(__DIR__ . '/models.js') ?: 1;
$pv = @filemtime(__DIR__ . '/planner.js') ?: 1;
?><!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#070912">
<title>Painel — For Luna 3D Lab</title>
<link rel="icon" href="../assets/favicon.png">
<link rel="stylesheet" href="admin.css?v=<?= $v ?>">
</head>
<body>
<div id="root"></div>
<noscript><p style="padding:2rem;text-align:center">Ative o JavaScript para usar o painel.</p></noscript>
<script src="admin.js?v=<?= $v ?>"></script>
<script src="erp.js?v=<?= $ev ?>"></script>
<script src="models.js?v=<?= $mv ?>"></script>
<script src="planner.js?v=<?= $pv ?>"></script>
</body>
</html>
