<?php
declare(strict_types=1);
defined('PHOTO_API') || exit;

const UPLOAD_STALE_SECONDS = 86400;
const DUPLICATE_PHOTO_MESSAGE = 'Already in this album.';

// ── Paths ─────────────────────────────────────────────────────────────────────

function original_path(array $photo): string
{
    return STORAGE_DIR . '/originals/' . substr($photo['id'], 0, 2) . '/' . $photo['id'] . '.' . $photo['ext'];
}

/** Public variants live under /media (served by Apache directly once rendered). */
function public_variant_path(string $photoId, int $width, string $format): string
{
    return MEDIA_DIR . "/$photoId/$width.$format";
}

/** Private variants behind /p/ (signed, expiring) are only ever served through PHP after a signature check. */
function private_variant_path(string $photoId, int $width, string $format): string
{
    return STORAGE_DIR . "/cache/$photoId/$width.$format";
}

/**
 * Private variants for the site and shared albums: under the album's secret token, so Apache
 * serves them from disk like public ones (every PHP hit counts against the host's process limit).
 */
function secret_variant_path(string $token, string $photoId, int $width, string $format): string
{
    return MEDIA_DIR . "/x/$token/$photoId/$width.$format";
}

/** The album's secret media token, created on first use. */
function album_media_token(string $albumId): string
{
    $token = (string) (db_one('SELECT media_token FROM albums WHERE id = ?', [$albumId])['media_token'] ?? '');
    if ($token === '') {
        $token = random_id(16);
        db_run('UPDATE albums SET media_token = ? WHERE id = ?', [$token, $albumId]);
    }
    return $token;
}

/** Invalidates every secret image link of the album; a new token is made on next use. */
function rotate_album_media_token(array $album): void
{
    $token = (string) (db_one('SELECT media_token FROM albums WHERE id = ?', [$album['id']])['media_token'] ?? '');
    if ($token !== '' && preg_match('/^[a-f0-9]{32}$/', $token)) {
        remove_dir(MEDIA_DIR . "/x/$token");
    }
    db_run('UPDATE albums SET media_token = NULL WHERE id = ?', [$album['id']]);
}

function remove_dir(string $dir): void
{
    if (!is_dir($dir)) {
        return;
    }
    foreach (scandir($dir) ?: [] as $entry) {
        if ($entry !== '.' && $entry !== '..') {
            $path = "$dir/$entry";
            is_dir($path) ? remove_dir($path) : @unlink($path);
        }
    }
    @rmdir($dir);
}

/** Drops every rendered copy of a photo (they're re-rendered on demand). */
function purge_variants(array $photo): void
{
    remove_dir(MEDIA_DIR . "/{$photo['id']}");
    remove_dir(STORAGE_DIR . "/cache/{$photo['id']}");
    $token = (string) (db_one('SELECT media_token FROM albums WHERE id = ?', [$photo['album_id']])['media_token'] ?? '');
    if ($token !== '') {
        remove_dir(MEDIA_DIR . "/x/$token/{$photo['id']}");
    }
}

// ── Albums ────────────────────────────────────────────────────────────────────

function find_album(string $id): ?array
{
    return db_one('SELECT * FROM albums WHERE id = ?', [$id]);
}

function find_album_by_slug(string $slug): ?array
{
    return db_one('SELECT * FROM albums WHERE slug = ?', [$slug]);
}

/** Albums with photo counts and the cover row (explicit cover, else first photo). */
function list_albums(bool $includePrivate): array
{
    $where = $includePrivate ? '' : "WHERE a.visibility = 'public'";
    $albums = db_all(
        "SELECT a.*, COUNT(p.id) AS photo_count, MIN(p.taken_at) AS first_taken_at
         FROM albums a LEFT JOIN photos p ON p.album_id = a.id
         $where
         GROUP BY a.id
         ORDER BY COALESCE(a.taken_at, MIN(p.taken_at), a.created_at) DESC",
    );
    foreach ($albums as &$album) {
        $album['cover'] = album_cover($album);
    }
    return $albums;
}

