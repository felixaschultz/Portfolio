<?php
declare(strict_types=1);
defined('PHOTO_API') || exit;

// ── Pages ─────────────────────────────────────────────────────────────────────

function page_setup(): never
{
    if (admin_exists()) {
        redirect('/login');
    }
    $token = (string) ($_GET['token'] ?? $_POST['token'] ?? '');
    $expected = (string) config('setup_token', '');
    if ($expected === '' || !hash_equals($expected, $token)) {
        page('message', ['title' => 'Setup', 'message' => 'Open /setup?token=… with the setup_token from config.php.'], 403);
    }

    $error = null;
    if (request_method() === 'POST') {
        require_csrf();
        $email = trim((string) ($_POST['email'] ?? ''));
        $password = (string) ($_POST['password'] ?? '');
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $error = 'Enter a valid email address.';
        } elseif (strlen($password) < 12) {
            $error = 'Use at least 12 characters for the password.';
        } elseif ($password !== ($_POST['password_confirm'] ?? '')) {
            $error = 'Passwords don’t match.';
        } else {
            create_admin($email, $password);
            attempt_login($email, $password);
            redirect('/');
        }
    }
    page('setup', ['title' => 'Setup', 'token' => $token, 'error' => $error]);
}

function page_login(): never
{
    if (!admin_exists()) {
        page('message', ['title' => 'Setup required', 'message' => 'No admin account yet — open /setup?token=… with the setup_token from config.php.']);
    }
    if (is_logged_in()) {
        redirect('/');
    }
    $error = null;
    if (request_method() === 'POST') {
        require_csrf();
        if (login_blocked()) {
            $error = 'Too many attempts — try again in 15 minutes.';
        } elseif (attempt_login((string) ($_POST['email'] ?? ''), (string) ($_POST['password'] ?? ''))) {
            redirect('/');
        } else {
            $error = 'Wrong email or password.';
        }
    }
    page('login', ['title' => 'Log in', 'error' => $error]);
}

function page_albums(): never
{
    require_login();
    page('albums', ['title' => 'Albums', 'albums' => list_albums(true)]);
}

function page_album(string $id): never
{
    require_login();
    $album = find_album($id) ?? abort(404, 'Album not found');
    $photos = album_photos($id);
    $bytes = array_sum(array_map(fn($p) => (int) $p['bytes'], $photos));
    page('album', [
        'title' => $album['title'],
        'album' => $album,
        'photos' => $photos,
        'bytes' => $bytes,
        'taxonomy' => site_taxonomy(),
    ]);
}

function page_system(): never
{
    require_login();
    page('system', ['title' => 'System', 'checks' => system_checks()]);
}

function ini_bytes(string $value): int
{
    $value = trim($value);
    if ($value === '' || $value === '-1') {
        return PHP_INT_MAX;
    }
    $num = (int) $value;
    return match (strtolower(substr($value, -1))) {
        'g' => $num * 1024 ** 3,
        'm' => $num * 1024 ** 2,
        'k' => $num * 1024,
        default => $num,
    };
}

/** Host capability checks shown on the System page. Each: [label, value, ok]. */
function system_checks(): array
{
    $chunk = (int) config('chunk_size', 4 * 1024 * 1024);
    $postMax = ini_bytes((string) ini_get('post_max_size'));
    // GD rendering raises the limit to 1 GB itself (if lower); check the host actually allows that.
    $configuredMemory = (string) ini_get('memory_limit');
    $memory = raise_memory_limit(1024 * 1024 * 1024);
    $memoryValue = $memory === PHP_INT_MAX ? 'unlimited' : format_bytes($memory);
    @ini_set('memory_limit', $configuredMemory);
    $free = @disk_free_space(STORAGE_DIR);
    $used = (int) (db_one('SELECT COALESCE(SUM(bytes), 0) AS b FROM photos')['b'] ?? 0);
    $count = (int) (db_one('SELECT COUNT(*) AS n FROM photos')['n'] ?? 0);

    return [
        ['PHP version', PHP_VERSION, version_compare(PHP_VERSION, '8.1', '>=')],
        ['Image engine', image_engine() === 'imagick' ? 'Imagick (recommended)' : 'GD (works; large files need lots of memory)', true],
        ['WebP output', format_supported('webp') ? 'yes' : 'no', format_supported('webp')],
        ['JPEG output', format_supported('jpg') ? 'yes' : 'no', format_supported('jpg')],
        ['EXIF reading', function_exists('exif_read_data') ? 'yes' : 'no (dates/camera data skipped)', function_exists('exif_read_data')],
        ['SQLite', extension_loaded('pdo_sqlite') ? 'yes' : 'no', extension_loaded('pdo_sqlite')],
        ['Database schema', 'v' . db()->query('PRAGMA user_version')->fetchColumn() . ' (latest v' . max(array_keys(MIGRATIONS)) . ')', (int) db()->query('PRAGMA user_version')->fetchColumn() === max(array_keys(MIGRATIONS))],
        ['memory_limit', $configuredMemory . ($memoryValue !== format_bytes(ini_bytes($configuredMemory)) ? " (raised to $memoryValue when rendering)" : '') . (image_engine() === 'gd' ? ' — GD needs ~250 MB per 45 MP photo' : ''), image_engine() === 'imagick' || $memory >= 256 * 1024 ** 2],
        ['post_max_size', ini_get('post_max_size') . ' (chunk size ' . format_bytes($chunk) . ')', $postMax > $chunk],
        ['max_execution_time', ini_get('max_execution_time') . ' s', true],
        ['Storage writable', is_writable(STORAGE_DIR) && is_writable(MEDIA_DIR) ? 'yes' : 'no', is_writable(STORAGE_DIR) && is_writable(MEDIA_DIR)],
        ['Library', $count . ' photos · ' . format_bytes($used), true],
        (function (): array {
            $taxonomy = site_taxonomy();
            $error = setting('taxonomy_error') ?? '';
            $loaded = count($taxonomy['categories']) . ' categories, ' . count($taxonomy['tags']) . ' tags';
            return [
                'Site categories & tags',
                $error !== '' ? "$loaded (cached) — last error: $error" : $loaded,
                $error === '' && $taxonomy['categories'],
            ];
        })(),
        ['Free disk space', $free !== false ? format_bytes($free) : 'unknown', $free === false || $free > 1024 ** 3],
    ];
}

