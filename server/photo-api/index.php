<?php
declare(strict_types=1);

// `php -S … index.php` (local dev): let the built-in server serve existing assets/media like Apache does.
if (PHP_SAPI === 'cli-server') {
    $devPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    if (preg_match('#^/(assets|media)/#', $devPath) && is_file(__DIR__ . $devPath)) {
        return false;
    }
}

require __DIR__ . '/lib/bootstrap.php';

$path = request_path();
$method = request_method();

try {
    if (preg_match('#^/media/([a-f0-9]{16})/(\d+)\.(webp|jpg)$#', $path, $m)) {
        serve_public_variant($m[1], (int) $m[2], $m[3]);
    }
    if (preg_match('#^/media/x/([a-f0-9]{32})/([a-f0-9]{16})/(\d+)\.(webp|jpg)$#', $path, $m)) {
        serve_secret_variant($m[1], $m[2], (int) $m[3], $m[4]);
    }
    if (preg_match('#^/p/([a-f0-9]{16})/(\d+)\.(webp|jpg)$#', $path, $m)) {
        serve_private_variant($m[1], (int) $m[2], $m[3]);
    }
    if (preg_match('#^/original/([a-f0-9]{16})$#', $path, $m)) {
        serve_original($m[1]);
    }
    if (str_starts_with($path, '/api/')) {
        handle_api($path);
    }
    if (preg_match('#^/actions/([a-z-]+)$#', $path, $m)) {
        handle_action($m[1]);
    }

    match (true) {
        $path === '/' => page_albums(),
        $path === '/login' => page_login(),
        $path === '/logout' && $method === 'POST' => (function (): never {
            require_csrf();
            logout();
            redirect('/login');
        })(),
        $path === '/setup' => page_setup(),
        $path === '/system' => page_system(),
        (bool) preg_match('#^/albums/([a-f0-9]{16})$#', $path, $m) => page_album($m[1]),
        default => abort(404, 'Page not found'),
    };
} catch (HttpError $e) {
    $status = $e->getCode();
    if (str_starts_with($path, '/api/') || str_starts_with($path, '/actions/')) {
        json_response(['error' => $e->getMessage()], $status);
    }
    if (preg_match('#^/(media|p|original)/#', $path)) {
        http_response_code($status);
        header('Content-Type: text/plain; charset=utf-8');
        header('Cache-Control: no-store');
        exit($e->getMessage());
    }
    page('message', ['title' => (string) $status, 'message' => $e->getMessage()], $status);
} catch (Throwable $e) {
    error_log('[photo-api] ' . $e);
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    exit('Something went wrong. Check the PHP error log.');
}
