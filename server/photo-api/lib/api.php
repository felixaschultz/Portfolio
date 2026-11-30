<?php
declare(strict_types=1);
defined('PHOTO_API') || exit;

/**
 * Read API for the portfolio site.
 *   GET /api/v1/albums           album list (with cover)
 *   GET /api/v1/albums/{slug}    album + photos
 *   GET /api/v1/photos/titled    photos with a title or alt text in public albums (site search)
 * Without a key only public albums are visible. With `Authorization: Bearer <api_key>`
 * (site preview mode) private albums are included, with signed image URLs.
 *
 * Client sharing (site account page, `Authorization: Bearer <api_key>`; the site verifies the email):
 *   GET /api/v1/shared?email=…           albums shared with that email (any visibility)
 *   GET /api/v1/shared/{slug}?email=…    that album + photos, only if shared with the email;
 *                                        original download links only when the album allows it
 *
 * Write API (migration scripts), `Authorization: Bearer <admin_api_key>`:
 *   POST /api/v1/albums                       {title, slug?, description?, takenAt?, visibility?} → existing album with that slug, or a new one
 *   POST /api/v1/uploads                      {album: slug, name, size, sha1?, sourceRef?} → {uploadId, chunkSize} or {duplicate: true}
 *   POST /api/v1/uploads/{id}/chunk?offset=N  raw bytes
 *   POST /api/v1/uploads/{id}/finish          {title?, alt?, sourceRef?} → {photo} or {duplicate: true}
 *   POST /api/v1/imports                      {album, url, name?, sha1?, sourceRef?, title?, alt?} → server downloads the file itself
 *                                             (cdn.sanity.io only) → {photo} or {duplicate: true}
 *   POST /api/v1/albums/{slug}/cover          {sourceRef} → sets the album cover to the photo imported from that source
 * `sha1` (the file's own SHA-1) / `sourceRef` (an ID of the source, e.g. Sanity's asset hash — which
 * is NOT the file's SHA-1) let the server answer "already have it" before any bytes move. sourceRef
 * is stored with the photo, so resized imports are recognised on re-runs too.
 */

/** Hosts the import endpoint may download from — keeps it from being usable to fetch arbitrary URLs. */
const IMPORT_ALLOWED_HOSTS = ['cdn.sanity.io'];
const IMPORT_MAX_BYTES = 300 * 1024 * 1024;

/** Streams $url to a temp file under storage/chunks and returns its path. */
function download_to_temp(string $url): string
{
    $parts = parse_url($url);
    if (($parts['scheme'] ?? '') !== 'https' || !in_array($parts['host'] ?? '', IMPORT_ALLOWED_HOSTS, true)) {
        throw new InvalidArgumentException('Only https://cdn.sanity.io URLs can be imported.');
    }
    $path = STORAGE_DIR . '/chunks/import-' . random_id(12) . '.part';
    $out = fopen($path, 'wb');
    @set_time_limit(300);
    try {
        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_FILE => $out,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_CONNECTTIMEOUT => 15,
                CURLOPT_TIMEOUT => 280,
                CURLOPT_FAILONERROR => true,
                CURLOPT_NOPROGRESS => false,
                CURLOPT_XFERINFOFUNCTION => fn($ch, $total, $done) => $done > IMPORT_MAX_BYTES ? 1 : 0,
            ]);
            $ok = curl_exec($ch);
            $error = curl_error($ch);
            if (PHP_VERSION_ID < 80000) {
                curl_close($ch);
            }
            if (!$ok) {
                throw new RuntimeException("Download failed: $error");
            }
        } else {
            $in = @fopen($url, 'rb', false, stream_context_create(['http' => ['timeout' => 280, 'follow_location' => 0]]));
            if (!$in) {
                throw new RuntimeException('Download failed (allow_url_fopen off and no curl?).');
            }
            $copied = stream_copy_to_stream($in, $out, IMPORT_MAX_BYTES + 1);
            fclose($in);
            if ($copied === false || $copied > IMPORT_MAX_BYTES) {
                throw new RuntimeException('Download failed or file too large.');
            }
        }
    } catch (Throwable $e) {
        fclose($out);
        @unlink($path);
        throw $e;
    }
    fclose($out);
    return $path;
}