// ── JSON actions (dashboard JS) ───────────────────────────────────────────────

function action_error(Throwable $e): never
{
    $status = $e instanceof HttpError ? $e->getCode() : ($e instanceof InvalidArgumentException ? 422 : 500);
    if ($status === 500) {
        error_log('[photo-api] ' . $e);
    }
    json_response(['error' => $e->getMessage() ?: 'Something went wrong'], $status);
}

function handle_action(string $name): never
{
    require_login();
    if (request_method() !== 'POST') {
        json_response(['error' => 'Method not allowed'], 405);
    }
    require_csrf();

    try {
        // Chunk bodies are raw bytes, so their parameters travel in the query string.
        $input = $name === 'upload-chunk' ? $_GET : request_json();
        $albumFrom = fn() => find_album((string) ($input['albumId'] ?? '')) ?? abort(404, 'Album not found');
        $photoFrom = fn() => find_photo((string) ($input['photoId'] ?? '')) ?? abort(404, 'Photo not found');

        switch ($name) {
            case 'album-create':
                $album = create_album((string) ($input['title'] ?? ''), (string) ($input['visibility'] ?? 'private'));
                json_response(['album' => $album, 'url' => '/albums/' . $album['id']]);
            case 'album-update':
                $album = $albumFrom();
                $sharedBefore = album_shared_with($album);
                $album = update_album($album, $input);
                $result = ['album' => $album];
                $added = array_values(array_diff(album_shared_with($album), $sharedBefore));
                if ($added && filter_var($input['send_invites'] ?? false, FILTER_VALIDATE_BOOLEAN)) {
                    // The album is saved either way; a mail problem only comes back as a message.
                    try {
                        $result['invited'] = send_share_invites($album, $added, (string) ($input['invite_locale'] ?? 'da'));
                    } catch (Throwable $e) {
                        $result['inviteError'] = $e->getMessage();
                    }
                }
                json_response($result);
            case 'album-invite':
                $album = $albumFrom();
                json_response(['invited' => send_share_invites($album, album_shared_with($album), (string) ($input['invite_locale'] ?? 'da'))]);
            case 'album-reset-links':
                rotate_album_media_token($albumFrom());
                json_response(['ok' => true]);
            case 'album-delete':
                delete_album($albumFrom());
                json_response(['ok' => true, 'url' => '/']);
            case 'album-cover':
                $album = $albumFrom();
                set_album_cover($album, $photoFrom()['id']);
                json_response(['ok' => true]);

            case 'photo-update':
                json_response(['photo' => update_photo($photoFrom(), $input)]);
            case 'photo-delete':
                delete_photo($photoFrom());
                json_response(['ok' => true]);

            case 'upload-start':
                $id = start_upload($albumFrom(), (string) ($input['name'] ?? 'photo'), (int) ($input['size'] ?? 0));
                json_response(['uploadId' => $id, 'chunkSize' => (int) config('chunk_size', 4 * 1024 * 1024)]);
            case 'upload-chunk':
                $upload = db_one('SELECT * FROM uploads WHERE id = ?', [(string) ($input['uploadId'] ?? '')]) ?? abort(404, 'Upload not found');
                json_response(['received' => append_upload_chunk($upload, (int) ($input['offset'] ?? -1))]);
            case 'upload-finish':
                $upload = db_one('SELECT * FROM uploads WHERE id = ?', [(string) ($input['uploadId'] ?? '')]) ?? abort(404, 'Upload not found');
                $photo = finish_upload($upload);
                $album = find_album($photo['album_id']);
                json_response(['photo' => $photo, 'html' => photo_card_html($photo, $album)]);
        }
        json_response(['error' => 'Unknown action'], 404);
    } catch (Throwable $e) {
        action_error($e);
    }
}
