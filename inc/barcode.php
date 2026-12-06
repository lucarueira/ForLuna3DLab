<?php
// Code 128 (subconjuntos B e C) em SVG, sem dependencias

function code128_patterns(): array {
    static $p = null;
    if ($p) return $p;
    return $p = explode(' ', '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 '
        . '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 '
        . '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 '
        . '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 '
        . '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 '
        . '114131 311141 411131 211412 211214 211232 2331112');
}

// retorna a lista de valores (start .. checksum .. stop)
function code128_values(string $text): array {
    $text = preg_replace('/[^\x20-\x7E]/', '', $text);
    if ($text === '') $text = '0';
    $v = []; $i = 0; $n = strlen($text);
    if ($n >= 4 && ctype_digit(substr($text, 0, 4))) { $v[] = 105; $mode = 'C'; } else { $v[] = 104; $mode = 'B'; }
    while ($i < $n) {
        if ($mode === 'C') {
            if ($i + 1 < $n && ctype_digit($text[$i]) && ctype_digit($text[$i + 1])) { $v[] = (int)substr($text, $i, 2); $i += 2; }
            else { $v[] = 100; $mode = 'B'; }
        } else {
            if ($n - $i >= 4 && ctype_digit(substr($text, $i, 4))) { $v[] = 99; $mode = 'C'; continue; }
            $v[] = ord($text[$i]) - 32; $i++;
        }
    }
    $sum = $v[0];
    for ($k = 1, $c = count($v); $k < $c; $k++) $sum += $v[$k] * $k;
    $v[] = $sum % 103; $v[] = 106;
    return $v;
}

function code128_svg(string $text, int $height = 60, float $module = 1.6, bool $showText = true): string {
    $pat = code128_patterns(); $x = 10 * $module; $bars = '';
    foreach (code128_values($text) as $val) {
        $black = true;
        foreach (str_split($pat[$val]) as $w) {
            $wd = (int)$w * $module;
            if ($black) $bars .= '<rect x="' . round($x, 2) . '" y="0" width="' . round($wd, 2) . '" height="' . $height . '"/>';
            $x += $wd; $black = !$black;
        }
    }
    $W = $x + 10 * $module; $H = $height + ($showText ? 16 : 0);
    $t = $showText ? '<text x="' . round($W / 2, 2) . '" y="' . ($height + 13) . '" text-anchor="middle" font-family="monospace" font-size="12">' . htmlspecialchars($text) . '</text>' : '';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' . round($W, 2) . ' ' . $H . '" preserveAspectRatio="xMidYMid meet" style="width:100%;height:auto" fill="#000">' . $bars . $t . '</svg>';
}
