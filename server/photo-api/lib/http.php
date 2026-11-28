<?php
declare(strict_types=1);
defined('PHOTO_API') || exit;

final class HttpError extends RuntimeException
{
}

function abort(int $status, string $message = ''): never
{
    throw new HttpError($message ?: (string) $status, $status);
}

function json_response(mixed $data, int $status = 200, array $headers = []): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    foreach ($headers as $name => $value) {
        header("$name: $value");
    }
    echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function redirect(string $path): never
{
    header('Location: ' . $path, true, 303);
    exit;
}

function request_method(): string
{
    return strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
}

function request_path(): string
{
    $path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    return '/' . trim(rawurldecode($path), '/');
}

/** JSON request body as an array (empty array when absent/invalid). */
function request_json(): array
{
    $data = json_decode(file_get_contents('php://input') ?: '', true);
    return is_array($data) ? $data : [];
}

function client_ip(): string
{
    return $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
}

function bearer_token(): ?string
{
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (preg_match('/^Bearer\s+(\S+)$/i', $header, $m)) {
        return $m[1];
    }
    $key = $_SERVER['HTTP_X_API_KEY'] ?? '';
    return $key !== '' ? $key : null;
}

function base_url(string $path = ''): string
{
    return rtrim((string) config('base_url', ''), '/') . $path;
}

function now_iso(): string
{
    return gmdate('Y-m-d\TH:i:s\Z');
}

function random_id(int $bytes = 8): string
{
    return bin2hex(random_bytes($bytes));
}

function slugify(string $value): string
{
    $value = strtr(mb_strtolower(trim($value)), ['æ' => 'ae', 'ø' => 'oe', 'å' => 'aa', 'ä' => 'ae', 'ö' => 'oe', 'ü' => 'ue', 'ß' => 'ss']);
    $ascii = function_exists('iconv') ? (iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $value) ?: $value) : $value;
    $slug = trim((string) preg_replace('/[^a-z0-9]+/', '-', strtolower($ascii)), '-');
    return $slug !== '' ? substr($slug, 0, 80) : 'album';
}
