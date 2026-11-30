<?php
declare(strict_types=1);
defined('PHOTO_API') || exit;

/** Schema migrations, applied in order and tracked via PRAGMA user_version. */
const MIGRATIONS = [
    1 => <<<SQL
        CREATE TABLE settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE albums (
            id TEXT PRIMARY KEY,
            slug TEXT NOT NULL UNIQUE,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public', 'private')),
            taken_at TEXT,
            cover_photo_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE photos (
            id TEXT PRIMARY KEY,
            album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
            original_name TEXT NOT NULL,
            ext TEXT NOT NULL,
            mime TEXT NOT NULL,
            bytes INTEGER NOT NULL,
            sha1 TEXT NOT NULL,
            width INTEGER NOT NULL,
            height INTEGER NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            alt TEXT NOT NULL DEFAULT '',
            taken_at TEXT,
            exif TEXT NOT NULL DEFAULT '{}',
            flickr_photo_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX photos_album_order ON photos(album_id, taken_at, original_name);
        CREATE UNIQUE INDEX photos_album_sha1 ON photos(album_id, sha1);
        CREATE TABLE uploads (
            id TEXT PRIMARY KEY,
            album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
            original_name TEXT NOT NULL,
            size INTEGER NOT NULL,
            received INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );
        CREATE TABLE login_attempts (
            ip TEXT NOT NULL,
            at INTEGER NOT NULL
        );
        SQL,
    // Where an imported photo came from (e.g. the Sanity asset's SHA-1), so re-runs can skip it
    // even when the stored file is a resized copy with a different hash.
    2 => <<<SQL
        ALTER TABLE photos ADD COLUMN source_ref TEXT;
        CREATE INDEX photos_album_source ON photos(album_id, source_ref);
        SQL,
    // Tags (free text) and categories (slugs of the site's Sanity categories), as JSON arrays.
    3 => <<<SQL
        ALTER TABLE albums ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE albums ADD COLUMN categories TEXT NOT NULL DEFAULT '[]';
        SQL,
    // Client sharing: emails that may see the album on the site's account page (JSON array),
    // and whether they may download the originals.
    4 => <<<SQL
        ALTER TABLE albums ADD COLUMN shared_with TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE albums ADD COLUMN share_downloads INTEGER NOT NULL DEFAULT 0;
        SQL,
    // Secret directory name for a private album's static image copies (/media/x/{token}/…).
    5 => <<<SQL
        ALTER TABLE albums ADD COLUMN media_token TEXT;
        SQL,
];

function db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    $pdo = new PDO('sqlite:' . STORAGE_DIR . '/library.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    migrate($pdo);
    return $pdo;
}

function migrate(PDO $pdo): void
{
    $version = (int) $pdo->query('PRAGMA user_version')->fetchColumn();
    foreach (MIGRATIONS as $target => $sql) {
        if ($target <= $version) {
            continue;
        }
        $pdo->beginTransaction();
        $pdo->exec($sql);
        $pdo->exec("PRAGMA user_version = $target");
        $pdo->commit();
    }
}

function db_one(string $sql, array $params = []): ?array
{
    $stmt = db()->prepare($sql);
    $stmt->execute($params);
    $row = $stmt->fetch();
    return $row === false ? null : $row;
}

function db_all(string $sql, array $params = []): array
{
    $stmt = db()->prepare($sql);
    $stmt->execute($params);
    return $stmt->fetchAll();
}

function db_run(string $sql, array $params = []): int
{
    $stmt = db()->prepare($sql);
    $stmt->execute($params);
    return $stmt->rowCount();
}

function setting(string $key): ?string
{
    $row = db_one('SELECT value FROM settings WHERE key = ?', [$key]);
    return $row['value'] ?? null;
}

function set_setting(string $key, string $value): void
{
    db_run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [$key, $value]);
}
