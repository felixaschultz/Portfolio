/**
 * Copy Sanity gallery images into the self-hosted photo library (server/photo-api).
 *
 * Each Sanity gallery becomes a library album with the same slug, so the site then serves that
 * gallery's photos from the library (keeping its Sanity categories/featured/shop settings).
 * Safe to re-run: the library remembers which Sanity asset each photo came from and skips those
 * before downloading anything.
 *
 * By default the library server downloads each original straight from Sanity's CDN (server to
 * server — nothing passes through this machine). If the host can't make outgoing requests the
 * script switches to relaying files itself; force that with --relay.
 *
 * Usage:
 *   npm run migrate:library -- --dry-run                 # list what would be copied
 *   npm run migrate:library -- --gallery faroe-islands   # one gallery (repeatable / comma-separated)
 *   npm run migrate:library -- --all                     # every gallery with Sanity-hosted images
 *   Options: --visibility private (default: public)  --concurrency 3  --relay
 *            --max-size 3072 [--quality 88]   store a resized copy (long edge, px) instead of the
 *                                             full original — via Sanity's CDN, so far less data moves
 *            --covers-only                    only set each library album's cover to the gallery's Sanity cover
 *
 * Env: SANITY_PROJECT_ID, SANITY_DATASET, SANITY_API_TOKEN, PHOTO_API_URL, PHOTO_API_ADMIN_KEY
 */
import { config } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@sanity/client";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Precedence: shell environment > .env.local > .env (dotenv never overwrites an already-set variable).
config({ path: resolve(rootDir, ".env.local") });
config({ path: resolve(rootDir, ".env") });

type LocalizedString = { en?: string; da?: string; de?: string };

type SanityGalleryImage = {
  _key: string;
  alt?: string;
  caption?: LocalizedString | string;
  url?: string;
  originalFilename?: string;
  sha1?: string;
  size?: number;
  externalUrl?: string;
};

type SanityGallery = {
  slug: string;
  coverImageKey?: string;
  title?: LocalizedString;
  description?: LocalizedString;
  takenAt?: string;
  images?: SanityGalleryImage[];
};

const GALLERIES_QUERY = `*[_type == "gallery" && defined(slug.current) && !(_id in path("drafts.**"))]
  | order(takenAt desc) {
    "slug": slug.current,
    coverImageKey,
    title,
    description,
    takenAt,
    images[] {
      _key,
      alt,
      caption,
      externalUrl,
      "url": image.asset->url,
      "originalFilename": image.asset->originalFilename,
      "sha1": image.asset->sha1hash,
      "size": image.asset->size
    }
  }`;

// ── CLI args ──────────────────────────────────────────────────────────────────

function parseArgs(argv: string[]) {
  const opts = {
    dryRun: false,
    all: false,
    relay: false,
    galleries: [] as string[],
    visibility: "public",
    concurrency: 3,
    maxSize: 0,
    quality: 88,
    coversOnly: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--all") opts.all = true;
    else if (arg === "--relay") opts.relay = true;
    else if (arg === "--covers-only") opts.coversOnly = true;
    else if (arg === "--gallery") opts.galleries.push(...(argv[++i] ?? "").split(",").filter(Boolean));
    else if (arg === "--visibility") opts.visibility = argv[++i] === "private" ? "private" : "public";
    else if (arg === "--concurrency") opts.concurrency = Math.max(1, Number(argv[++i]) || 3);
    else if (arg === "--max-size") opts.maxSize = Math.max(0, Number(argv[++i]) || 0);
    else if (arg === "--quality") opts.quality = Math.min(100, Math.max(40, Number(argv[++i]) || 88));
    else throw new Error(`Unknown option ${arg}`);
  }
  if (!opts.all && opts.galleries.length === 0 && !opts.dryRun) {
    throw new Error("Pass --gallery <slug>, --all, or --dry-run to see what would be copied.");
  }
  return opts;
}

// ── Photo library write API ───────────────────────────────────────────────────

const libraryUrl = (process.env.PHOTO_API_URL?.trim() || "https://photo-api.felix-schultz.dk").replace(/\/$/, "");
const adminKey = process.env.PHOTO_API_ADMIN_KEY?.trim() ?? "";

