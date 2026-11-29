<?php
declare(strict_types=1);
defined('PHOTO_API') || exit;

/** Raises memory_limit to at least $bytes (never lowers it); returns the effective limit in bytes. */
function raise_memory_limit(int $bytes): int
{
    if (ini_bytes((string) ini_get('memory_limit')) < $bytes) {
        @ini_set('memory_limit', (string) $bytes);
    }
    return ini_bytes((string) ini_get('memory_limit'));
}

/** 'imagick' when available (lower memory for big files), otherwise 'gd'. */
function image_engine(): string
{
    return extension_loaded('imagick') && class_exists('Imagick') ? 'imagick' : 'gd';
}

function format_supported(string $format): bool
{
    if (image_engine() === 'imagick') {
        return in_array(strtoupper($format === 'jpg' ? 'jpeg' : $format), Imagick::queryFormats(), true);
    }
    $info = function_exists('gd_info') ? gd_info() : [];
    return $format === 'jpg' ? !empty($info['JPEG Support']) : !empty($info['WebP Support']);
}

// ── EXIF ──────────────────────────────────────────────────────────────────────

function exif_rational(mixed $value): ?float
{
    if (is_int($value) || is_float($value)) {
        return (float) $value;
    }
    if (is_string($value) && preg_match('#^(-?\d+)/(\d+)$#', $value, $m)) {
        return (int) $m[2] === 0 ? null : (int) $m[1] / (int) $m[2];
    }
    return is_numeric($value) ? (float) $value : null;
}

/**
 * Camera metadata worth showing. GPS is deliberately not kept — and rendered
 * variants never carry metadata — so locations don't leak from published images.
 */
function read_exif(string $path, string $mime): array
{
    if ($mime !== 'image/jpeg' || !function_exists('exif_read_data')) {
        return [];
    }
    $raw = @exif_read_data($path, null, true);
    if (!is_array($raw)) {
        return [];
    }
    $ifd0 = $raw['IFD0'] ?? [];
    $exif = $raw['EXIF'] ?? [];

    $exposure = $exif['ExposureTime'] ?? null;
    $fNumber = exif_rational($exif['FNumber'] ?? null);
    $focal = exif_rational($exif['FocalLength'] ?? null);
    $iso = $exif['ISOSpeedRatings'] ?? ($exif['PhotographicSensitivity'] ?? null);

    $out = array_filter([
        'make' => isset($ifd0['Make']) ? trim((string) $ifd0['Make']) : null,
        'model' => isset($ifd0['Model']) ? trim((string) $ifd0['Model']) : null,
        'lens' => isset($exif['UndefinedTag:0xA434']) ? trim((string) $exif['UndefinedTag:0xA434']) : (isset($exif['LensModel']) ? trim((string) $exif['LensModel']) : null),
        'exposure' => is_string($exposure) ? $exposure : null,
        'aperture' => $fNumber ? 'f/' . rtrim(rtrim(number_format($fNumber, 1), '0'), '.') : null,
        'focalLength' => $focal ? round($focal) . 'mm' : null,
        'iso' => is_array($iso) ? (int) reset($iso) : ($iso !== null ? (int) $iso : null),
        'dateTimeOriginal' => $exif['DateTimeOriginal'] ?? null,
    ], fn($v) => $v !== null && $v !== '' && $v !== 0);

    $orientation = (int) ($ifd0['Orientation'] ?? 1);
    if ($orientation >= 2 && $orientation <= 8) {
        $out['orientation'] = $orientation;
    }
    return $out;
}

/** "2024:05:01 12:30:00" → "2024-05-01T12:30:00" (camera local time, no zone). */
function exif_date_to_iso(?string $value): ?string
{
    if (!$value || !preg_match('/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/', $value, $m) || $m[1] === '0000') {
        return null;
    }
    return "$m[1]-$m[2]-$m[3]T$m[4]:$m[5]:$m[6]";
}

function orientation_swaps_axes(int $orientation): bool
{
    return $orientation >= 5 && $orientation <= 8;
}

// ── Rendering ─────────────────────────────────────────────────────────────────

/** Target display size for a requested width — never upscales past the original. */
function variant_size(array $photo, int $width): array
{
    $w = min($width, (int) $photo['width']);
    $h = max(1, (int) round((int) $photo['height'] * $w / max(1, (int) $photo['width'])));
    return [$w, $h];
}

