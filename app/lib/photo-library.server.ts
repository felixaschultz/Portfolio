import type { GalleryCategoryRef, GalleryDetail, GalleryImageItem, GalleryListItem, GalleryNavItem } from "./galleries";
import { isPreviewMode } from "./preview.server";

/**
 * Self-hosted photo library (photo-api.felix-schultz.dk, `server/photo-api/`).
 * Public albums are read anonymously; in site preview mode the API key is sent so
 * private albums (with signed, expiring image URLs) are included too.
 */

const DEFAULT_BASE_URL = "https://photo-api.felix-schultz.dk";
/** The library is optional — a slow or down server must never hold up page renders. */
const REQUEST_TIMEOUT_MS = 4000;
const LIST_CACHE_TTL_MS = 10_000;
/** Paths under /photography/ that already belong to other routes. */
const RESERVED_SLUGS = new Set(["photos", "tag", "category"]);

// ── API types (mirror server/photo-api/lib/api.php) ──────────────────────────

export type LibraryPhoto = {
  id: string;
  width: number;
  height: number;
  title: string | null;
  alt: string | null;
  takenAt: string | null;
  src: string;
  srcSet: string;
  fullSrc: string;
  fullSrcSet: string;
  jpgSrc: string;
  blurSrc: string;
  /** Signed original download — only for keyed requests and shared albums that allow downloads. */
  originalUrl?: string | null;
  originalName?: string | null;
};

export type LibraryAlbum = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  visibility: "public" | "private";
  takenAt: string | null;
  photoCount: number;
  /** Free-text tags (older library versions omit these). */
  tags?: string[];
  /** Slugs of the site's Sanity gallery categories. */
  categories?: string[];
  cover: LibraryPhoto | null;
  updatedAt: string;
};

type LibraryAlbumDetail = LibraryAlbum & { photos: LibraryPhoto[] };

// ── Requests ──────────────────────────────────────────────────────────────────

function baseUrl(): string {
  return (process.env.PHOTO_API_URL?.trim() || DEFAULT_BASE_URL).replace(/\/$/, "");
}

/** Only preview requests carry the key — public pages must never see private albums. */
function apiKeyForRequest(): string | null {
  if (!isPreviewMode()) return null;
  const key = process.env.PHOTO_API_KEY?.trim();
  if (!key) console.warn("[photo-library] PHOTO_API_KEY not set — private albums unavailable in preview");
  return key || null;
}

