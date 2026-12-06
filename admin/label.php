<?php
// Impressao de etiquetas de postagem: admin/label.php?ids=1,2,3&fmt=10x15|4x6|a4
require dirname(__DIR__) . '/inc/bootstrap.php';
require dirname(__DIR__) . '/inc/erp_schema.php';
require dirname(__DIR__) . '/inc/barcode.php';

header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');
session_name('flsess');
session_set_cookie_params(['httponly' => true, 'samesite' => 'Strict', 'secure' => !empty($_SERVER['HTTPS']), 'path' => '/']);
session_start();
$ok = !empty($_SESSION['admin']);
if ($ok) {
    $ua = hash('sha256', $_SERVER['HTTP_USER_AGENT'] ?? '');
    if (now() - ($_SESSION['seen'] ?? 0) > 7200 || now() - ($_SESSION['born'] ?? 0) > 43200 || ($_SESSION['ua'] ?? '') !== $ua) $ok = false;
}
if (!$ok) { http_response_code(401); exit('Sessao expirada. Entre no painel e tente novamente.'); }
$_SESSION['seen'] = now();
erp_migrate();
header("Content-Security-Policy: default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline' https://cdnjs.cloudflare.com; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");

function e($s): string { return htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8'); }

$ids = array_slice(array_values(array_filter(array_map('intval', explode(',', (string)($_GET['ids'] ?? ''))))), 0, 100);
$fmt = in_array($_GET['fmt'] ?? '', ['10x15', '4x6', 'a4'], true) ? $_GET['fmt'] : '10x15';
if (!$ids) exit('Nenhum pedido selecionado.');
$orders = [];
foreach ($ids as $id) { $st = db()->prepare('SELECT * FROM orders WHERE id=?'); $st->execute([$id]); if ($o = $st->fetch()) $orders[] = $o; }
if (!$orders) exit('Pedidos nao encontrados.');

$S = fn($k, $d = '') => setting($k, $d);
$sender = [
    'name' => $S('sender_name') ?: $S('store_name', 'For Luna 3D Lab'), 'doc' => $S('sender_doc'), 'phone' => $S('sender_phone') ?: $S('whatsapp'),
    'street' => $S('sender_street'), 'number' => $S('sender_number'), 'district' => $S('sender_district'), 'city' => $S('sender_city'), 'state' => $S('sender_state'), 'zip' => $S('sender_zip'),
];
$senderLine = implode(', ', array_filter([trim($sender['street'] . ' ' . $sender['number']), $sender['district'], trim($sender['city'] . ($sender['state'] ? '/' . $sender['state'] : '')), $sender['zip']]));
$size = ['10x15' => ['100mm', '150mm'], '4x6' => ['101.6mm', '152.4mm'], 'a4' => ['105mm', '148.5mm']][$fmt];
$pageCss = $fmt === 'a4' ? '@page{size:A4;margin:0}' : "@page{size:{$size[0]} {$size[1]};margin:0}";

function label_html(array $o, array $sender, string $senderLine): string {
    $r = erp_recipient($o);
    $items = json_decode($o['items'] ?: '[]', true) ?: [];
    $code = trim((string)$o['tracking']) !== '' ? preg_replace('/\s+/', '', $o['tracking']) : $o['code'];
    $zip = preg_replace('/\D/', '', $r['zip']);
    $zipFmt = strlen($zip) === 8 ? substr($zip, 0, 5) . '-' . substr($zip, 5) : $r['zip'];
    $line1 = trim($r['street'] . ($r['number'] !== '' ? ', ' . $r['number'] : '') . ($r['comp'] !== '' ? ' - ' . $r['comp'] : ''));
    $line2 = trim($r['district']);
    $line3 = trim($r['city'] . ($r['state'] ? ' / ' . $r['state'] : ''));
    $h = '<section class="label"><div class="top"><div class="chip">DESTINATÁRIO</div><div class="svc">' . e(strtoupper($o['carrier'] ?: 'Postagem')) . '</div></div>';
    $h .= '<div class="rcpt"><div class="nm">' . e($r['name']) . '</div>';
    $h .= '<div class="ad">' . e($line1) . '</div>' . ($line2 !== '' ? '<div class="ad">' . e($line2) . '</div>' : '') . '<div class="ad b">' . e($line3) . '</div>';
    if ($r['phone'] !== '') $h .= '<div class="sm">Tel: ' . e($r['phone']) . '</div>';
    $h .= '</div>';
    $h .= '<div class="zipbox"><div class="zip' . ($zipFmt ? '' : ' none') . '">' . e($zipFmt ?: 'CEP NÃO INFORMADO') . '</div>' . (strlen($zip) === 8 ? '<div class="zbc">' . code128_svg($zip, 40, 1.5, false) . '</div>' : '') . '</div>';
    $h .= '<div class="bcbox">' . code128_svg($code, 70, 2, true) . '</div>';
    $h .= '<div class="meta"><div><b>Pedido</b> ' . e($o['code']) . '</div><div><b>Canal</b> ' . e($o['channel'] ?: 'site') . '</div>'
        . '<div><b>Peso</b> ' . ($o['weight_g'] > 0 ? e($o['weight_g']) . ' g' : '—') . '</div><div><b>Dim.</b> ' . e($o['dims'] ?: '—') . '</div>'
        . '<div class="qr" data-q="' . e($o['code']) . '"></div></div>';
    $h .= '<div class="snd"><div class="chip s">REMETENTE</div><div class="sm"><b>' . e($sender['name']) . '</b>' . ($sender['doc'] !== '' ? ' — ' . e($sender['doc']) : '') . ($sender['phone'] !== '' ? ' — ' . e($sender['phone']) : '') . '<br>' . ($senderLine !== '' ? e($senderLine) : '<i>Configure o remetente em Configurações</i>') . '</div></div>';
    $h .= '<div class="decl"><div class="chip s">DECLARAÇÃO DE CONTEÚDO</div><table>';
    $sum = 0.0; $shown = 0;
    foreach ($items as $it) { $sum += $it['price'] * $it['qty']; if ($shown++ < 5) $h .= '<tr><td>' . e($it['qty']) . '×</td><td>' . e(mb_substr($it['name'], 0, 42)) . '</td><td class="r">R$ ' . number_format($it['price'] * $it['qty'], 2, ',', '.') . '</td></tr>'; }
    if (count($items) > 5) $h .= '<tr><td colspan="3">+ ' . (count($items) - 5) . ' item(ns)</td></tr>';
    $h .= '<tr class="tot"><td colspan="2">Total</td><td class="r">R$ ' . number_format($sum, 2, ',', '.') . '</td></tr></table></div></section>';
    return $h;
}
?><!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Etiquetas — <?= count($orders) ?> pedido(s)</title>
<style>
<?= $pageCss ?>

*{box-sizing:border-box}
body{margin:0;background:#2b2f3a;font-family:Arial,Helvetica,sans-serif;color:#000}
.bar{position:sticky;top:0;z-index:5;background:#10152b;color:#fff;padding:10px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:14px}
.bar select,.bar button{font:inherit;padding:8px 14px;border-radius:8px;border:0}
.bar button{background:#ff9d1c;font-weight:700;cursor:pointer}.bar label{display:flex;gap:6px;align-items:center}.bar .st{margin-left:auto;opacity:.8}
.pages{display:flex;flex-wrap:wrap;gap:16px;padding:16px;justify-content:center}
.sheet{display:contents}
.label{width:<?= $size[0] ?>;height:<?= $size[1] ?>;background:#fff;border:.3mm solid #000;padding:3.5mm;display:flex;flex-direction:column;gap:2mm;overflow:hidden;position:relative}
.chip{background:#000;color:#fff;font-size:2.6mm;font-weight:700;letter-spacing:.3mm;padding:.6mm 2mm;border-radius:1mm;display:inline-block}
.chip.s{background:#fff;color:#000;border:.25mm solid #000}
.top{display:flex;justify-content:space-between;align-items:center}.svc{font-size:4mm;font-weight:900}
.rcpt .nm{font-size:5.6mm;font-weight:900;line-height:1.1;margin:1mm 0}
.rcpt .ad{font-size:3.8mm;line-height:1.25}.rcpt .ad.b{font-weight:700}.sm{font-size:2.8mm;line-height:1.25}
.zipbox{display:flex;align-items:center;justify-content:space-between;gap:3mm;border-top:.3mm solid #000;border-bottom:.3mm solid #000;padding:1mm 0}
.zip{font-size:9mm;font-weight:900;letter-spacing:.4mm;white-space:nowrap}.zip.none{font-size:4mm;letter-spacing:0}.zbc{width:34mm}
.bcbox{padding:0 3mm}
.meta{display:grid;grid-template-columns:1fr 1fr;gap:.6mm 3mm;font-size:2.9mm;position:relative;padding-right:18mm;min-height:16mm}
.qr{position:absolute;right:0;top:0;width:16mm;height:16mm}.qr img{width:100%!important;height:100%!important}
.snd{border-top:.3mm dashed #000;padding-top:1.4mm}
.decl{margin-top:auto;border-top:.3mm dashed #000;padding-top:1.4mm}
.decl table{width:100%;border-collapse:collapse;font-size:2.7mm;margin-top:1mm}.decl td{padding:.2mm 0;vertical-align:top}.decl .r{text-align:right;white-space:nowrap}.decl .tot td{font-weight:700;border-top:.2mm solid #000}
@media print{
  body{background:#fff}.bar{display:none}
  .pages{display:block;padding:0}
  .label{border:0;margin:0;break-inside:avoid}
<?php if ($fmt === 'a4'): ?>
  .sheet{display:grid;grid-template-columns:105mm 105mm;grid-auto-rows:148.5mm;width:210mm;height:297mm;page-break-after:always}
  .label{border:.2mm dashed #888}
<?php else: ?>
  .label{page-break-after:always}
<?php endif; ?>
}
<?php if ($fmt === 'a4'): ?>
@media screen{.sheet{display:grid;grid-template-columns:repeat(2,105mm);gap:6px;background:#444;padding:6px}}
<?php endif; ?>
</style>
</head>
<body>
<div class="bar">
  <b><?= count($orders) ?> etiqueta(s)</b>
  <label>Formato
    <select onchange="location.search='?ids=<?= e(implode(',', $ids)) ?>&fmt='+this.value">
      <option value="10x15"<?= $fmt === '10x15' ? ' selected' : '' ?>>10×15 cm (térmica)</option>
      <option value="4x6"<?= $fmt === '4x6' ? ' selected' : '' ?>>4×6 pol (térmica)</option>
      <option value="a4"<?= $fmt === 'a4' ? ' selected' : '' ?>>A4 (4 por folha)</option>
    </select>
  </label>
  <label><input type="checkbox" id="mark" checked> Marcar como impressa</label>
  <button id="pr">🖨️ Imprimir</button>
  <span class="st" id="st">Dica: desative margens e cabeçalhos no diálogo de impressão.</span>
</div>
<div class="pages">
<?php
if ($fmt === 'a4') { foreach (array_chunk($orders, 4) as $chunk) { echo '<div class="sheet">'; foreach ($chunk as $o) echo label_html($o, $sender, $senderLine); echo '</div>'; } }
else foreach ($orders as $o) echo label_html($o, $sender, $senderLine);
?>
</div>
<script>
var CSRF = <?= json_encode($_SESSION['csrf']) ?>, IDS = <?= json_encode($ids) ?>, done = false;
function mark() {
  if (done || !document.getElementById('mark').checked) return; done = true;
  fetch('api.php?a=ship_printed', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-CSRF': CSRF}, body: JSON.stringify({ids: IDS})})
    .then(function (r) { return r.json(); }).then(function () { document.getElementById('st').textContent = '✓ Marcadas como impressas'; })
    .catch(function () { document.getElementById('st').textContent = 'Não foi possível marcar como impressa'; done = false; });
}
document.getElementById('pr').onclick = function () { window.print(); };
window.addEventListener('afterprint', mark);
// QR code do pedido (opcional; o codigo de barras funciona offline)
(function () {
  var s = document.createElement('script');
  s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';
  s.onload = function () { document.querySelectorAll('.qr').forEach(function (el) { new QRCode(el, {text: el.dataset.q, width: 120, height: 120, correctLevel: QRCode.CorrectLevel.M}); }); };
  document.head.appendChild(s);
})();
</script>
</body>
</html>