/** Renders a resized, orientation-corrected, metadata-free copy of the original to $dest (atomic). */
function render_variant(array $photo, string $sourcePath, int $width, string $format, string $dest): void
{
    if (!format_supported($format)) {
        throw new RuntimeException("This server can't write $format images.");
    }
    $dir = dirname($dest);
    if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
        throw new RuntimeException("Cannot create $dir");
    }
    @set_time_limit(120);
    $tmp = $dest . '.' . random_id(4) . '.tmp';
    $orientation = (int) (json_decode($photo['exif'] ?? '{}', true)['orientation'] ?? 1);
    [$w, $h] = variant_size($photo, $width);

    if (image_engine() === 'imagick') {
        render_with_imagick($sourcePath, $orientation, $w, $h, $format, $tmp);
    } else {
        render_with_gd($sourcePath, (string) $photo['mime'], $orientation, $w, $h, $format, $tmp);
    }
    if (!@rename($tmp, $dest)) {
        @unlink($tmp);
        throw new RuntimeException("Cannot write $dest");
    }
}

function render_with_imagick(string $src, int $orientation, int $w, int $h, string $format, string $tmp): void
{
    $im = new Imagick();
    // Lets the JPEG decoder downscale while reading — big memory saving on 40+ MP files.
    $im->setOption('jpeg:size', ($w * 2) . 'x' . ($h * 2));
    $im->readImage($src . '[0]');
    if ($im->getImageColorspace() === Imagick::COLORSPACE_CMYK) {
        $im->transformImageColorspace(Imagick::COLORSPACE_SRGB);
    }
    if (method_exists($im, 'autoOrient')) {
        $im->autoOrient();
    } else {
        apply_imagick_orientation($im, $orientation);
    }
    $im->resizeImage($w, $h, Imagick::FILTER_LANCZOS, 1);
    $im->stripImage();
    if ($format === 'jpg') {
        $im->setImageBackgroundColor('white');
        $im = $im->mergeImageLayers(Imagick::LAYERMETHOD_FLATTEN);
        $im->setImageFormat('jpeg');
        $im->setInterlaceScheme(Imagick::INTERLACE_PLANE);
        $im->setImageCompressionQuality((int) config('jpeg_quality', 85));
    } else {
        $im->setImageFormat('webp');
        $im->setImageCompressionQuality((int) config('webp_quality', 82));
    }
    $im->writeImage($tmp);
    $im->clear();
}

function apply_imagick_orientation(Imagick $im, int $orientation): void
{
    match ($orientation) {
        2 => $im->flopImage(),
        3 => $im->rotateImage('none', 180),
        4 => $im->flipImage(),
        5 => $im->transposeImage(),
        6 => $im->rotateImage('none', 90),
        7 => $im->transverseImage(),
        8 => $im->rotateImage('none', 270),
        default => null,
    };
}

function render_with_gd(string $src, string $mime, int $orientation, int $w, int $h, string $format, string $tmp): void
{
    // GD decodes the full bitmap: ~5 bytes/pixel plus the resized copy. Only ever raise the limit.
    raise_memory_limit(1024 * 1024 * 1024);
    $source = match ($mime) {
        'image/jpeg' => @imagecreatefromjpeg($src),
        'image/png' => @imagecreatefrompng($src),
        'image/webp' => @imagecreatefromwebp($src),
        default => false,
    };
    if (!$source) {
        throw new RuntimeException('Could not decode image (out of memory or unsupported file).');
    }

    // Resize first (pre-rotation axes), then rotate the small image.
    [$rw, $rh] = orientation_swaps_axes($orientation) ? [$h, $w] : [$w, $h];
    $dst = imagecreatetruecolor($rw, $rh);
    if ($format === 'jpg') {
        imagefill($dst, 0, 0, imagecolorallocate($dst, 255, 255, 255));
    } else {
        imagealphablending($dst, false);
        imagesavealpha($dst, true);
    }
    imagecopyresampled($dst, $source, 0, 0, 0, 0, $rw, $rh, imagesx($source), imagesy($source));
    unset($source);

    if (in_array($orientation, [2, 5, 7], true)) {
        imageflip($dst, IMG_FLIP_HORIZONTAL);
    }
    $angle = match ($orientation) {
        3 => 180,
        4 => 180,
        5, 8 => 90,
        6, 7 => -90,
        default => 0,
    };
    if ($orientation === 4) {
        imageflip($dst, IMG_FLIP_HORIZONTAL); // 4 = vertical flip = 180° + horizontal flip
    }
    if ($angle !== 0) {
        $dst = imagerotate($dst, $angle, 0);
    }

    if ($format === 'jpg') {
        imageinterlace($dst, true);
        $ok = imagejpeg($dst, $tmp, (int) config('jpeg_quality', 85));
    } else {
        $ok = imagewebp($dst, $tmp, (int) config('webp_quality', 82));
    }
    unset($dst);
    if (!$ok) {
        throw new RuntimeException("Could not encode $format.");
    }
}
