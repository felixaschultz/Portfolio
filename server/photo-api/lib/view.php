<?php
declare(strict_types=1);
defined('PHOTO_API') || exit;

function e(mixed $value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

/** Renders views/{name}.php with $vars, optionally wrapped in views/layout.php. */
function render(string $name, array $vars = [], bool $withLayout = true): string
{
    $file = APP_ROOT . "/views/$name.php";
    $content = (static function (string $__file, array $__vars): string {
        extract($__vars, EXTR_SKIP);
        ob_start();
        require $__file;
        return (string) ob_get_clean();
    })($file, $vars);

    return $withLayout ? render('layout', $vars + ['content' => $content], false) : $content;
}

function page(string $name, array $vars = [], int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: text/html; charset=utf-8');
    header('X-Robots-Tag: noindex, nofollow');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: same-origin');
    header('Cache-Control: private, no-store');
    echo render($name, $vars);
    exit;
}

function asset(string $path): string
{
    $file = APP_ROOT . '/assets/' . $path;
    return '/assets/' . $path . (is_file($file) ? '?v=' . filemtime($file) : '');
}

function format_bytes(int|float $bytes): string
{
    $units = ['B', 'KB', 'MB', 'GB', 'TB'];
    $i = 0;
    while ($bytes >= 1024 && $i < count($units) - 1) {
        $bytes /= 1024;
        $i++;
    }
    return round($bytes, $i > 1 ? 1 : 0) . ' ' . $units[$i];
}

function format_date(?string $iso): string
{
    if (!$iso) {
        return '';
    }
    $ts = strtotime($iso);
    return $ts ? date('j M Y', $ts) : '';
}

/** Dashboard thumbnails always go through the signed route so public and private look the same. */
function dashboard_thumb(array $photo): string
{
    return signed_url("/p/{$photo['id']}/" . DASHBOARD_THUMB_WIDTH . '.webp');
}

/** "6000×4000 · 12.3 MB · 1 May 2024 · ILCE-7M4 · 35mm f/1.8 1/250s ISO 100" */
function photo_meta_line(array $photo): string
{
    $exif = json_decode($photo['exif'] ?: '{}', true) ?: [];
    $settings = trim(implode(' ', array_filter([
        $exif['focalLength'] ?? null,
        $exif['aperture'] ?? null,
        isset($exif['exposure']) ? $exif['exposure'] . 's' : null,
        isset($exif['iso']) ? 'ISO ' . $exif['iso'] : null,
    ])));
    return implode(' · ', array_filter([
        $photo['width'] . '×' . $photo['height'],
        format_bytes((int) $photo['bytes']),
        format_date($photo['taken_at']),
        $exif['model'] ?? null,
        $exif['lens'] ?? null,
        $settings ?: null,
    ]));
}

function photo_card_html(array $photo, array $album): string
{
    return render('photo_card', ['photo' => $photo, 'album' => $album], false);
}
