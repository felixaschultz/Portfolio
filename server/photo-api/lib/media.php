<?php
declare(strict_types=1);
defined('PHOTO_API') || exit;

/**
 * URL scheme:
 *   /media/{id}/{w}.{webp|jpg}          public albums — rendered once, then served by Apache from disk
 *   /media/x/{token}/{id}/{w}.{webp|jpg} private albums — under the album's secret token; rendered once,
 *                                       then served by Apache from disk. Rotating the token revokes them.
 *   /p/{id}/{w}.{webp|jpg}?e=…&s=…      private albums (older links) — HMAC-signed and expiring, always via PHP
 *   /original/{id}?e=…&s=…              untouched original download (signed, or dashboard session)
 */

function sign_path(string $path, int $expires): string
{
    return substr(hash_hmac('sha256', "$path|$expires", (string) config('app_secret')), 0, 32);
}

/**
 * Expiry rounded up to the next UTC day boundary (+1 day), so a URL stays identical
 * for a whole day — browsers and the site can cache it — and is valid for 24–48 h.
 */
function signed_expiry(): int
{
    return (intdiv(time(), 86400) + 2) * 86400;
}

function signed_url(string $path, ?int $expires = null): string
{
    $expires ??= signed_expiry();
    return base_url($path) . '?e=' . $expires . '&s=' . sign_path($path, $expires);
}

function verify_signed_request(string $path): bool
{
    $expires = (int) ($_GET['e'] ?? 0);
    $sig = (string) ($_GET['s'] ?? '');
    return $expires >= time() && hash_equals(sign_path($path, $expires), $sig);
}

function variant_url(array $photo, string $visibility, int $width, string $format = 'webp'): string
{
    return $visibility === 'public'
        ? base_url("/media/{$photo['id']}/$width.$format")
        : base_url('/media/x/' . album_media_token($photo['album_id']) . "/{$photo['id']}/$width.$format");
}

/**
 * srcset entries up to the original's width. The first bucket at/above the original
 * is rendered at the original size, so its descriptor is the real width.
 */
function variant_srcset(array $photo, string $visibility, string $format = 'webp', int $max = PHP_INT_MAX): string
{
    $parts = [];
    foreach (VARIANT_WIDTHS as $w) {
        if ($w < 320 || $w > $max) {
            continue;
        }
        $actual = min($w, (int) $photo['width']);
        $parts[] = variant_url($photo, $visibility, $w, $format) . " {$actual}w";
        if ($w >= (int) $photo['width']) {
            break;
        }
    }
    return implode(', ', $parts);
}

function send_image_file(string $path, string $format, string $cacheControl): never
{
    header('Content-Type: ' . ($format === 'jpg' ? 'image/jpeg' : 'image/webp'));
    header('Content-Length: ' . filesize($path));
    header("Cache-Control: $cacheControl");
    header('Access-Control-Allow-Origin: *');
    header('X-Content-Type-Options: nosniff');
    readfile($path);
    exit;
}

/**
 * Renders $dest from the original unless it exists. A lock per file makes simultaneous requests
 * for the same new size wait for one render instead of each decoding the original.
 */
function ensure_variant(array $photo, int $width, string $format, string $dest): void
{
    if (is_file($dest)) {
        return;
    }
    $source = original_path($photo);
    if (!is_file($source)) {
        abort(404, 'Original missing');
    }
    $lockDir = STORAGE_DIR . '/locks';
    if (!is_dir($lockDir)) {
        @mkdir($lockDir, 0755, true);
    }
    $lockPath = $lockDir . '/' . md5($dest) . '.lock';
    $lock = @fopen($lockPath, 'c');
    if ($lock) {
        flock($lock, LOCK_EX);
    }
    try {
        clearstatcache(true, $dest);
        if (!is_file($dest)) {
            render_variant($photo, $source, $width, $format, $dest);
        }
    } finally {
        if ($lock) {
            flock($lock, LOCK_UN);
            fclose($lock);
            @unlink($lockPath);
        }
    }
}

/** Every webp width the API links to for a photo (see api_photo()): blur, srcSet, src and fullSrc. */
function site_variant_widths(array $photo): array
{
    $widths = [160, 1024, 2048];
    foreach (VARIANT_WIDTHS as $w) {
        if ($w < 320 || $w > 2048) {
            continue;
        }
        $widths[] = $w;
        if ($w >= (int) $photo['width']) {
            break;
        }
    }
    $widths = array_values(array_unique($widths));
    rsort($widths);
    return $widths;
}