function album_cover(array $album): ?array
{
    if (!empty($album['cover_photo_id'])) {
        $cover = db_one('SELECT * FROM photos WHERE id = ? AND album_id = ?', [$album['cover_photo_id'], $album['id']]);
        if ($cover) {
            return $cover;
        }
    }
    return db_one('SELECT * FROM photos WHERE album_id = ? ORDER BY taken_at IS NULL, taken_at, original_name LIMIT 1', [$album['id']]);
}

function album_photos(string $albumId): array
{
    return db_all('SELECT * FROM photos WHERE album_id = ? ORDER BY taken_at IS NULL, taken_at, original_name', [$albumId]);
}

function unique_slug(string $wanted, ?string $exceptAlbumId = null): string
{
    $base = slugify($wanted);
    $slug = $base;
    for ($i = 2; ; $i++) {
        $existing = find_album_by_slug($slug);
        if (!$existing || $existing['id'] === $exceptAlbumId) {
            return $slug;
        }
        $slug = "$base-$i";
    }
}

function normalize_date(?string $value): ?string
{
    $value = trim((string) $value);
    return preg_match('/^\d{4}-\d{2}-\d{2}$/', $value) ? $value : null;
}

function create_album(string $title, string $visibility = 'private', array $extra = []): array
{
    $title = trim($title) ?: 'Untitled album';
    $id = random_id();
    $now = now_iso();
    db_run(
        'INSERT INTO albums (id, slug, title, description, visibility, taken_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [
            $id,
            unique_slug(trim((string) ($extra['slug'] ?? '')) ?: $title),
            $title,
            trim((string) ($extra['description'] ?? '')),
            $visibility === 'public' ? 'public' : 'private',
            normalize_date($extra['taken_at'] ?? null),
            $now,
            $now,
        ],
    );
    return find_album($id);
}

/** Trimmed, de-duplicated (case-insensitive) tags; accepts an array or a comma-separated string. */
function normalize_tags(mixed $value): array
{
    $items = is_array($value) ? $value : explode(',', (string) $value);
    $tags = [];
    foreach ($items as $item) {
        $tag = trim(preg_replace('/\s+/', ' ', (string) $item) ?? '');
        if ($tag !== '' && !isset($tags[mb_strtolower($tag)])) {
            $tags[mb_strtolower($tag)] = mb_substr($tag, 0, 60);
        }
    }
    return array_slice(array_values($tags), 0, 40);
}

/** Category slugs (matching the site's Sanity categories). */
function normalize_categories(mixed $value): array
{
    $slugs = array_map(fn($v) => slugify((string) $v), is_array($value) ? $value : explode(',', (string) $value));
    return array_slice(array_values(array_unique(array_filter($slugs, fn($s) => $s !== '' && $s !== 'album'))), 0, 20);
}

function album_tags(array $album): array
{
    return json_decode($album['tags'] ?? '[]', true) ?: [];
}

function album_categories(array $album): array
{
    return json_decode($album['categories'] ?? '[]', true) ?: [];
}

/** Lower-cased, de-duplicated email addresses (comma, space or newline separated). */
function normalize_emails(mixed $value): array
{
    $items = is_array($value) ? $value : preg_split('/[\s,;]+/', (string) $value);
    $emails = [];
    foreach ($items as $item) {
        $email = mb_strtolower(trim((string) $item));
        if ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $emails[$email] = true;
        }
    }
    return array_slice(array_keys($emails), 0, 100);
}

function album_shared_with(array $album): array
{
    return json_decode($album['shared_with'] ?? '[]', true) ?: [];
}

const INVITE_LOCALES = ['da', 'en', 'de'];