/** The host's proxy rate-limits bursts (429) — back off and retry rather than failing the photo. */
const MAX_RETRIES = 6;
let rateLimitNoticeShown = false;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function libraryPost<T>(path: string, body: unknown, rawBody?: Uint8Array<ArrayBuffer>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${libraryUrl}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminKey}`,
        "Content-Type": rawBody ? "application/octet-stream" : "application/json",
      },
      body: rawBody ?? JSON.stringify(body),
    });
    if ((res.status === 429 || res.status === 503) && attempt < MAX_RETRIES) {
      const retryAfter = Number(res.headers.get("retry-after"));
      // 5s, 10s, 20s, 40s, 60s, 60s (plus jitter so parallel workers don't retry in lockstep)
      const delay = (retryAfter > 0 ? retryAfter * 1000 : Math.min(60_000, 5000 * 2 ** attempt)) + Math.random() * 1000;
      if (!rateLimitNoticeShown) {
        rateLimitNoticeShown = true;
        console.warn(`    … server is rate-limiting (HTTP ${res.status}) — waiting and retrying. If this keeps happening, use --concurrency 1.`);
      }
      await res.body?.cancel();
      await sleep(delay);
      continue;
    }
    const json = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status} for ${path}`);
    return json;
  }
}

function localized(value: LocalizedString | string | undefined): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  return value.en || value.da || value.de || "";
}

