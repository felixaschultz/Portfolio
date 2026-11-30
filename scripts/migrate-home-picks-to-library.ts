/**
 * Point the home page's photo picks (hero, favorites, spotlight, selected work) at the self-hosted
 * photo library instead of Sanity-hosted or Flickr images.
 *
 * Each pick is matched to its library copy by album and original filename:
 *   - Sanity picks: the library album with the gallery's slug (or title), photo with the asset's filename.
 *   - Flickr picks: the library album with the Flickr album's title, photo whose filename is the Flickr title.
 * Matched picks keep their _key, framing and stack pose; unmatched picks are left as they are.
 * Both the published Home page and an unpublished draft of it are updated.
 *
 * Usage:
 *   npm run migrate:home-picks             # dry run — show what would change
 *   npm run migrate:home-picks -- --write  # save the changes to Sanity
 *
 * Env: SANITY_PROJECT_ID, SANITY_DATASET, SANITY_API_TOKEN (write access), PHOTO_API_URL, PHOTO_API_KEY,
 *      FLICKR_API_KEY (only needed for Flickr picks)
 */
import { config } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@sanity/client";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Precedence: shell environment > .env.local > .env (dotenv never overwrites an already-set variable).
config({ path: resolve(rootDir, ".env.local") });
config({ path: resolve(rootDir, ".env") });

const PICK_FIELDS = ["heroImage", "favoritePhotos", "spotlightSlides", "selectedWork"] as const;
type PickField = (typeof PICK_FIELDS)[number];

type Pick = {
  _key: string;
  _type?: string;
  libraryPhotoId?: string;
  flickrPhotoId?: string;
  flickrAlbumId?: string;
  imageKey?: string;
  framing?: unknown;
  stackPose?: unknown;
  /** Added by the query below (not stored): where a Sanity pick's image lives. */
  _source?: PickSource | null;
  [field: string]: unknown;
};

type HomeDoc = { _id: string } & Partial<Record<PickField, Pick[]>>;

type PickSource = {
  gallerySlug?: string;
  galleryTitle?: { en?: string; da?: string; de?: string };
  filename?: string;
};

type LibraryPhoto = {
  id: string;
  title: string | null;
  alt: string | null;
  src: string;
  srcSet: string;
  fullSrc: string;
  fullSrcSet: string;
  blurSrc: string;
  originalName?: string | null;
};

type LibraryAlbum = { slug: string; title: string; visibility: "public" | "private" };

const libraryUrl = (process.env.PHOTO_API_URL?.trim() || "https://photo-api.felix-schultz.dk").replace(/\/$/, "");
const libraryKey = process.env.PHOTO_API_KEY?.trim() ?? "";