/**
 * Asks the portfolio site to email an album invite to $emails (it sends through its own mail
 * provider). Signed with `invite_secret`, which the site has as PHOTO_LIBRARY_INVITE_SECRET; the
 * site also checks with this library that each address really is on the album's share list.
 * Returns how many invites went out; throws with a readable message otherwise.
 */
function send_share_invites(array $album, array $emails, string $locale): int
{
    $secret = trim((string) config('invite_secret', ''));
    if (strlen($secret) < 32) {
        throw new RuntimeException('Invites aren’t set up — add invite_secret to config.php (and PHOTO_LIBRARY_INVITE_SECRET on the site).');
    }
    $emails = array_values(array_intersect(normalize_emails($emails), album_shared_with($album)));
    if (!$emails) {
        return 0;
    }
    $body = json_encode([
        'album' => $album['slug'],
        'emails' => $emails,
        'locale' => in_array($locale, INVITE_LOCALES, true) ? $locale : 'da',
    ]);
    $timestamp = time();
    $signature = hash_hmac('sha256', "$timestamp.$body", $secret);
    $url = rtrim((string) config('site_url', 'https://www.felix-schultz.net'), '/') . '/api/library/invite';

    if (!function_exists('curl_init')) {
        throw new RuntimeException('Sending invites needs the curl extension.');
    }
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $body,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_USERAGENT => 'photo-api (+' . base_url() . ')',
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            "X-Library-Signature: t=$timestamp,s=$signature",
        ],
    ]);
    $response = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $error = $response === false ? curl_error($ch) : '';
    $data = is_string($response) ? json_decode($response, true) : null;
    if ($status !== 200 || !is_array($data)) {
        throw new RuntimeException('Invite email failed: ' . ($data['error'] ?? ($error ?: "site answered HTTP $status")));
    }
    return (int) ($data['sent'] ?? 0);
}

/** Albums shared with $email (any visibility), newest first, with photo counts and covers. */
function albums_shared_with(string $email): array
{
    $email = mb_strtolower(trim($email));
    return array_values(array_filter(
        list_albums(true),
        fn($album) => in_array($email, album_shared_with($album), true),
    ));
}

function update_album(array $album, array $input): array
{
    $visibility = ($input['visibility'] ?? $album['visibility']) === 'public' ? 'public' : 'private';
    $title = trim((string) ($input['title'] ?? $album['title'])) ?: $album['title'];
    $slug = trim((string) ($input['slug'] ?? '')) !== '' ? unique_slug((string) $input['slug'], $album['id']) : $album['slug'];
    db_run(
        'UPDATE albums SET title = ?, slug = ?, description = ?, visibility = ?, taken_at = ?, tags = ?, categories = ?, shared_with = ?, share_downloads = ?, updated_at = ? WHERE id = ?',
        [
            $title,
            $slug,
            trim((string) ($input['description'] ?? $album['description'])),
            $visibility,
            array_key_exists('taken_at', $input) ? normalize_date($input['taken_at']) : $album['taken_at'],
            json_encode(array_key_exists('tags', $input) ? normalize_tags($input['tags']) : album_tags($album), JSON_UNESCAPED_UNICODE),
            json_encode(array_key_exists('categories', $input) ? normalize_categories($input['categories']) : album_categories($album)),
            json_encode(array_key_exists('shared_with', $input) ? normalize_emails($input['shared_with']) : album_shared_with($album)),
            array_key_exists('share_downloads', $input) ? (int) filter_var($input['share_downloads'], FILTER_VALIDATE_BOOLEAN) : (int) ($album['share_downloads'] ?? 0),
            now_iso(),
            $album['id'],
        ],
    );
    // Going private: pull the publicly served copies so old /media URLs stop working.
    if ($visibility === 'private' && $album['visibility'] === 'public') {
        foreach (album_photos($album['id']) as $photo) {
            remove_dir(MEDIA_DIR . '/' . $photo['id']);
        }
    }
    // Going public (secret copies are no longer needed) or someone lost access: their saved
    // image links must stop working.
    $removedShares = array_key_exists('shared_with', $input)
        && array_diff(album_shared_with($album), normalize_emails($input['shared_with']));
    if (($visibility === 'public' && $album['visibility'] === 'private') || $removedShares) {
        rotate_album_media_token($album);
    }
    return find_album($album['id']);
}

