/**
 * Pre-render the photo library's image sizes, so visitors only ever get static files. Covers
 * private albums too when PHOTO_API_KEY is set (their sizes live under the album's secret link).
 * New uploads are rendered at upload time; this catches older photos and albums whose
 * visibility changed (that drops the rendered copies). Sizes are otherwise rendered on first request, and simply.com caps concurrent PHP
 * workers (~15) — a gallery full of new sizes then fails with "508 Resource Limit Is Reached".
 *
 * Requests exactly the URLs the site uses (grid srcset, lightbox sizes, blur placeholder), a few
 * at a time, retrying 508s. Already-rendered sizes are static files and come back instantly, so
 * re-running is cheap.
 *
 * Usage:
 *   npm run library:warm                         # all albums (public only without PHOTO_API_KEY)
 *   npm run library:warm -- --album tenor-ocean  # one or more (comma-separated)
 *   Options: --max-width 2048 (covers grid and lightbox — the largest size the API offers)  --concurrency 6
 */
import { config } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
config({ path: resolve(rootDir, ".env.local") });
config({ path: resolve(rootDir, ".env") });

type Photo = { id: string; src: string; srcSet: string; fullSrc: string; fullSrcSet: string; blurSrc: string };
type AlbumSummary = { slug: string; title: string; photoCount: number; visibility: "public" | "private" };

const libraryUrl = (process.env.PHOTO_API_URL?.trim() || "https://photo-api.felix-schultz.dk").replace(/\/$/, "");
const apiKey = process.env.PHOTO_API_KEY?.trim() || null;

function parseArgs(argv: string[]) {
  const opts = { albums: [] as string[], maxWidth: 2048, concurrency: 6 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--album") opts.albums.push(...(argv[++i] ?? "").split(",").filter(Boolean));
    else if (arg === "--max-width") opts.maxWidth = Number(argv[++i]) || 2048;
    else if (arg === "--concurrency") opts.concurrency = Math.min(10, Math.max(1, Number(argv[++i]) || 6));
    else throw new Error(`Unknown option ${arg}`);
  }
  return opts;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${libraryUrl}${path}`, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
  return (await res.json()) as T;
}

/** Every URL the site may request for a photo, up to `maxWidth` (descriptor width, e.g. "2048w"). */
function photoUrls(photo: Photo, maxWidth: number): string[] {
  const fromSrcSet = (srcSet: string) =>
    srcSet
      .split(",")
      .map((entry) => entry.trim().split(/\s+/))
      .filter(([url, descriptor]) => url && (!descriptor || parseInt(descriptor, 10) <= maxWidth))
      .map(([url]) => url);
  return [...new Set([photo.blurSrc, photo.src, ...fromSrcSet(photo.srcSet), ...fromSrcSet(photo.fullSrcSet)])];
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type WarmResult = "ready" | "failed";

async function warm(url: string): Promise<WarmResult> {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(url);
      await res.arrayBuffer();
      if (res.ok) return "ready";
      if (res.status !== 508 && res.status !== 429 && res.status < 500) return "failed";
    } catch {
      // network hiccup — retry
    }
    await sleep(2000 * 2 ** attempt + Math.random() * 1000);
  }
  console.error(`    ✗ ${url}`);
  return "failed";
}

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

async function main() {
  if (typeof fetch !== "function") {
    throw new Error(`Node ${process.versions.node} is too old (no fetch) — run \`nvm use\` and try again.`);
  }
  const opts = parseArgs(process.argv.slice(2));
  const { albums } = await getJson<{ albums: AlbumSummary[] }>("/api/v1/albums");
  const withPhotos = albums.filter((a) => a.photoCount > 0);
  const selected = opts.albums.length ? withPhotos.filter((a) => opts.albums.includes(a.slug)) : withPhotos;
  const privateCount = selected.filter((a) => a.visibility === "private").length;
  console.log(
    `${selected.length} albums (${privateCount} private) · sizes up to ${opts.maxWidth}px · ${opts.concurrency} at a time`,
  );
  if (!apiKey) console.log("PHOTO_API_KEY not set — private albums are skipped.");
  console.log("");

  const totals: Record<WarmResult, number> = { ready: 0, failed: 0 };
  for (const summary of selected) {
    const { album } = await getJson<{ album: { photos: Photo[] } }>(`/api/v1/albums/${summary.slug}`);
    const urls = album.photos.flatMap((p) => photoUrls(p, opts.maxWidth));
    const results = await mapLimit(urls, opts.concurrency, warm);
    const counts: Record<WarmResult, number> = { ready: 0, failed: 0 };
    for (const r of results) counts[r]++;
    for (const key of Object.keys(totals) as WarmResult[]) totals[key] += counts[key];
    console.log(`→ ${summary.slug}${summary.visibility === "private" ? " (private)" : ""}: ${counts.ready} sizes ready${counts.failed ? ` · ${counts.failed} failed` : ""}`);
  }
  console.log(`\nDone: ${totals.ready} sizes ready · ${totals.failed} failed${totals.failed ? " — re-run to retry" : ""}`);
  if (totals.failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