function api_photo(array $photo, string $visibility, bool $withOriginal): array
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
        // Capped at 2048 so every size the site requests can be pre-rendered (npm run library:warm);
        // rendering 3072s on demand under load hit the host's PHP worker limit (508/503).
        'fullSrcSet' => variant_srcset($photo, $visibility, 'webp', 2048),
        'jpgSrc' => variant_url($photo, $visibility, 1024, 'jpg'),
        'blurSrc' => variant_url($photo, $visibility, 160),
        'originalUrl' => $withOriginal ? signed_url('/original/' . $photo['id']) : null,
        'originalName' => $withOriginal ? $photo['original_name'] : null,
    ];
}

/** $withOriginals: include signed original download links (keyed site requests, or shared albums that allow it). */
function api_album(array $album, bool $withOriginals, bool $withPhotos): array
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
        'tags' => album_tags($album),
        'categories' => album_categories($album),
        'cover' => $cover ? api_photo($cover, $album['visibility'], $withOriginals) : null,
        'updatedAt' => $album['updated_at'],
    ];
    if ($withPhotos) {
        $photos = album_photos($album['id']);
        $out['photoCount'] = count($photos);
        $out['takenAt'] ??= $photos[0]['taken_at'] ?? null;
        $out['photos'] = array_map(fn($p) => api_photo($p, $album['visibility'], $withOriginals), $photos);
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

function handle_api_write(string $path): never
{
    if (!admin_api_key_valid()) {
        json_response(['error' => 'Write API disabled or invalid admin key'], 401);
    }
    $uploadFrom = function (string $id): array {
        return db_one('SELECT * FROM uploads WHERE id = ?', [$id]) ?? abort(404, 'Upload not found');
    };

    try {
        if ($path === '/api/v1/albums') {
            $input = request_json();
            $slug = slugify((string) ($input['slug'] ?? $input['title'] ?? ''));
            $existing = find_album_by_slug($slug);
            if ($existing) {
                json_response(['album' => api_album($existing, true, false), 'created' => false]);
            }
            $album = create_album((string) ($input['title'] ?? ''), (string) ($input['visibility'] ?? 'private'), [
                'slug' => $slug,
                'description' => $input['description'] ?? '',
                'taken_at' => isset($input['takenAt']) ? substr((string) $input['takenAt'], 0, 10) : null,
            ]);
            json_response(['album' => api_album($album, true, false), 'created' => true], 201);
        }
        if (preg_match('#^/api/v1/albums/([a-z0-9-]+)/cover$#', $path, $m)) {
            $album = find_album_by_slug($m[1]) ?? abort(404, 'Album not found');
            $ref = strtolower(trim((string) (request_json()['sourceRef'] ?? '')));
            $photo = $ref !== '' ? db_one('SELECT id FROM photos WHERE album_id = ? AND source_ref = ?', [$album['id'], $ref]) : null;
            if (!$photo) {
                abort(404, 'No photo with that sourceRef in this album');
            }
            set_album_cover($album, $photo['id']);
            json_response(['ok' => true, 'photoId' => $photo['id']]);
        }
        if ($path === '/api/v1/uploads') {
            $input = request_json();
            $album = find_album_by_slug((string) ($input['album'] ?? '')) ?? abort(404, 'Album not found');
            $name = (string) ($input['name'] ?? '');
            if (album_has_sha1($album, (string) ($input['sha1'] ?? '')) || album_has_source($album, (string) ($input['sourceRef'] ?? ''), $name)) {
                json_response(['duplicate' => true]);
            }
            $id = start_upload($album, (string) ($input['name'] ?? 'photo'), (int) ($input['size'] ?? 0));
            json_response(['uploadId' => $id, 'chunkSize' => (int) config('chunk_size', 4 * 1024 * 1024)]);
        }
        if ($path === '/api/v1/imports') {
            $input = request_json();
            $album = find_album_by_slug((string) ($input['album'] ?? '')) ?? abort(404, 'Album not found');
            $url = (string) ($input['url'] ?? '');
            $name = (string) ($input['name'] ?? '') ?: basename((string) parse_url($url, PHP_URL_PATH));
            if (album_has_sha1($album, (string) ($input['sha1'] ?? '')) || album_has_source($album, (string) ($input['sourceRef'] ?? ''), $name)) {
                json_response(['duplicate' => true]);
            }
            $tmp = download_to_temp($url);
            try {
                $photo = ingest_photo($album, $tmp, $name, isset($input['sourceRef']) ? strtolower((string) $input['sourceRef']) : null);
            } catch (InvalidArgumentException $e) {
                if ($e->getMessage() === DUPLICATE_PHOTO_MESSAGE) {
                    json_response(['duplicate' => true]);
                }
                throw $e;
            } finally {
                @unlink($tmp);
            }
            if (isset($input['title']) || isset($input['alt'])) {
                $photo = update_photo($photo, $input);
            }
            json_response(['photo' => $photo]);
        }
        if (preg_match('#^/api/v1/uploads/([a-f0-9]{24})/chunk$#', $path, $m)) {
            json_response(['received' => append_upload_chunk($uploadFrom($m[1]), (int) ($_GET['offset'] ?? -1))]);
        }
        if (preg_match('#^/api/v1/uploads/([a-f0-9]{24})/finish$#', $path, $m)) {
            $input = request_json();
            try {
                $photo = finish_upload($uploadFrom($m[1]), isset($input['sourceRef']) ? strtolower((string) $input['sourceRef']) : null);
            } catch (InvalidArgumentException $e) {
                if ($e->getMessage() === DUPLICATE_PHOTO_MESSAGE) {
                    json_response(['duplicate' => true]);
                }
                throw $e;
            }
            if (isset($input['title']) || isset($input['alt'])) {
                $photo = update_photo($photo, $input);
            }
            json_response(['photo' => $photo]);
        }
        json_response(['error' => 'Not found'], 404);
    } catch (HttpError $e) {
        json_response(['error' => $e->getMessage()], $e->getCode());
    } catch (InvalidArgumentException $e) {
        json_response(['error' => $e->getMessage()], 422);
    } catch (Throwable $e) {
        // 4xx on purpose: the host's proxy replaces 5xx bodies with its own page, hiding the message.
        // Only admin-key callers get here, so the detail is safe to return.
        error_log('[photo-api] write API: ' . $e);
        json_response(['error' => get_class($e) . ': ' . $e->getMessage()], 422);
    }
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
    if (request_method() === 'POST') {
        handle_api_write($path);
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
    if ($path === '/api/v1/photos/titled') {
        $rows = db_all(
            "SELECT p.*, a.slug AS album_slug, a.title AS album_title FROM photos p
             JOIN albums a ON a.id = p.album_id
             WHERE a.visibility = 'public' AND (p.title != '' OR p.alt != '')
             ORDER BY p.taken_at IS NULL, p.taken_at DESC LIMIT 2000",
        );
        $photos = array_map(fn($p) => [
            'id' => $p['id'],
            'albumSlug' => $p['album_slug'],
            'albumTitle' => $p['album_title'],
            'title' => $p['title'] !== '' ? $p['title'] : null,
            'alt' => $p['alt'] !== '' ? $p['alt'] : null,
            'takenAt' => $p['taken_at'],
            'thumbSrc' => variant_url($p, 'public', 320),
        ], $rows);
        json_response(['photos' => $photos], 200, api_headers(false));
    }
    if ($path === '/api/v1/shared' || preg_match('#^/api/v1/shared/([a-z0-9-]+)$#', $path, $m)) {
        $email = mb_strtolower(trim((string) ($_GET['email'] ?? '')));
        if (!$authorized || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            json_response(['error' => 'API key and email required'], 401);
        }
        $shared = fn(array $album, bool $withPhotos) => api_album($album, (bool) $album['share_downloads'], $withPhotos)
            + ['downloads' => (bool) $album['share_downloads']];
        if ($path === '/api/v1/shared') {
            $albums = array_map(fn($a) => $shared($a, false), albums_shared_with($email));
            json_response(['albums' => $albums], 200, api_headers(true));
        }
        $album = find_album_by_slug($m[1]);
        if (!$album || !in_array($email, album_shared_with($album), true)) {
            json_response(['error' => 'Not found'], 404, api_headers(true));
        }
        json_response(['album' => $shared($album, true)], 200, api_headers(true));
    }
    json_response(['error' => 'Not found'], 404);
}