async function apiGet<T>(path: string, key: string | null): Promise<T | null> {
  try {
    const res = await fetch(`${baseUrl()}${path}`, {
      headers: key ? { Authorization: `Bearer ${key}` } : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } catch (err) {
    console.error(`[photo-library] GET ${path} failed:`, err);
    return null;
  }
}

/** Shared by the many loaders that need the list in one request; keyed so private albums never leak into public responses. */
const albumsCache = new Map<string, { promise: Promise<LibraryAlbum[]>; expiresAt: number }>();

export function fetchLibraryAlbums(): Promise<LibraryAlbum[]> {
  const key = apiKeyForRequest();
  const cacheKey = key ? "preview" : "public";
  const now = Date.now();
  const cached = albumsCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.promise;

  const promise = apiGet<{ albums: LibraryAlbum[] }>("/api/v1/albums", key).then((data) =>
    (data?.albums ?? []).filter((a) => a.photoCount > 0 && a.cover && !RESERVED_SLUGS.has(a.slug)),
  );
  albumsCache.set(cacheKey, { promise, expiresAt: now + LIST_CACHE_TTL_MS });
  return promise;
}

async function fetchLibraryAlbumDetail(slug: string): Promise<LibraryAlbumDetail | null> {
  if (RESERVED_SLUGS.has(slug) || !/^[a-z0-9-]+$/.test(slug)) return null;
  const data = await apiGet<{ album: LibraryAlbumDetail }>(`/api/v1/albums/${slug}`, apiKeyForRequest());
  return data?.album ?? null;
}

// ── Albums shared with clients (account page) ────────────────────────────────

export type SharedLibraryAlbum = LibraryAlbum & { downloads: boolean };
export type SharedLibraryAlbumDetail = SharedLibraryAlbum & { photos: LibraryPhoto[] };

/**
 * The library checks the email against the album's share list; callers must pass an email the
 * visitor has proven (the account session), since the key itself can read any shared album.
 */
function sharedApiKey(): string | null {
  const key = process.env.PHOTO_API_KEY?.trim();
  if (!key) console.warn("[photo-library] PHOTO_API_KEY not set — shared albums unavailable");
  return key || null;
}

export async function fetchSharedLibraryAlbums(verifiedEmail: string): Promise<SharedLibraryAlbum[]> {
  const key = sharedApiKey();
  if (!key) return [];
  const data = await apiGet<{ albums: SharedLibraryAlbum[] }>(
    `/api/v1/shared?email=${encodeURIComponent(verifiedEmail)}`,
    key,
  );
  return (data?.albums ?? []).filter((a) => a.photoCount > 0);
}

export async function fetchSharedLibraryAlbum(
  slug: string,
  verifiedEmail: string,
): Promise<SharedLibraryAlbumDetail | null> {
  const key = sharedApiKey();
  if (!key || !/^[a-z0-9-]+$/.test(slug)) return null;
  const data = await apiGet<{ album: SharedLibraryAlbumDetail }>(
    `/api/v1/shared/${slug}?email=${encodeURIComponent(verifiedEmail)}`,
    key,
  );
  return data?.album ?? null;
}

// ── Search ────────────────────────────────────────────────────────────────────

export type TitledPhoto = {
  /** Image key as albums use it, for galleryPhotoPath(). */
  key: string;
  albumSlug: string;
  albumTitle: string;
  title: string | null;
  alt: string | null;
  takenAt: string | null;
  thumb: string;
};

/** Photos with a title or alt text in public albums — one request, for site search. */
export async function fetchTitledLibraryPhotos(): Promise<TitledPhoto[]> {
  type Row = { id: string; albumSlug: string; albumTitle: string; title: string | null; alt: string | null; takenAt: string | null; thumbSrc: string };
  const data = await apiGet<{ photos: Row[] }>("/api/v1/photos/titled", null);
  return (data?.photos ?? []).map((p) => ({
    key: `library-${p.id}`,
    albumSlug: p.albumSlug,
    albumTitle: p.albumTitle,
    title: p.title,
    alt: p.alt,
    takenAt: p.takenAt,
    thumb: p.thumbSrc,
  }));
}

// ── Studio pickers ────────────────────────────────────────────────────────────

/** Every album incl. private ones — only for signed-in Studio sessions (see api.studio.library.*). */
export async function fetchLibraryAlbumsForStudio(): Promise<LibraryAlbum[]> {
  const key = sharedApiKey();
  if (!key) return [];
  const data = await apiGet<{ albums: LibraryAlbum[] }>("/api/v1/albums", key);
  return (data?.albums ?? []).filter((a) => a.photoCount > 0);
}

export async function fetchLibraryAlbumPhotosForStudio(slug: string): Promise<LibraryPhoto[] | null> {
  const key = sharedApiKey();
  if (!key || !/^[a-z0-9-]+$/.test(slug)) return null;
  const data = await apiGet<{ album: LibraryAlbumDetail }>(`/api/v1/albums/${slug}`, key);
  return data?.album?.photos ?? null;
}

// ── Matching galleries from other sources ────────────────────────────────────

/** Same rules as the library's slugify(), so "Faroe Islands 2024" and its slug compare equal. */
export function libraryMatchKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/æ/g, "ae").replace(/ø/g, "oe").replace(/å/g, "aa").replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Finds the library album that duplicates a gallery from Sanity/Flickr (by slug or title).
 * The library is the preferred source while galleries are being migrated to it.
 */
export function createLibraryMatcher(albums: LibraryAlbum[]) {
  const byKey = new Map<string, LibraryAlbum>();
  for (const album of albums) {
    byKey.set(album.slug, album);
    byKey.set(libraryMatchKey(album.title), album);
  }
  return (...candidates: (string | undefined)[]): LibraryAlbum | undefined => {
    for (const candidate of candidates) {
      const match = candidate ? byKey.get(libraryMatchKey(candidate)) : undefined;
      if (match) return match;
    }
    return undefined;
  };
}

// ── Mapping to the site's gallery shapes ─────────────────────────────────────

/** YYYY-MM-DD, matching how Sanity and Flickr galleries are dated and sorted. */
export function libraryAlbumDate(album: LibraryAlbum): string {
  return album.takenAt?.slice(0, 10) ?? album.updatedAt.slice(0, 10);
}

function sameInAllLocales(value: string) {
  return { en: value, da: value, de: value };
}

function libraryPhotoToImage(photo: LibraryPhoto): GalleryImageItem {
  return {
    _key: `library-${photo.id}`,
    imageUrl: photo.src,
    imageSrcSet: photo.srcSet,
    imageFullUrl: photo.fullSrc,
    imageFullSrcSet: photo.fullSrcSet,
    imageBlurUrl: photo.blurSrc,
    alt: photo.alt ?? photo.title ?? undefined,
    caption: photo.title ?? undefined,
    width: photo.width,
    height: photo.height,
    shareImageUrl: photo.jpgSrc,
  };
}

/**
 * @param categoryRefs the site's published categories — album category slugs are resolved against
 *   these (unknown slugs are dropped), so library albums appear on the category pages.
 */
export function libraryAlbumToListItem(album: LibraryAlbum, categoryRefs: GalleryCategoryRef[] = []): GalleryListItem {
  const cover = album.cover!;
  const bySlug = new Map(categoryRefs.map((c) => [c.slug, c]));
  return {
    _id: `library-${album.id}`,
    slug: album.slug,
    title: sameInAllLocales(album.title),
    description: album.description ? sameInAllLocales(album.description) : undefined,
    tags: album.tags ?? [],
    categories: (album.categories ?? []).flatMap((slug) => bySlug.get(slug) ?? []),
    takenAt: libraryAlbumDate(album),
    imageCount: album.photoCount,
    coverUrl: cover.src,
    coverOgUrl: cover.jpgSrc,
    coverSrcSet: cover.srcSet,
    coverBlurUrl: cover.blurSrc,
  };
}

export function libraryAlbumToNavItem(album: LibraryAlbum): GalleryNavItem {
  return {
    slug: album.slug,
    title: sameInAllLocales(album.title),
    coverUrl: album.cover!.src,
    coverSrcSet: album.cover!.srcSet,
    coverBlurUrl: album.cover!.blurSrc,
  };
}

/**
 * Cover fields for a Sanity gallery whose photos now come from the library, so its cards, hero,
 * and social previews stop depending on Sanity-hosted images.
 */
export function libraryCoverFields(
  album: LibraryAlbum,
  withHero = false,
): Pick<GalleryListItem, "coverUrl" | "coverSrcSet" | "coverBlurUrl" | "coverOgUrl" | "coverHeroUrl" | "coverHeroSrcSet"> {
  const cover = album.cover!;
  return {
    coverUrl: cover.src,
    coverSrcSet: cover.srcSet,
    coverBlurUrl: cover.blurSrc,
    coverOgUrl: cover.jpgSrc,
    ...(withHero ? { coverHeroUrl: cover.fullSrc, coverHeroSrcSet: cover.fullSrcSet } : {}),
  };
}

export async function fetchLibraryGalleryDetail(
  slug: string,
  categoryRefs: GalleryCategoryRef[] = [],
): Promise<GalleryDetail | null> {
  const album = await fetchLibraryAlbumDetail(slug);
  if (!album || !album.cover || album.photos.length === 0) return null;
  return { ...libraryAlbumToListItem(album, categoryRefs), images: album.photos.map(libraryPhotoToImage) };
}

export async function fetchLibraryAlbumImages(slug: string): Promise<GalleryImageItem[]> {
  const album = await fetchLibraryAlbumDetail(slug);
  return album?.photos.map(libraryPhotoToImage) ?? [];
}
