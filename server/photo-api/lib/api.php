<?php
declare(strict_types=1);
defined('PHOTO_API') || exit;

/**
 * Read API for the portfolio site.
 *   GET /api/v1/albums           album list (with cover)
 *   GET /api/v1/albums/{slug}    album + photos
 * Without a key only public albums are visible. With `Authorization: Bearer <api_key>`
 * (site preview mode) private albums are included, with signed image URLs.
 */

function api_photo(array $photo, string $visibility, bool $authorized): array
{
    $exif = json_decode($photo['exif'] ?: '{}', true) ?: [];
    unset($exif['orientation']);
    return [
        'id' => $photo['id'],
        'width' => (int) $photo['width'],
        'height' => (int) $photo['height'],
        'title' => $photo['title'] !== '' ? $photo['title'] : null,
        'alt' => $photo['alt'] !== '' ? $photo['alt'] : null,
        'takenAt' => $photo['taken_at'],
        'exif' => (object) $exif,
        'src' => variant_url($photo, $visibility, 1024),
        'srcSet' => variant_srcset($photo, $visibility, 'webp', 1600),
        'fullSrc' => variant_url($photo, $visibility, 2048),
        'fullSrcSet' => variant_srcset($photo, $visibility, 'webp'),
        'jpgSrc' => variant_url($photo, $visibility, 1024, 'jpg'),
        'blurSrc' => variant_url($photo, $visibility, 160),
        'originalUrl' => $authorized ? signed_url('/original/' . $photo['id']) : null,
    ];
}

function api_album(array $album, bool $authorized, bool $withPhotos): array
{
    $cover = $album['cover'] ?? album_cover($album);
    $out = [
        'id' => $album['id'],
        'slug' => $album['slug'],
        'title' => $album['title'],
        'description' => $album['description'] !== '' ? $album['description'] : null,
        'visibility' => $album['visibility'],
        'takenAt' => $album['taken_at'] ?? ($album['first_taken_at'] ?? null),
        'photoCount' => (int) ($album['photo_count'] ?? 0),
        'cover' => $cover ? api_photo($cover, $album['visibility'], $authorized) : null,
        'updatedAt' => $album['updated_at'],
    ];
    if ($withPhotos) {
        $photos = album_photos($album['id']);
        $out['photoCount'] = count($photos);
        $out['takenAt'] ??= $photos[0]['taken_at'] ?? null;
        $out['photos'] = array_map(fn($p) => api_photo($p, $album['visibility'], $authorized), $photos);
    }
    return $out;
}

function api_headers(bool $authorized): array
{
    return [
        'Access-Control-Allow-Origin' => '*',
        // Keyed responses contain signed private URLs — never cache them in shared caches.
        'Cache-Control' => $authorized ? 'private, no-store' : 'public, max-age=60',
        'Vary' => 'Authorization',
    ];
}

function handle_api(string $path): never
{
    if (request_method() === 'OPTIONS') {
        http_response_code(204);
        header('Access-Control-Allow-Origin: *');
        header('Access-Control-Allow-Methods: GET, OPTIONS');
        header('Access-Control-Allow-Headers: Authorization');
        exit;
    }
    if (request_method() !== 'GET') {
        json_response(['error' => 'Method not allowed'], 405);
    }
    $authorized = api_key_valid();
    if (bearer_token() !== null && !$authorized) {
        json_response(['error' => 'Invalid API key'], 401);
    }

    if ($path === '/api/v1/albums') {
        $albums = array_map(fn($a) => api_album($a, $authorized, false), list_albums($authorized));
        json_response(['albums' => $albums], 200, api_headers($authorized));
    }
    if (preg_match('#^/api/v1/albums/([a-z0-9-]+)$#', $path, $m)) {
        $album = find_album_by_slug($m[1]);
        if (!$album || ($album['visibility'] !== 'public' && !$authorized)) {
            json_response(['error' => 'Not found'], 404, api_headers($authorized));
        }
        json_response(['album' => api_album($album, $authorized, true)], 200, api_headers($authorized));
    }
    json_response(['error' => 'Not found'], 404);
}