function delete_album(array $album): void
{
    foreach (album_photos($album['id']) as $photo) {
        delete_photo_files($photo);
    }
    rotate_album_media_token($album);
    db_run('DELETE FROM albums WHERE id = ?', [$album['id']]);
}

function set_album_cover(array $album, string $photoId): void
{
    db_run('UPDATE albums SET cover_photo_id = ?, updated_at = ? WHERE id = ?', [$photoId, now_iso(), $album['id']]);
}

// ── Site taxonomy ─────────────────────────────────────────────────────────────

const TAXONOMY_CACHE_SECONDS = 600;

/**
 * Categories and tags from the portfolio (/api/gallery-taxonomy), cached for 10 minutes.
 * Falls back to the last good copy (or empty lists) when the site can't be reached.
 */
function site_taxonomy(): array
{
    $cached = json_decode(setting('taxonomy_cache') ?? '', true);
    if (is_array($cached) && ($cached['fetchedAt'] ?? 0) > time() - TAXONOMY_CACHE_SECONDS) {
        return $cached;
    }
    [$data, $error] = fetch_site_taxonomy();
    if ($data === null) {
        set_setting('taxonomy_error', gmdate('Y-m-d H:i') . ' UTC: ' . $error);
        return is_array($cached) ? $cached : ['categories' => [], 'tags' => [], 'fetchedAt' => 0];
    }
    $taxonomy = ['categories' => $data['categories'], 'tags' => $data['tags'], 'fetchedAt' => time()];
    set_setting('taxonomy_cache', json_encode($taxonomy, JSON_UNESCAPED_UNICODE));
    set_setting('taxonomy_error', '');
    return $taxonomy;
}

/** @return array{0: ?array, 1: string} decoded taxonomy (or null) and the reason it failed */
function fetch_site_taxonomy(): array
{
    $url = rtrim((string) config('site_url', 'https://www.felix-schultz.net'), '/') . '/api/gallery-taxonomy';
    $userAgent = 'photo-api (+' . base_url() . ')';
    $status = 0;
    $error = '';

    // curl first: it's what the Sanity imports use, so it's known to work on the host.
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 3,
            CURLOPT_TIMEOUT => 8,
            CURLOPT_CONNECTTIMEOUT => 4,
            CURLOPT_USERAGENT => $userAgent,
            CURLOPT_HTTPHEADER => ['Accept: application/json'],
        ]);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $error = $body === false ? 'curl: ' . curl_error($ch) : '';
    } else {
        $body = @file_get_contents($url, false, stream_context_create(['http' => [
            'timeout' => 8,
            'user_agent' => $userAgent,
            'header' => "Accept: application/json\r\n",
            'ignore_errors' => true,
        ]]));
        if ($body === false) {
            $error = 'file_get_contents failed (allow_url_fopen off?)';
        } elseif (preg_match('#HTTP/\S+\s+(\d{3})#', implode("\n", $http_response_header ?? []), $m)) {
            $status = (int) $m[1];
        }
    }

    if (!is_string($body)) {
        return [null, "$error ($url)"];
    }
    $data = json_decode($body, true);
    if ($status >= 400 || !is_array($data) || !isset($data['categories'], $data['tags'])) {
        return [null, "HTTP $status, unexpected response from $url: " . mb_substr(trim(strip_tags($body)), 0, 120)];
    }
    return [$data, ''];
}

// ── Photos ────────────────────────────────────────────────────────────────────

function find_photo(string $id): ?array
{
    return db_one('SELECT * FROM photos WHERE id = ?', [$id]);
}

