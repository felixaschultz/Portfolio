# Photo API — photo-api.felix-schultz.dk

Self-hosted photo library: upload dashboard, original storage, on-demand resizing, and a
read API for the portfolio site. Plain PHP + SQLite, no Composer, deployable over FTP.

- **Originals are kept byte-for-byte** (JPEG/PNG/WebP) in `storage/originals/` — never web-accessible.
- **Sizes are rendered on first request** (160–3072 px, WebP or JPEG), orientation-corrected and
  stripped of all metadata (no GPS leaks). GPS isn't stored in the database either.
- **Public albums** render into `media/` once, then Apache serves them as static files with
  year-long immutable caching.
- **Private albums** are only served via HMAC-signed, expiring URLs (`/p/…?e=…&s=…`) — real
  access control, unlike Flickr's guessable-once-known static URLs. Switching an album to
  private deletes its public copies.
- New albums are **private by default**.

## Requirements

- PHP **8.1+** with `pdo_sqlite`, and GD (with WebP) or Imagick. `exif` for capture dates/camera data.
- Apache with `mod_rewrite` (`.htaccess` included). Imagick is recommended for big files — GD
  decodes the full bitmap (~250 MB RAM for a 45 MP photo).
- Check everything on the dashboard's **System** page after deploying.

## Deploy (FTP)

1. Upload the contents of this folder to the subdomain's document root (replacing the placeholder `index.php`).
2. Copy `config.sample.php` → `config.php` on the server and fill in `app_secret`, `api_key` and
   `setup_token` (each: `php -r "echo bin2hex(random_bytes(32)), PHP_EOL;"`).
3. Make sure PHP can write to `storage/` and `media/` (usually 755 is enough on shared hosting).
4. Open `https://photo-api.felix-schultz.dk/setup?token=<setup_token>` and create the admin login.
5. Verify internals are blocked — both must return **403**:
   - `https://photo-api.felix-schultz.dk/storage/library.sqlite`
   - `https://photo-api.felix-schultz.dk/config.php`
6. Check the **System** page: `post_max_size` must be larger than `chunk_size` (4 MB default).

Never overwrite `storage/` or `config.php` when uploading a new version.

## Backups

Everything lives in two places: `storage/` (originals + `library.sqlite`) and `config.php`.
`media/` and `storage/cache/` are disposable — they're re-rendered on demand.

## API

```
GET /api/v1/albums             → { albums: [...] }              (with cover)
GET /api/v1/albums/{slug}      → { album: { ..., photos: [...] } }
```

Without a key only public albums are returned. With `Authorization: Bearer <api_key>` private
albums are included, image URLs are signed (valid 24–48 h, stable per day) and each photo gets
a signed `originalUrl`. Photo fields: `id, width, height, title, alt, takenAt, exif, src, srcSet,
fullSrc, fullSrcSet, jpgSrc, blurSrc, originalUrl`.

### Write API (migrations)

Enabled only when `admin_api_key` is set in `config.php`; send it as `Authorization: Bearer <admin_api_key>`.
Used by `npm run migrate:library` in the portfolio repo to copy Sanity galleries into the library.

```
POST /api/v1/albums                        {title, slug?, description?, takenAt?, visibility?}  → existing album with that slug, or a new one
POST /api/v1/uploads                       {album, name, size, sha1?}  → {uploadId, chunkSize} | {duplicate: true}
POST /api/v1/uploads/{id}/chunk?offset=N   raw bytes
POST /api/v1/uploads/{id}/finish           {title?, alt?, sourceRef?}  → {photo} | {duplicate: true}
POST /api/v1/imports                       {album, url, name?, sourceRef?, title?, alt?}  → server downloads from cdn.sanity.io
POST /api/v1/albums/{slug}/cover           {sourceRef}  → album cover = the photo imported from that source
```

## Local development

```
php -S localhost:8080 index.php   # .htaccess isn't used here — index.php routes everything
```