function imageSource(image: SanityGalleryImage): string | null {
  return image.url ?? (image.externalUrl && /^https?:\/\//.test(image.externalUrl) ? image.externalUrl : null);
}

type CopyResult = "copied" | "skipped" | "failed";

/** Turned off for the rest of the run if the library server can't download from Sanity itself. */
let serverPull = true;
/** Set from --max-size/--quality: fetch a resized copy from Sanity's image CDN instead of the original. */
let resize: { maxSize: number; quality: number } | null = null;

/** Sanity CDN transform (never upscales; keeps the source format). External URLs are used as-is. */
function downloadUrl(image: SanityGalleryImage): string {
  const source = imageSource(image)!;
  if (!resize || !image.url) return source;
  const { maxSize, quality } = resize;
  return `${image.url}?w=${maxSize}&h=${maxSize}&fit=max&q=${quality}`;
}

async function copyImage(albumSlug: string, image: SanityGalleryImage): Promise<CopyResult> {
  const source = imageSource(image)!;
  const name = image.originalFilename || decodeURIComponent(source.split("/").pop()?.split("?")[0] ?? "") || `${image._key}.jpg`;

  // Sanity's asset hash identifies the source (it is not the downloaded file's SHA-1, so it's only
  // ever sent as sourceRef) — the library stores it, so re-runs skip even resized copies.
  const sourceRef = image.sha1;
  const url = downloadUrl(image);

  if (serverPull && image.url) {
    try {
      const result = await libraryPost<{ duplicate?: boolean }>("/api/v1/imports", {
        album: albumSlug,
        url,
        name,
        sourceRef,
        title: localized(image.caption),
        alt: image.alt ?? "",
      });
      return result.duplicate ? "skipped" : "copied";
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/download failed|allow_url_fopen|^Not found$/i.test(message)) {
        console.error(`    ✗ ${name}: ${message}`);
        return "failed";
      }
      if (serverPull) {
        serverPull = false;
        console.warn(`    ! Library server can't download from Sanity (${message}) — relaying files through this machine instead.`);
      }
    }
  }
  type Start = { uploadId?: string; chunkSize?: number; duplicate?: boolean };
  const startUpload = (size: number) =>
    libraryPost<Start>("/api/v1/uploads", { album: albumSlug, name, size, sourceRef });
  try {
    // The library can say "already have it" by sourceRef before anything is downloaded.
    let start: Start | null = sourceRef && image.size && !resize ? await startUpload(image.size) : null;
    if (start?.duplicate) return "skipped";
    // Resized copies have an unknown size until downloaded; the start below still checks sourceRef first.

    const res = await fetch(url);
    if (!res.ok) throw new Error(`download HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());

    if (!start || bytes.byteLength !== image.size) {
      start = await startUpload(bytes.byteLength);
      if (start.duplicate) return "skipped";
    }
    const { uploadId, chunkSize = 4 * 1024 * 1024 } = start;

    for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
      await libraryPost(`/api/v1/uploads/${uploadId}/chunk?offset=${offset}`, null, bytes.slice(offset, offset + chunkSize));
    }
    const finish = await libraryPost<{ duplicate?: boolean }>(`/api/v1/uploads/${uploadId}/finish`, {
      sourceRef,
      title: localized(image.caption),
      alt: image.alt ?? "",
    });
    return finish.duplicate ? "skipped" : "copied";
  } catch (err) {
    console.error(`    ✗ ${name}: ${err instanceof Error ? err.message : err}`);
    return "failed";
  }
}

/** Same rule as the site (gallery-cover.ts): the explicit cover, else the first image. */
function sanityCoverImage(gallery: SanityGallery, images: SanityGalleryImage[]): SanityGalleryImage | undefined {
  return images.find((img) => img._key === gallery.coverImageKey) ?? images[0];
}

/** Points the library album's cover at the photo imported from the gallery's Sanity cover. */
async function syncCover(albumSlug: string, gallery: SanityGallery, images: SanityGalleryImage[]): Promise<boolean> {
  const cover = sanityCoverImage(gallery, images);
  if (!cover?.sha1) return false;
  try {
    await libraryPost(`/api/v1/albums/${albumSlug}/cover`, { sourceRef: cover.sha1 });
    return true;
  } catch (err) {
    console.error(`    ✗ cover: ${err instanceof Error ? err.message : err}`);
    return false;
  }
}

/** Runs `fn` over `items` with at most `limit` in flight. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await fn(items[index]);
      }
    }),
  );
  return results;
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  if (typeof fetch !== "function") {
    throw new Error(`Node ${process.versions.node} is too old (no fetch) — run \`nvm use\` (the repo pins Node 22) and try again.`);
  }
  const opts = parseArgs(process.argv.slice(2));
  serverPull = !opts.relay;
  resize = opts.maxSize > 0 ? { maxSize: opts.maxSize, quality: opts.quality } : null;
  const projectId = process.env.SANITY_PROJECT_ID;
  if (!projectId) throw new Error("SANITY_PROJECT_ID is not set.");
  if (!opts.dryRun && adminKey.length < 32) {
    throw new Error("Set PHOTO_API_ADMIN_KEY (the admin_api_key from the library's config.php) in .env.local.");
  }

  const sanity = createClient({
    projectId,
    dataset: process.env.SANITY_DATASET ?? "production",
    apiVersion: process.env.SANITY_API_VERSION ?? "2024-05-16",
    token: process.env.SANITY_API_TOKEN,
    useCdn: false,
    perspective: "published",
  });

  const all = await sanity.fetch<SanityGallery[]>(GALLERIES_QUERY);
  const wanted = opts.galleries.length ? all.filter((g) => opts.galleries.includes(g.slug)) : all;
  const missing = opts.galleries.filter((slug) => !all.some((g) => g.slug === slug));
  if (missing.length) console.warn(`Not found in Sanity: ${missing.join(", ")}`);

  const work = wanted
    .map((g) => ({ gallery: g, images: (g.images ?? []).filter((img) => imageSource(img)) }))
    .filter((w) => w.images.length > 0);

  const totalBytes = work.flatMap((w) => w.images).reduce((sum, img) => sum + (img.size ?? 0), 0);
  console.log(`${work.length} galleries with Sanity-hosted images · ${work.reduce((n, w) => n + w.images.length, 0)} images · ~${(totalBytes / 1024 ** 2).toFixed(0)} MB`);
  console.log(
    `Target: ${libraryUrl} (new albums ${opts.visibility}, ${serverPull ? "server downloads from Sanity" : "relayed through this machine"}, ` +
      `${resize ? `resized to ${resize.maxSize}px q${resize.quality}` : "full originals"})\n`,
  );

  if (opts.dryRun) {
    for (const { gallery, images } of work) {
      console.log(`  ${gallery.slug.padEnd(48)} ${String(images.length).padStart(4)} images  ${localized(gallery.title)}`);
    }
    console.log("\nDry run — nothing copied. Re-run with --gallery <slug> or --all.");
    return;
  }

  const totals = { copied: 0, skipped: 0, failed: 0 };
  for (const { gallery, images } of work) {
    const title = localized(gallery.title) || gallery.slug;
    const { album, created } = await libraryPost<{ album: { slug: string }; created: boolean }>("/api/v1/albums", {
      title,
      slug: gallery.slug,
      description: localized(gallery.description),
      takenAt: gallery.takenAt,
      visibility: opts.visibility,
    });
    if (album.slug !== gallery.slug) {
      console.warn(`  ! ${gallery.slug}: library gave it slug "${album.slug}" — it won't replace the Sanity gallery's photos.`);
    }
    console.log(`→ ${album.slug} (${created ? "new album" : "existing album"}) · ${images.length} images`);

    if (!opts.coversOnly) {
      const results = await mapLimit(images, opts.concurrency, (img) => copyImage(album.slug, img));
      const counts = { copied: 0, skipped: 0, failed: 0 };
      for (const r of results) counts[r]++;
      console.log(`    ${counts.copied} copied · ${counts.skipped} already there · ${counts.failed} failed`);
      for (const key of Object.keys(totals) as CopyResult[]) totals[key] += counts[key];
    }
    if (await syncCover(album.slug, gallery, images)) console.log("    cover set");
  }

  console.log(`\nDone: ${totals.copied} copied · ${totals.skipped} already there · ${totals.failed} failed`);
  if (totals.failed) {
    console.log("Re-run the same command to retry failures — finished files are skipped.");
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