function find_photo_with_album(string $id): ?array
{
    return db_one(
        'SELECT p.*, a.visibility AS album_visibility, a.slug AS album_slug FROM photos p JOIN albums a ON a.id = p.album_id WHERE p.id = ?',
        [$id],
    );
}

function update_photo(array $photo, array $input): array
{
    db_run('UPDATE photos SET title = ?, alt = ?, updated_at = ? WHERE id = ?', [
        trim((string) ($input['title'] ?? $photo['title'])),
        trim((string) ($input['alt'] ?? $photo['alt'])),
        now_iso(),
        $photo['id'],
    ]);
    return find_photo($photo['id']);
}

function delete_photo_files(array $photo): void
{
    @unlink(original_path($photo));
    purge_variants($photo);
}

function delete_photo(array $photo): void
{
    delete_photo_files($photo);
    db_run('DELETE FROM photos WHERE id = ?', [$photo['id']]);
    db_run('UPDATE albums SET cover_photo_id = NULL WHERE cover_photo_id = ?', [$photo['id']]);
}

/**
 * Stores an uploaded file as a new photo in $album. The original is kept byte-for-byte; the
 * sizes the site uses and the dashboard thumbnail are rendered now, anything else on first request.
 */
function ingest_photo(array $album, string $tmpPath, string $originalName, ?string $sourceRef = null): array
{
    $info = @getimagesize($tmpPath);
    $mime = $info['mime'] ?? '';
    if (!$info || !isset(ACCEPTED_MIME[$mime])) {
        throw new InvalidArgumentException('Not a supported image (JPEG, PNG or WebP).');
    }
    $sha1 = sha1_file($tmpPath);
    if (db_one('SELECT id FROM photos WHERE album_id = ? AND sha1 = ?', [$album['id'], $sha1])) {
        throw new InvalidArgumentException(DUPLICATE_PHOTO_MESSAGE);
    }

    $exif = read_exif($tmpPath, $mime);
    [$width, $height] = [(int) $info[0], (int) $info[1]];
    if (orientation_swaps_axes((int) ($exif['orientation'] ?? 1))) {
        [$width, $height] = [$height, $width];
    }

    $photo = [
        'id' => random_id(),
        'album_id' => $album['id'],
        'original_name' => mb_substr(basename($originalName), 0, 200),
        'ext' => ACCEPTED_MIME[$mime],
        'mime' => $mime,
        'bytes' => (int) filesize($tmpPath),
        'sha1' => $sha1,
        'width' => $width,
        'height' => $height,
        'title' => '',
        'alt' => '',
        'taken_at' => exif_date_to_iso($exif['dateTimeOriginal'] ?? null),
        'exif' => json_encode($exif, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
        'flickr_photo_id' => null,
        'source_ref' => $sourceRef !== null && $sourceRef !== '' ? $sourceRef : null,
        'created_at' => now_iso(),
        'updated_at' => now_iso(),
    ];

    $dest = original_path($photo);
    if (!is_dir(dirname($dest))) {
        mkdir(dirname($dest), 0755, true);
    }
    if (!@rename($tmpPath, $dest)) {
        throw new RuntimeException('Could not store the original file.');
    }

    db_run(
        'INSERT INTO photos (' . implode(', ', array_keys($photo)) . ') VALUES (' . implode(', ', array_fill(0, count($photo), '?')) . ')',
        array_values($photo),
    );

    try {
        prerender_site_variants($photo, (string) $album['visibility']);
    } catch (Throwable $e) {
        // Not fatal — missing sizes are rendered on first request (or by npm run library:warm).
        error_log('[photo-api] pre-rendering sizes failed for ' . $photo['id'] . ': ' . $e->getMessage());
    }
    try {
        render_variant($photo, $dest, DASHBOARD_THUMB_WIDTH, 'webp', private_variant_path($photo['id'], DASHBOARD_THUMB_WIDTH, 'webp'));
    } catch (Throwable $e) {
        // Not fatal — the thumbnail is retried on first view.
        error_log('[photo-api] thumbnail failed for ' . $photo['id'] . ': ' . $e->getMessage());
    }
    return find_photo($photo['id']);
}

// ── Chunked uploads ───────────────────────────────────────────────────────────

function chunk_path(string $uploadId): string
{
    return STORAGE_DIR . "/chunks/$uploadId.part";
}

function cleanup_stale_uploads(): void
{
    $cutoff = gmdate('Y-m-d\TH:i:s\Z', time() - UPLOAD_STALE_SECONDS);
    foreach (db_all('SELECT id FROM uploads WHERE created_at < ?', [$cutoff]) as $row) {
        @unlink(chunk_path($row['id']));
    }
    db_run('DELETE FROM uploads WHERE created_at < ?', [$cutoff]);
}

function start_upload(array $album, string $name, int $size): string
{
    if ($size <= 0) {
        throw new InvalidArgumentException('Empty file.');
    }
    cleanup_stale_uploads();
    $id = random_id(12);
    db_run('INSERT INTO uploads (id, album_id, original_name, size, created_at) VALUES (?, ?, ?, ?, ?)', [$id, $album['id'], $name, $size, now_iso()]);
    touch(chunk_path($id));
    return $id;
}

/**
 * Writes the raw request body at $offset. Chunks are sequential, but $offset may be behind the
 * bytes received so far: a retried chunk overwrites whatever a failed attempt left past it.
 */
function append_upload_chunk(array $upload, int $offset): int
{
    if ($offset < 0 || $offset > (int) $upload['received']) {
        throw new InvalidArgumentException("Expected offset {$upload['received']} or less, got $offset.");
    }
    $in = fopen('php://input', 'rb');
    $out = fopen(chunk_path($upload['id']), 'cb');
    ftruncate($out, $offset);
    fseek($out, $offset);
    $written = stream_copy_to_stream($in, $out);
    fclose($in);
    fclose($out);
    $received = $offset + (int) $written;
    if ($received > (int) $upload['size']) {
        throw new InvalidArgumentException('More data than announced.');
    }
    db_run('UPDATE uploads SET received = ? WHERE id = ?', [$received, $upload['id']]);
    return $received;
}

/** True when the album already has a file with this content hash. */
function album_has_sha1(array $album, string $sha1): bool
{
    $sha1 = strtolower(trim($sha1));
    return $sha1 !== '' && db_one('SELECT id FROM photos WHERE album_id = ? AND sha1 = ?', [$album['id'], $sha1]) !== null;
}

/**
 * True when the album already has the photo imported from $ref (e.g. a Sanity asset hash).
 * Photos imported before source refs existed are matched once by filename, and the ref is
 * recorded on them so later runs match directly.
 */
function album_has_source(array $album, string $ref, string $name): bool
{
    $ref = strtolower(trim($ref));
    if ($ref === '') {
        return false;
    }
    if (db_one('SELECT id FROM photos WHERE album_id = ? AND source_ref = ?', [$album['id'], $ref])) {
        return true;
    }
    $legacy = $name !== ''
        ? db_one('SELECT id FROM photos WHERE album_id = ? AND source_ref IS NULL AND original_name = ? LIMIT 1', [$album['id'], basename($name)])
        : null;
    if (!$legacy) {
        return false;
    }
    db_run('UPDATE photos SET source_ref = ? WHERE id = ?', [$ref, $legacy['id']]);
    return true;
}

function finish_upload(array $upload, ?string $sourceRef = null): array
{
    if ((int) $upload['received'] !== (int) $upload['size']) {
        throw new InvalidArgumentException('Upload incomplete.');
    }
    $album = find_album($upload['album_id']);
    $path = chunk_path($upload['id']);
    db_run('DELETE FROM uploads WHERE id = ?', [$upload['id']]);
    try {
        return ingest_photo($album, $path, $upload['original_name'], $sourceRef);
    } finally {
        @unlink($path);
    }
}
