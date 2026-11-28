<?php
declare(strict_types=1);

const PHOTO_API = true;

// Errors go to the log, never into responses (they'd corrupt JSON and image bodies).
ini_set('display_errors', '0');
ini_set('log_errors', '1');
define('APP_ROOT', dirname(__DIR__));
define('STORAGE_DIR', APP_ROOT . '/storage');
define('MEDIA_DIR', APP_ROOT . '/media');

/** Rendered widths. Anything else is rejected so URLs can't be used to fill the disk. */
const VARIANT_WIDTHS = [160, 320, 480, 640, 1024, 1600, 2048, 3072];
const VARIANT_FORMATS = ['webp', 'jpg'];
const DASHBOARD_THUMB_WIDTH = 480;

const ACCEPTED_MIME = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'];

$configFile = APP_ROOT . '/config.php';
if (!is_file($configFile)) {
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    exit("Missing config.php — copy config.sample.php to config.php and fill in the secrets.\n");
}
$GLOBALS['photo_api_config'] = require $configFile;

function config(string $key, mixed $default = null): mixed
{
    return $GLOBALS['photo_api_config'][$key] ?? $default;
}

foreach (['app_secret', 'api_key'] as $secretKey) {
    if (strlen((string) config($secretKey, '')) < 32) {
        http_response_code(500);
        header('Content-Type: text/plain; charset=utf-8');
        exit("config.php: '$secretKey' must be at least 32 characters.\n");
    }
}

foreach ([STORAGE_DIR . '/originals', STORAGE_DIR . '/cache', STORAGE_DIR . '/chunks', STORAGE_DIR . '/sessions', MEDIA_DIR] as $dir) {
    if (!is_dir($dir) && !@mkdir($dir, 0755, true)) {
        http_response_code(500);
        exit("Cannot create $dir — check folder permissions.\n");
    }
}

date_default_timezone_set('UTC');

require __DIR__ . '/http.php';
require __DIR__ . '/db.php';
require __DIR__ . '/auth.php';
require __DIR__ . '/images.php';
require __DIR__ . '/library.php';
require __DIR__ . '/media.php';
require __DIR__ . '/api.php';
require __DIR__ . '/view.php';
require __DIR__ . '/dashboard.php';
