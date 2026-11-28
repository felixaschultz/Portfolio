<?php
declare(strict_types=1);
defined('PHOTO_API') || exit;

const LOGIN_MAX_ATTEMPTS = 8;
const LOGIN_WINDOW_SECONDS = 900;
const SESSION_LIFETIME = 14 * 86400;

function start_session(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    session_save_path(STORAGE_DIR . '/sessions');
    session_name('photo_admin');
    ini_set('session.gc_maxlifetime', (string) SESSION_LIFETIME);
    ini_set('session.use_strict_mode', '1');
    session_set_cookie_params([
        'lifetime' => SESSION_LIFETIME,
        'path' => '/',
        'secure' => str_starts_with(base_url(), 'https://'),
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    session_start();
}

function admin_exists(): bool
{
    return setting('admin_email') !== null && setting('admin_password_hash') !== null;
}

function is_logged_in(): bool
{
    start_session();
    return ($_SESSION['admin'] ?? false) === true;
}

function require_login(): void
{
    if (!is_logged_in()) {
        if (str_starts_with(request_path(), '/actions/')) {
            json_response(['error' => 'Session expired — please log in again.'], 401);
        }
        redirect('/login');
    }
}

function csrf_token(): string
{
    start_session();
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = random_id(32);
    }
    return $_SESSION['csrf'];
}

function require_csrf(): void
{
    $sent = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? ($_POST['_csrf'] ?? '');
    if (!is_string($sent) || !hash_equals(csrf_token(), $sent)) {
        abort(419, 'Invalid or missing CSRF token — reload the page.');
    }
}

function login_blocked(): bool
{
    db_run('DELETE FROM login_attempts WHERE at < ?', [time() - LOGIN_WINDOW_SECONDS]);
    $row = db_one('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ?', [client_ip()]);
    return (int) ($row['n'] ?? 0) >= LOGIN_MAX_ATTEMPTS;
}

function attempt_login(string $email, string $password): bool
{
    if (login_blocked()) {
        return false;
    }
    $storedEmail = setting('admin_email') ?? '';
    $hash = setting('admin_password_hash') ?? '';
    $ok = hash_equals($storedEmail, mb_strtolower(trim($email))) && password_verify($password, $hash);
    if (!$ok) {
        db_run('INSERT INTO login_attempts (ip, at) VALUES (?, ?)', [client_ip(), time()]);
        return false;
    }
    if (password_needs_rehash($hash, PASSWORD_DEFAULT)) {
        set_setting('admin_password_hash', password_hash($password, PASSWORD_DEFAULT));
    }
    db_run('DELETE FROM login_attempts WHERE ip = ?', [client_ip()]);
    start_session();
    session_regenerate_id(true);
    $_SESSION['admin'] = true;
    return true;
}

function logout(): void
{
    start_session();
    $_SESSION = [];
    session_destroy();
}

function create_admin(string $email, string $password): void
{
    set_setting('admin_email', mb_strtolower(trim($email)));
    set_setting('admin_password_hash', password_hash($password, PASSWORD_DEFAULT));
}

/** True when the request carries the write key (and writes over the API are enabled). */
function admin_api_key_valid(): bool
{
    $expected = (string) config('admin_api_key', '');
    $token = bearer_token();
    return strlen($expected) >= 32 && $token !== null && hash_equals($expected, $token);
}

/** True when the request carries the site's API key. */
function api_key_valid(): bool
{
    $token = bearer_token();
    return $token !== null && hash_equals((string) config('api_key'), $token);
}