async function libraryGet<T>(path: string): Promise<T> {
  const res = await fetch(`${libraryUrl}${path}`, { headers: { Authorization: `Bearer ${libraryKey}` } });
  if (!res.ok) throw new Error(`Library GET ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function flickrCall<T>(method: string, params: Record<string, string>): Promise<T | null> {
  const apiKey = process.env.FLICKR_API_KEY;
  if (!apiKey) return null;
  const url = new URL("https://www.flickr.com/services/rest/");
  url.search = new URLSearchParams({ method, api_key: apiKey, format: "json", nojsoncallback: "1", ...params }).toString();
  const data = (await (await fetch(url)).json()) as T & { stat: string; message?: string };
  if (data.stat !== "ok") throw new Error(`Flickr ${method}: ${data.message ?? data.stat}`);
  return data;
}

/** Same rules as the library's slugify() (and the site's libraryMatchKey). */
function matchKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/æ/g, "ae").replace(/ø/g, "oe").replace(/å/g, "aa").replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const stripExtension = (name: string) => name.replace(/\.[a-z0-9]+$/i, "").toLowerCase();

/** Same as Studio's libraryThumbUrl(): the largest srcset entry up to 480px wide. */
function thumbUrl(photo: LibraryPhoto, maxWidth = 480): string {
  const entries = photo.srcSet
    .split(",")
    .map((entry) => entry.trim().split(/\s+/))
    .map(([url, descriptor]) => ({ url, width: parseInt(descriptor ?? "", 10) }))
    .filter((entry) => entry.url && entry.width > 0 && entry.width <= maxWidth)
    .sort((a, b) => b.width - a.width);
  return entries[0]?.url ?? photo.src;
}

/** The fields Studio's library picker writes — everything else from the old source is dropped. */
function libraryPick(pick: Pick, album: LibraryAlbum, photo: LibraryPhoto): Pick {
  const alt = photo.alt ?? photo.title;
  return {
    _key: pick._key,
    ...(pick._type ? { _type: pick._type } : {}),
    libraryAlbumSlug: album.slug,
    libraryAlbumTitle: album.title,
    libraryPhotoId: photo.id,
    libraryPhotoUrl: photo.fullSrc,
    librarySrcSet: photo.fullSrcSet,
    libraryThumbUrl: thumbUrl(photo),
    libraryBlurUrl: photo.blurSrc,
    ...(alt ? { libraryAlt: alt } : {}),
    ...(pick.framing ? { framing: pick.framing } : {}),
    ...(pick.stackPose ? { stackPose: pick.stackPose } : {}),
  };
}

async function main() {
  const write = process.argv.includes("--write");
  const projectId = process.env.SANITY_PROJECT_ID;
  if (!projectId) throw new Error("SANITY_PROJECT_ID is not set.");
  if (!libraryKey) throw new Error("PHOTO_API_KEY is not set — it's needed to read the photos' original filenames.");

  const sanity = createClient({
    projectId,
    dataset: process.env.SANITY_DATASET ?? "production",
    apiVersion: process.env.SANITY_API_VERSION ?? "2024-05-16",
    token: process.env.SANITY_API_TOKEN,
    useCdn: false,
    perspective: "raw",
  });

  const withSource = `{..., "_source": select(defined(imageKey) => {
    "gallerySlug": gallery->slug.current,
    "galleryTitle": gallery->title,
    "filename": gallery->images[_key == ^.imageKey][0].image.asset->originalFilename
  })}`;
  const docs = await sanity.fetch<HomeDoc[]>(
    `*[_id in ["homePage", "drafts.homePage"]]{_id, ${PICK_FIELDS.map((f) => `${f}[]${withSource}`).join(", ")}}`,
  );
  if (docs.length === 0) throw new Error("No homePage document found.");

  const { albums } = await libraryGet<{ albums: LibraryAlbum[] }>("/api/v1/albums");
  const albumByKey = new Map<string, LibraryAlbum>();
  for (const album of albums) {
    albumByKey.set(album.slug, album);
    albumByKey.set(matchKey(album.title), album);
  }
  const findAlbum = (...candidates: (string | undefined)[]) =>
    candidates.map((c) => (c ? albumByKey.get(matchKey(c)) : undefined)).find(Boolean);

  const photosCache = new Map<string, Promise<LibraryPhoto[]>>();
  const albumPhotos = (slug: string) => {
    if (!photosCache.has(slug)) {
      photosCache.set(slug, libraryGet<{ album: { photos: LibraryPhoto[] } }>(`/api/v1/albums/${slug}`).then((d) => d.album.photos));
    }
    return photosCache.get(slug)!;
  };
  const flickrAlbumTitles = new Map<string, Promise<string | undefined>>();
  const flickrAlbumTitle = (id: string) => {
    if (!flickrAlbumTitles.has(id)) {
      flickrAlbumTitles.set(
        id,
        flickrCall<{ photoset: { title: { _content: string } } }>("flickr.photosets.getInfo", { photoset_id: id }).then((d) => d?.photoset.title._content),
      );
    }
    return flickrAlbumTitles.get(id)!;
  };

  /** The library pick replacing `pick`, or the reason there isn't one. */
  async function migrate(pick: Pick): Promise<{ pick: Pick; label: string } | { skip: string }> {
    let album: LibraryAlbum | undefined;
    let wanted: (photo: LibraryPhoto) => boolean;
    let label: string;

    if (pick.flickrPhotoId) {
      if (!process.env.FLICKR_API_KEY) return { skip: `Flickr ${pick.flickrPhotoId}: FLICKR_API_KEY not set` };
      const info = await flickrCall<{ photo: { title: { _content: string } } }>("flickr.photos.getInfo", { photo_id: pick.flickrPhotoId });
      const title = info?.photo.title._content ?? "";
      const albumTitle = pick.flickrAlbumId ? await flickrAlbumTitle(pick.flickrAlbumId) : undefined;
      album = findAlbum(albumTitle);
      label = `Flickr "${albumTitle ?? "?"}" / ${title || pick.flickrPhotoId}`;
      if (!title) return { skip: `${label}: Flickr photo has no title to match on` };
      wanted = (photo) => !!photo.originalName && stripExtension(photo.originalName) === stripExtension(title);
    } else {
      const source = pick._source;
      if (!source?.filename) return { skip: `Sanity pick ${pick._key}: gallery image or filename not found` };
      const { galleryTitle: t } = source;
      album = findAlbum(source.gallerySlug, t?.en, t?.da, t?.de);
      label = `Sanity ${source.gallerySlug} / ${source.filename}`;
      wanted = (photo) => photo.originalName?.toLowerCase() === source.filename!.toLowerCase();
    }

    if (!album) return { skip: `${label}: no library album` };
    if (album.visibility !== "public") return { skip: `${label}: library album ${album.slug} is private` };
    const matches = (await albumPhotos(album.slug)).filter(wanted);
    if (matches.length !== 1) return { skip: `${label}: ${matches.length} matching photos in ${album.slug}` };
    return { pick: libraryPick(pick, album, matches[0]), label: `${label} → ${album.slug}/${matches[0].id}` };
  }

  let changedTotal = 0;
  let skippedTotal = 0;
  for (const doc of docs) {
    console.log(`\n${doc._id}`);
    const patch: Partial<Record<PickField, Pick[]>> = {};
    for (const field of PICK_FIELDS) {
      const rows = doc[field];
      if (!rows?.length) continue;
      let changed = false;
      const next: Pick[] = [];
      for (const pick of rows) {
        const { _source, ...stored } = pick;
        if (pick.libraryPhotoId) {
          next.push(stored);
          continue;
        }
        const result = await migrate(pick);
        if ("skip" in result) {
          console.log(`  ${field.padEnd(16)} ✗ ${result.skip}`);
          skippedTotal++;
          next.push(stored);
        } else {
          console.log(`  ${field.padEnd(16)} ✓ ${result.label}`);
          changedTotal++;
          changed = true;
          next.push(result.pick);
        }
      }
      if (changed) patch[field] = next;
    }
    if (write && Object.keys(patch).length) {
      await sanity.patch(doc._id).set(patch).commit();
      console.log("  saved");
    }
  }

  console.log(`\n${changedTotal} picks ${write ? "moved" : "would move"} to the library · ${skippedTotal} left as they are`);
  if (!write && changedTotal) console.log("Dry run — nothing saved. Re-run with --write to save.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