function site_variant_path(array $photo, string $visibility, int $width, string $format): string
{
    return $visibility === 'public'
        ? public_variant_path($photo['id'], $width, $format)
        : secret_variant_path(album_media_token($photo['album_id']), $photo['id'], $width, $format);
}

/**
 * Renders every size the site links to, so visitors only ever get static files. The largest
 * comes from the original; the rest from that copy, which is far quicker than decoding a large
 * original again for each size. (It is already oriented and has no metadata, hence the overrides.)
 */
function prerender_site_variants(array $photo, string $visibility): void
{
    if ($visibility !== 'public') {
        ensure_secret_media_htaccess();
    }
    $widths = site_variant_widths($photo);
    $largest = site_variant_path($photo, $visibility, $widths[0], 'webp');
    ensure_variant($photo, $widths[0], 'webp', $largest);
    $derived = ['exif' => '{}', 'mime' => 'image/webp'] + $photo;
    foreach (array_slice($widths, 1) as $width) {
        $dest = site_variant_path($photo, $visibility, $width, 'webp');
        if (!is_file($dest)) {
            render_variant($derived, $largest, $width, 'webp', $dest);
        }
    }
}

function validate_variant_request(int $width, string $format): void
{
    if (!in_array($width, VARIANT_WIDTHS, true) || !in_array($format, VARIANT_FORMATS, true)) {
        abort(404);
    }
}

/** First request for a public size: render into /media so Apache serves it from then on. */
function serve_public_variant(string $photoId, int $width, string $format): never
{
    validate_variant_request($width, $format);
    $photo = find_photo_with_album($photoId);
    if (!$photo || $photo['album_visibility'] !== 'public') {
        abort(404);
    }
    $dest = public_variant_path($photoId, $width, $format);
    ensure_variant($photo, $width, $format, $dest);
    send_image_file($dest, $format, 'public, max-age=31536000, immutable');
}

/** Browsers may keep private albums' secret copies, shared caches must not (overrides the root .htaccess). */
function ensure_secret_media_htaccess(): void
{
    $file = MEDIA_DIR . '/x/.htaccess';
    if (is_file($file)) {
        return;
    }
    if (!is_dir(dirname($file))) {
        mkdir(dirname($file), 0755, true);
    }
    file_put_contents($file, "<IfModule mod_headers.c>\n    Header set Cache-Control \"private, max-age=604800\"\n</IfModule>\n");
}

/** First request for a private size under the album's secret token: render it where Apache serves it. */
function serve_secret_variant(string $token, string $photoId, int $width, string $format): never
{
    validate_variant_request($width, $format);
    $photo = find_photo_with_album($photoId);
    $albumToken = $photo ? (string) (db_one('SELECT media_token FROM albums WHERE id = ?', [$photo['album_id']])['media_token'] ?? '') : '';
    if (!$photo || $photo['album_visibility'] !== 'private' || $albumToken === '' || !hash_equals($albumToken, $token)) {
        abort(404);
    }
    $dest = secret_variant_path($token, $photoId, $width, $format);
    ensure_secret_media_htaccess();
    ensure_variant($photo, $width, $format, $dest);
    send_image_file($dest, $format, 'private, max-age=604800');
}

function serve_private_variant(string $photoId, int $width, string $format): never
{
    validate_variant_request($width, $format);
    if (!verify_signed_request("/p/$photoId/$width.$format")) {
        abort(403, 'Link expired or invalid');
    }
    $photo = find_photo($photoId);
    if (!$photo) {
        abort(404);
    }
    $dest = private_variant_path($photoId, $width, $format);
    ensure_variant($photo, $width, $format, $dest);
    $maxAge = max(0, (int) ($_GET['e'] ?? 0) - time());
    send_image_file($dest, $format, "private, max-age=$maxAge");
}

function serve_original(string $photoId): never
{
    if (!is_logged_in() && !verify_signed_request("/original/$photoId")) {
        abort(403, 'Link expired or invalid');
    }
    $photo = find_photo($photoId);
    $path = $photo ? original_path($photo) : '';
    if (!$photo || !is_file($path)) {
        abort(404);
    }
    $name = preg_replace('/[^\w.\- ]+/u', '_', $photo['original_name']) ?: ($photo['id'] . '.' . $photo['ext']);
    header('Content-Type: ' . $photo['mime']);
    header('Content-Length: ' . filesize($path));
    header('Content-Disposition: attachment; filename="' . $name . '"');
    header('Cache-Control: private, no-store');
    readfile($path);
    exit;
}
