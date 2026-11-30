import { createClient, type SanityClient } from "@sanity/client";
import {
  resolvePublicGalleryShopUrl,
  type GalleryDetail,
  type GalleryImageItem,
  type GalleryListItem,
  type GalleryNavItem,
  type PortfolioPhotoItem,
  type ResponsiveCoverImage,
} from "./galleries";
import { resolveGalleryCoverImage, resolveGalleryFirstImage } from "./gallery-cover";
import {
  applyHomeFavoriteFraming,
  framingFromGalleryHotspot,
  framingFromImageSource,
  normalizeHomeFavoriteFraming,
} from "./home-favorite-framing";
import { MAX_HOME_FAVORITES, type HomeFavoritePhoto } from "./home-favorites";
import { MAX_HOME_SPOTLIGHT_SLIDES, type HomeSpotlightSlide } from "./home-spotlight";
import { MAX_HOME_SELECTED_WORK, type HomeSelectedWorkPhoto } from "./home-selected-work";
import { resolveStackPose } from "./home-favorite-stack";
import type { Locale } from "./i18n";
import { resolveSanityString } from "./i18n";
import {
  COVER_WIDTHS_HOME_SPOTLIGHT,
  photoBlurPlaceholder,
  photoSrcSet,
  toSanityImageSource,
} from "./image.server";
import type { Project } from "./projects";
import { isPreviewMode } from "./preview.server";
// Static on purpose: these are also imported statically by routes, and Rolldown rewrites a
// dynamic import of a module that's been merged into the entry to `import("../index.js")`,
// which doesn't export its functions (TypeError at runtime in production builds).
import * as flickrLib from "./flickr.server";
import * as photoLibrary from "./photo-library.server";

const projectId = process.env.SANITY_PROJECT_ID;
const dataset = process.env.SANITY_DATASET ?? "production";
const apiVersion = process.env.SANITY_API_VERSION ?? "2024-05-16";
const token = process.env.SANITY_API_TOKEN;

export function isSanityConfigured(): boolean {
  return Boolean(projectId && projectId !== "placeholder");
}

/** Public site reads — never include draft or version-only documents. */
const PUBLIC_PERSPECTIVE = "published" as const;

/** Site preview mode (Studio "Preview on site"): drafts overlay published docs. Needs SANITY_API_TOKEN. */
function getSanityPreviewClient(): SanityClient | null {
  if (!isSanityConfigured() || !token || !isPreviewMode()) return null;
  return createClient({
    projectId: projectId!,
    dataset,
    apiVersion,
    token,
    useCdn: false,
    perspective: "previewDrafts",
  });
}

export function getSanityClient(): SanityClient | null {
  if (!isSanityConfigured()) return null;
  const previewClient = getSanityPreviewClient();
  if (previewClient) return previewClient;
  return createClient({
    projectId: projectId!,
    dataset,
    apiVersion,
    token,
    useCdn: !token,
    perspective: PUBLIC_PERSPECTIVE,
  });
}

/** Published content, API not CDN — for singletons that must reflect recent Studio publishes. */
function getSanityLivePublishedClient(): SanityClient | null {
  if (!isSanityConfigured()) return null;
  const previewClient = getSanityPreviewClient();
  if (previewClient) return previewClient;
  return createClient({
    projectId: projectId!,
    dataset,
    apiVersion,
    token,
    useCdn: false,
    perspective: PUBLIC_PERSPECTIVE,
  });
}

/**
 * Token-gated gallery ZIP downloads. Uses draft content when present so the link
 * works before the gallery is published. Requires SANITY_API_TOKEN with read access.
 */
export function getSanityDownloadClient(): SanityClient | null {
  if (!isSanityConfigured()) return null;
  if (!token) return getSanityClient();
  return createClient({
    projectId: projectId!,
    dataset,
    apiVersion,
    token,
    useCdn: false,
    perspective: "previewDrafts",
  });
}

function isPublishedDocumentId(id: string): boolean {
  return !id.startsWith("drafts.") && !id.startsWith("versions.");
}

/** When multiple docs share a slug, keep the published canonical id (not drafts.*). */
function dedupeGalleriesBySlug(galleries: GalleryDocument[]): GalleryDocument[] {
  const bySlug = new Map<string, GalleryDocument>();
  for (const gallery of galleries) {
    if (!gallery.slug || !isPublishedDocumentId(gallery._id)) continue;
    const existing = bySlug.get(gallery.slug);
    if (!existing || !isPublishedDocumentId(existing._id)) {
      bySlug.set(gallery.slug, gallery);
    }
  }
  return [...bySlug.values()];
}

export type LocalizedString = { da?: string; de?: string; en?: string };

export type GalleryCategoryRef = {
  slug: string;
  title: LocalizedString;
  description?: LocalizedString;
};

type SanityImageRef = {
  asset?: { _ref?: string };
  /** From GROQ: asset->metadata.dimensions — kept separate so asset._ref stays intact for image URLs. */
  dimensions?: { width?: number; height?: number };
};

export type GalleryImageDocument = {
  _key: string;
  image: SanityImageRef;
  /** Set when the image is stored on the external PHP image server instead of Sanity assets. */
  externalUrl?: string;
  externalWidth?: number;
  externalHeight?: number;
  alt?: string;
  caption?: string | LocalizedString;
};

function imageDimensionsFromAsset(image: SanityImageRef): { width?: number; height?: number } {
  const dims = image.dimensions;
  if (!dims?.width || !dims?.height) return {};
  return { width: dims.width, height: dims.height };
}

/** Server-only — keep in sync with gallery-performance.ts (not imported to avoid bundle interop). */
const LARGE_GALLERY_IMAGE_THRESHOLD = 32;
const GRID_SRC_WIDTHS = [480, 720, 1080, 1440];
const GRID_SRC_WIDTHS_LARGE = [360, 540, 720, 960, 1200];

function isLargeGalleryImageCount(imageCount: number): boolean {
  return imageCount > LARGE_GALLERY_IMAGE_THRESHOLD;
}

function gridSrcWidthsForCount(imageCount: number): number[] {
  return isLargeGalleryImageCount(imageCount) ? GRID_SRC_WIDTHS_LARGE : GRID_SRC_WIDTHS;
}

export type GalleryDocument = {
  _id: string;
  slug: string;
  title: LocalizedString;
  description?: LocalizedString;
  takenAt?: string;
  location?: string;
  tags?: string[];
  categories?: GalleryCategoryRef[];
  featured?: boolean;
  sortOrder?: number;
  coverImageKey?: string;
  flickrAlbumId?: string;
  shopPublicEnabled?: boolean;
  shopToken?: string;
  images: GalleryImageDocument[];
};

/** @deprecated Use gallery documents instead */
export type PhotoDocument = {
  _id: string;
  slug: string;
  title: LocalizedString;
  caption?: LocalizedString;
  takenAt?: string;
  location?: string;
  tags?: string[];
  featured?: boolean;
  sortOrder?: number;
  image: SanityImageRef;
};

const galleryProjection = `{
  _id,
  "slug": slug.current,
  title,
  description,
  takenAt,
  location,
  "tags": array::unique(array::compact(tags[]->name)),
  "categories": categories[]->{
    "slug": slug.current,
    title
  },
  featured,
  sortOrder,
  coverImageKey,
  flickrAlbumId,
  shopPublicEnabled,
  shopToken,
  images[] {
    _key,
    alt,
    caption,
    externalUrl,
    externalWidth,
    externalHeight,
    image {
      ...,
      "dimensions": asset->metadata.dimensions
    }
  }
}`;

const galleryShopFields = `
  shopPublicEnabled,
  shopToken`;

const galleryDetailProjection = `{
  _id,
  "slug": slug.current,
  title,
  description,
  takenAt,
  location,
  "tags": array::unique(array::compact(tags[]->name)),
  "categories": categories[]->{
    "slug": slug.current,
    title
  },
  featured,
  sortOrder,
  coverImageKey,
  flickrAlbumId,${galleryShopFields},
  images[] {
    _key,
    alt,
    caption,
    externalUrl,
    externalWidth,
    externalHeight,
    image {
      ...,
      "dimensions": asset->metadata.dimensions
    }
  }
}`;

const publishedGalleryFilter = `_type == "gallery" && defined(slug.current) && !(_id in path("drafts.**"))`;

/** Newest galleries first (date, then last edited). Sort order only breaks ties. */
const GALLERY_LIST_ORDER = `order(takenAt desc, _updatedAt desc, coalesce(sortOrder, 999) asc)`;

export const GALLERIES_QUERY = `*[${publishedGalleryFilter}] | ${GALLERY_LIST_ORDER} ${galleryProjection}`;

export const FEATURED_GALLERIES_QUERY = `*[${publishedGalleryFilter} && featured == true] | ${GALLERY_LIST_ORDER}[0...8] ${galleryProjection}`;

export const GALLERY_BY_SLUG_QUERY = `*[${publishedGalleryFilter} && slug.current == $slug][0] ${galleryDetailProjection}`;

/** One resolved cover image per gallery (explicit cover, else first) — not the full images[] array. */
const GALLERY_NAV_QUERY = `*[${publishedGalleryFilter}] | ${GALLERY_LIST_ORDER} {
  _id,
  "slug": slug.current,
  title,
  takenAt,
  flickrAlbumId,
  "coverImage": coalesce(images[_key == ^.coverImageKey][0], images[0]) {
    _key,
    externalUrl,
    externalWidth,
    externalHeight,
    image {
      asset->{ _id },
      "dimensions": asset->metadata.dimensions
    }
  }
}`;

type GalleryNavQueryRow = {
  _id: string;
  slug?: string;
  title: LocalizedString;
  takenAt?: string;
  flickrAlbumId?: string;
  coverImage: GalleryImageDocument | null;
};

const FLICKR_ALBUM_META_QUERY = `*[_type == "flickrAlbumMeta" && defined(flickrAlbumId) && !(_id in path("drafts.**"))] {
  flickrAlbumId,
  description,
  "categories": categories[]->{
    "slug": slug.current,
    title
  },
  "tags": array::unique(array::compact(tags[]->name)),
  featured,
  location
}`;

type FlickrAlbumMetaDoc = {
  flickrAlbumId: string;
  description?: LocalizedString;
  categories?: GalleryCategoryRef[];
  tags?: string[];
  featured?: boolean;
  location?: string;
};

async function fetchFlickrAlbumMeta(): Promise<Map<string, FlickrAlbumMetaDoc>> {
  const client = getSanityClient();
  if (!client) return new Map();
  try {
    const docs: FlickrAlbumMetaDoc[] = await client.fetch(FLICKR_ALBUM_META_QUERY);
    return new Map(docs.map((d) => [d.flickrAlbumId, d]));
  } catch {
    return new Map();
  }
}

const publishedCategoryFilter = `_type == "galleryCategory" && defined(slug.current) && !(_id in path("drafts.**"))`;

export const GALLERY_CATEGORIES_QUERY = `*[${publishedCategoryFilter}] | order(coalesce(title.en, title.da, title.de) asc) {
  "slug": slug.current,
  title,
  description
}`;

async function mapGalleryToListItem(
  gallery: GalleryDocument,
  widths: readonly number[] | number[],
  options?: import("./image.server").PhotoSrcSetOptions & {
    includeHomeHero?: boolean;
  },
): Promise<GalleryListItem | null> {
  const {
    photoSrcSet,
    photoBlurPlaceholder,
    photoOgImage,
    COVER_WIDTHS_HOME_HERO,
    externalPhotoSrcSet,
    externalPhotoBlurPlaceholder,
    externalPhotoOgImage,
    toSanityImageSource,
  } = await import("./image.server");

  const coverItem = resolveGalleryCoverImage(gallery);
  if (!coverItem) return null;

  const { includeHomeHero, ...fitOptions } = options ?? {};

  let src: string;
  let srcSet: string;
  let coverOgUrl: string;
  let coverBlurUrl: string | undefined;

  if (coverItem.externalUrl) {
    ({ src, srcSet } = externalPhotoSrcSet(coverItem.externalUrl, widths, fitOptions));
    coverOgUrl = externalPhotoOgImage(coverItem.externalUrl);
    coverBlurUrl = externalPhotoBlurPlaceholder(coverItem.externalUrl);
  } else {
    const coverSource = toSanityImageSource(coverItem.image);
    ({ src, srcSet } = photoSrcSet(coverSource, widths, fitOptions));
    coverOgUrl = photoOgImage(coverSource);
    coverBlurUrl = photoBlurPlaceholder(coverSource);
  }

  let heroSrc: string | undefined;
  let heroSrcSet: string | undefined;
  if (includeHomeHero) {
    const heroItem = resolveGalleryFirstImage(gallery) ?? coverItem;
    if (heroItem.externalUrl) {
      const hero = externalPhotoSrcSet(heroItem.externalUrl, COVER_WIDTHS_HOME_HERO, {
        fit: "16x9",
        quality: 90,
      });
      heroSrc = hero.src;
      heroSrcSet = hero.srcSet;
    } else {
      const heroSource = toSanityImageSource(heroItem.image);
      const hero = photoSrcSet(heroSource, COVER_WIDTHS_HOME_HERO, { fit: "16x9", quality: 90 });
      heroSrc = hero.src;
      heroSrcSet = hero.srcSet;
    }
  }

  return {
    _id: gallery._id,
    slug: gallery.slug,
    title: gallery.title,
    description: gallery.description,
    takenAt: gallery.takenAt,
    location: gallery.location,
    tags: gallery.tags,
    categories: gallery.categories?.filter((c) => c?.slug) ?? [],
    featured: gallery.featured,
    imageCount: gallery.images?.length ?? 0,
    coverUrl: src,
    coverOgUrl,
    coverSrcSet: srcSet,
    coverBlurUrl,
    coverImageKey: gallery.coverImageKey,
    coverHeroUrl: heroSrc,
    coverHeroSrcSet: heroSrcSet,
    shopUrl: resolvePublicGalleryShopUrl(gallery),
  };
}

async function mapGalleryToDetail(
  gallery: GalleryDocument,
  locale: Locale,
  /** A matching library album — its photos and cover replace the gallery's Flickr/Sanity images. */
  library?: { album: photoLibrary.LibraryAlbum; images: GalleryImageItem[] },
): Promise<GalleryDetail | null> {
  const list = await mapGalleryToListItem(gallery, [1200, 1800, 2400], { fit: "16x9" });
  if (!list) return null;
  if (library?.images.length) {
    const shopUrl = resolvePublicGalleryShopUrl(gallery);
    return {
      ...list,
      ...photoLibrary.libraryCoverFields(library.album),
      imageCount: library.images.length,
      images: library.images,
      ...(shopUrl ? { shopUrl } : {}),
    };
  }
  const {
    photoSrcSet,
    photoBlurPlaceholder,
    toSanityImageSource,
    externalPhotoSrcSet,
    externalPhotoBlurPlaceholder,
  } = await import("./image.server");

  const [flickrImages] = await Promise.all([
    gallery.flickrAlbumId
      ? flickrLib.fetchFlickrAlbumPhotos(gallery.flickrAlbumId!)
      : Promise.resolve([]),
  ]);

  const imageCount = (flickrImages.length) + (gallery.images?.length ?? 0);
  const large = isLargeGalleryImageCount(imageCount);
  const gridWidths = gridSrcWidthsForCount(imageCount);
  const images: GalleryImageItem[] = [...flickrImages];

  for (const item of gallery.images ?? []) {
    const hasExternal = Boolean(item.externalUrl);
    const hasSanity = Boolean(item.image?.asset?._ref);
    if (!hasExternal && !hasSanity) continue;

    try {
      const caption = resolveSanityString(item.caption, locale);

      if (hasExternal && item.externalUrl) {
        const { src, srcSet } = externalPhotoSrcSet(item.externalUrl, gridWidths);
        if (!src) continue;
        images.push({
          _key: item._key,
          imageUrl: src,
          imageSrcSet: srcSet,
          imageFullUrl: large ? undefined : src,
          imageFullSrcSet: large ? undefined : srcSet,
          imageBlurUrl: externalPhotoBlurPlaceholder(item.externalUrl),
          alt: item.alt,
          caption: caption || undefined,
          width: item.externalWidth,
          height: item.externalHeight,
        });
      } else {
        const source = toSanityImageSource(item.image);
        const { src, srcSet } = photoSrcSet(source, gridWidths);
        if (!src) continue;
        const { width, height } = imageDimensionsFromAsset(item.image);
        images.push({
          _key: item._key,
          imageUrl: src,
          imageSrcSet: srcSet,
          imageFullUrl: large ? undefined : src,
          imageFullSrcSet: large ? undefined : srcSet,
          imageBlurUrl: photoBlurPlaceholder(source),
          alt: item.alt,
          caption: caption || undefined,
          width,
          height,
        });
      }
    } catch {
      continue;
    }
  }

  const shopUrl = resolvePublicGalleryShopUrl(gallery);
  const { flickrAlbumUrl } = flickrLib;
  const albumUrl = gallery.flickrAlbumId ? flickrAlbumUrl(gallery.flickrAlbumId) : undefined;

  return { ...list, images, ...(shopUrl ? { shopUrl } : {}), ...(albumUrl ? { flickrAlbumUrl: albumUrl } : {}) };
}

export async function fetchGalleries(): Promise<GalleryDocument[]> {
  const client = getSanityClient();
  if (!client) return [];
  try {
    const galleries: GalleryDocument[] = await client.fetch(GALLERIES_QUERY);
    return dedupeGalleriesBySlug(galleries);
  } catch (err) {
    console.error("[sanity] fetchGalleries failed:", err);
    return [];
  }
}

export async function fetchGalleryBySlug(slug: string): Promise<GalleryDocument | null> {
  const client = getSanityClient();
  if (!client) return null;
  try {
    return await client.fetch(GALLERY_BY_SLUG_QUERY, { slug });
  } catch {
    return null;
  }
}

/** Gallery images with alt text or a caption, for site search. */
export async function fetchTitledSanityPhotos(): Promise<photoLibrary.TitledPhoto[]> {
  const client = getSanityClient();
  if (!client) return [];
  type Row = {
    slug: string;
    title?: LocalizedString;
    takenAt?: string;
    images?: { _key: string; alt?: string; caption?: string | LocalizedString; url?: string }[];
  };
  try {
    const rows = await client.fetch<Row[]>(
      `*[_type == "gallery" && defined(slug.current)]{
        "slug": slug.current, title, takenAt,
        "images": images[(defined(alt) && alt != "") || defined(caption)]{ _key, alt, caption, "url": image.asset->url }
      }[count(images) > 0]`,
    );
    return rows.flatMap((gallery) =>
      (gallery.images ?? []).flatMap((image) => {
        const caption = typeof image.caption === "string" ? image.caption : image.caption?.en;
        if (!image.url || !(image.alt || caption)) return [];
        return [{
          key: image._key,
          albumSlug: gallery.slug,
          albumTitle: gallery.title?.en ?? gallery.slug,
          title: caption || null,
          alt: image.alt || null,
          takenAt: gallery.takenAt ?? null,
          thumb: `${image.url}?w=320&h=320&fit=crop&auto=format`,
        }];
      }),
    );
  } catch (err) {
    console.error("[sanity] fetchTitledSanityPhotos failed:", err);
    return [];
  }
}

export async function fetchPublishedGalleryCategories(): Promise<GalleryCategoryRef[]> {
  const client = getSanityClient();
  if (!client) return [];
  try {
    return await client.fetch(GALLERY_CATEGORIES_QUERY);
  } catch {
    return [];
  }
}

export async function fetchGalleriesForList(): Promise<GalleryListItem[]> {
  const { COVER_WIDTHS_OVERVIEW } = await import("./image.server");
  const { fetchFlickrAlbums, flickrAlbumToListItem } = flickrLib;
  const { fetchLibraryAlbums, libraryAlbumToListItem, createLibraryMatcher } = photoLibrary;

  const [galleries, flickrAlbums, metaMap, libraryAlbums, categoryRefs] = await Promise.all([
    fetchGalleries(),
    fetchFlickrAlbums(),
    fetchFlickrAlbumMeta(),
    fetchLibraryAlbums(),
    fetchPublishedGalleryCategories(),
  ]);

  const matchLibrary = createLibraryMatcher(libraryAlbums);
  const sanityItems = (
    await Promise.all(galleries.map((g) => mapGalleryToListItem(g, COVER_WIDTHS_OVERVIEW, { fit: "16x9" })))
  )
    .filter((g): g is GalleryListItem => g !== null)
    .map((item) => {
      const album = matchLibrary(item.slug);
      return album ? { ...item, ...photoLibrary.libraryCoverFields(album) } : item;
    });

  const claimedAlbumIds = new Set(galleries.map((g) => g.flickrAlbumId).filter(Boolean));
  const flickrItems = flickrAlbums
    // A library album with the same title replaces the Flickr copy.
    .filter((a) => !claimedAlbumIds.has(a.id) && !matchLibrary(a.title))
    .map((a) => {
      const item = flickrAlbumToListItem(a);
      const meta = metaMap.get(a.id);
      if (!meta) return item;
      return {
        ...item,
        description: meta.description ?? item.description,
        categories: meta.categories?.filter((c) => c?.slug) ?? [],
        tags: meta.tags ?? [],
        featured: meta.featured ?? item.featured,
        location: meta.location ?? item.location,
      };
    });

  // Sanity galleries win slug collisions (their detail page is resolved first).
  const takenSlugs = new Set(sanityItems.map((g) => g.slug));
  const libraryItems = libraryAlbums
    .filter((a) => !takenSlugs.has(a.slug))
    .map((a) => libraryAlbumToListItem(a, categoryRefs));

  return [...sanityItems, ...flickrItems, ...libraryItems].sort((a, b) => {
    if (!a.takenAt && !b.takenAt) return 0;
    if (!a.takenAt) return 1;
    if (!b.takenAt) return -1;
    return b.takenAt.localeCompare(a.takenAt);
  });
}

/** Lightweight prev/next nav — one cover URL per gallery, no full image grids. */
export async function fetchGalleryNavList(): Promise<GalleryNavItem[]> {
  const client = getSanityClient();
  if (!client) return [];

  const { fetchFlickrAlbums, flickrAlbumToNavItem, albumSortDate } = flickrLib;
  const { fetchLibraryAlbums, libraryAlbumToNavItem, libraryAlbumDate, createLibraryMatcher } = photoLibrary;

  try {
    const [rawRows, flickrAlbums, libraryAlbums]: [
      GalleryNavQueryRow[],
      Awaited<ReturnType<typeof fetchFlickrAlbums>>,
      Awaited<ReturnType<typeof fetchLibraryAlbums>>,
    ] = await Promise.all([client.fetch(GALLERY_NAV_QUERY), fetchFlickrAlbums(), fetchLibraryAlbums()]);

    const seenSlugs = new Set<string>();
    const rows = rawRows.filter((r) => {
      if (!r.slug || seenSlugs.has(r.slug)) return false;
      seenSlugs.add(r.slug);
      return true;
    });

    const {
      photoSrcSet,
      photoBlurPlaceholder,
      toSanityImageSource,
      COVER_WIDTHS_NAV,
      externalPhotoSrcSet,
      externalPhotoBlurPlaceholder,
    } = await import("./image.server");

    const sanityItems: GalleryNavItem[] = [];
    for (const row of rows) {
      if (!row.slug || !row.coverImage) continue;
      const coverItem = row.coverImage;

      let src: string;
      let srcSet: string;
      let coverBlurUrl: string | undefined;

      if (coverItem.externalUrl) {
        ({ src, srcSet } = externalPhotoSrcSet(coverItem.externalUrl, COVER_WIDTHS_NAV, { fit: "16x9" }));
        coverBlurUrl = externalPhotoBlurPlaceholder(coverItem.externalUrl);
      } else {
        const source = toSanityImageSource(coverItem.image);
        ({ src, srcSet } = photoSrcSet(source, COVER_WIDTHS_NAV, { fit: "16x9" }));
        coverBlurUrl = photoBlurPlaceholder(source);
      }
      if (!src) continue;

      sanityItems.push({ slug: row.slug, title: row.title, coverUrl: src, coverSrcSet: srcSet, coverBlurUrl });
    }

    const claimedAlbumIds = new Set(rows.map((r) => r.flickrAlbumId).filter(Boolean));
    const matchLibrary = createLibraryMatcher(libraryAlbums);
    for (const [index, item] of sanityItems.entries()) {
      const album = matchLibrary(item.slug);
      if (album) sanityItems[index] = { ...libraryAlbumToNavItem(album), slug: item.slug, title: item.title };
    }
    const sanityDateBySlug = new Map(rows.map((r) => [r.slug, r.takenAt ?? ""]));

    type Dated = { item: GalleryNavItem; date: string };
    const dated: Dated[] = [
      ...sanityItems.map((item) => ({ item, date: sanityDateBySlug.get(item.slug) ?? "" })),
      ...flickrAlbums
        .filter((a) => !claimedAlbumIds.has(a.id) && !matchLibrary(a.title))
        .map((a) => ({ item: flickrAlbumToNavItem(a), date: albumSortDate(a) })),
      ...libraryAlbums
        .filter((a) => !seenSlugs.has(a.slug))
        .map((a) => ({ item: libraryAlbumToNavItem(a), date: libraryAlbumDate(a) })),
    ];

    return dated
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((d) => d.item);
  } catch (err) {
    console.error("[sanity] fetchGalleryNavList failed:", err);
    return [];
  }
}

const CLAIMED_FLICKR_ALBUM_IDS_QUERY = `*[${publishedGalleryFilter} && defined(flickrAlbumId)].flickrAlbumId`;

export async function fetchFeaturedGalleriesForList(): Promise<GalleryListItem[]> {
  const { COVER_WIDTHS_HOME_TILE } = await import("./image.server");
  const { fetchFlickrAlbums, flickrAlbumToListItem, flickrAlbumHeroCover, albumSortDate } = flickrLib;
  const client = getSanityClient();
  if (!client) return [];
  try {
    const [galleries, flickrAlbums, metaMap, claimedAlbumIds, libraryAlbums] = await Promise.all([
      client.fetch<GalleryDocument[]>(FEATURED_GALLERIES_QUERY),
      fetchFlickrAlbums(),
      fetchFlickrAlbumMeta(),
      client.fetch<string[]>(CLAIMED_FLICKR_ALBUM_IDS_QUERY),
      photoLibrary.fetchLibraryAlbums(),
    ]);
    const matchLibrary = photoLibrary.createLibraryMatcher(libraryAlbums);

    const published = dedupeGalleriesBySlug(galleries);
    const claimed = new Set(claimedAlbumIds);
    const featuredFlickrAlbums = flickrAlbums.filter(
      (a) => !claimed.has(a.id) && metaMap.get(a.id)?.featured,
    );

    type Entry =
      | { kind: "sanity"; takenAt: string; gallery: GalleryDocument }
      | { kind: "flickr"; takenAt: string; album: (typeof featuredFlickrAlbums)[number] };

    const entries: Entry[] = [
      ...published.map((gallery): Entry => ({ kind: "sanity", takenAt: gallery.takenAt ?? "", gallery })),
      ...featuredFlickrAlbums.map((album): Entry => ({
        kind: "flickr",
        takenAt: albumSortDate(album),
        album,
      })),
    ]
      .sort((a, b) => b.takenAt.localeCompare(a.takenAt))
      .slice(0, 8);

    const items = await Promise.all(
      entries.map((entry, index) => {
        if (entry.kind === "sanity") {
          const album = matchLibrary(entry.gallery.slug);
          return mapGalleryToListItem(entry.gallery, COVER_WIDTHS_HOME_TILE, {
            fit: "square",
            includeHomeHero: index === 0,
          }).then((item) => (item && album ? { ...item, ...photoLibrary.libraryCoverFields(album, index === 0) } : item));
        }
        const item = flickrAlbumToListItem(entry.album);
        const meta = metaMap.get(entry.album.id);
        const hero = index === 0 ? flickrAlbumHeroCover(entry.album) : null;
        return Promise.resolve({
          ...item,
          description: meta?.description ?? item.description,
          location: meta?.location ?? item.location,
          ...(hero ? { coverHeroUrl: hero.src, coverHeroSrcSet: hero.srcSet } : {}),
        });
      }),
    );
    return items.filter((g): g is GalleryListItem => g !== null);
  } catch {
    return [];
  }
}

export async function fetchGalleryDetailBySlug(
  slug: string,
  locale: Locale,
): Promise<GalleryDetail | null> {
  const { albumIdFromSlug, fetchFlickrAlbumDetail, fetchFlickrAlbums } = flickrLib;
  const { fetchLibraryAlbums, fetchLibraryGalleryDetail, fetchLibraryAlbumImages, createLibraryMatcher } = photoLibrary;
  const matchLibrary = createLibraryMatcher(await fetchLibraryAlbums());

  const flickrAlbumId = albumIdFromSlug(slug);
  if (flickrAlbumId) {
    // Migrated to the library? Serve that album (the route redirects to its slug).
    const flickrAlbum = (await fetchFlickrAlbums()).find((a) => a.id === flickrAlbumId);
    const libraryAlbum = flickrAlbum ? matchLibrary(flickrAlbum.title) : undefined;
    if (libraryAlbum) {
      const libraryDetail = await fetchLibraryGalleryDetail(libraryAlbum.slug, await fetchPublishedGalleryCategories());
      if (libraryDetail) return libraryDetail;
    }

    const [detail, metaMap] = await Promise.all([
      fetchFlickrAlbumDetail(flickrAlbumId, locale),
      fetchFlickrAlbumMeta(),
    ]);
    if (!detail) return null;
    const meta = metaMap.get(flickrAlbumId);
    if (!meta) return detail;
    return {
      ...detail,
      description: meta.description ?? detail.description,
      categories: meta.categories?.filter((c) => c?.slug) ?? detail.categories ?? [],
      tags: meta.tags ?? detail.tags ?? [],
      featured: meta.featured ?? detail.featured,
      location: meta.location ?? detail.location,
    };
  }

  const gallery = await fetchGalleryBySlug(slug);
  if (gallery) {
    const libraryAlbum = matchLibrary(gallery.slug);
    const library = libraryAlbum
      ? { album: libraryAlbum, images: await fetchLibraryAlbumImages(libraryAlbum.slug) }
      : undefined;
    return mapGalleryToDetail(gallery, locale, library);
  }

  return fetchLibraryGalleryDetail(slug, await fetchPublishedGalleryCategories());
}

export async function fetchAllPhotosForIndex(locale: Locale): Promise<PortfolioPhotoItem[]> {
  const imageLib = await import("./image.server");
  const { photoSrcSet, photoBlurPlaceholder, toSanityImageSource, externalPhotoSrcSet, externalPhotoBlurPlaceholder } = imageLib;
  const { fetchFlickrAlbumPhotos, fetchFlickrAlbums, flickrAlbumSlug } = flickrLib;
  const { fetchLibraryAlbums, fetchLibraryAlbumImages, createLibraryMatcher } = photoLibrary;

  const [galleries, flickrAlbums, libraryAlbums] = await Promise.all([
    fetchGalleries(),
    fetchFlickrAlbums(),
    fetchLibraryAlbums(),
  ]);
  const photos: PortfolioPhotoItem[] = [];

  // Library albums matching a Sanity gallery are listed under that gallery below.
  const matchLibrary = createLibraryMatcher(libraryAlbums);
  const imagesByLibrarySlug = new Map(
    await Promise.all(
      libraryAlbums.map(async (album) => [album.slug, await fetchLibraryAlbumImages(album.slug)] as const),
    ),
  );
  const libraryForGallery = new Map(
    galleries.flatMap((g) => {
      const album = g.slug ? matchLibrary(g.slug) : undefined;
      return album ? [[g.slug, album] as const] : [];
    }),
  );
  const libraryUsedByGallery = new Set([...libraryForGallery.values()].map((a) => a.slug));

  for (const album of libraryAlbums) {
    if (libraryUsedByGallery.has(album.slug)) continue;
    const galleryTitle = { en: album.title, da: album.title, de: album.title };
    for (const item of imagesByLibrarySlug.get(album.slug) ?? []) {
      photos.push({ ...item, gallerySlug: album.slug, galleryTitle, galleryTags: album.tags });
    }
  }

  const claimedAlbumIds = new Set(galleries.map((g) => g.flickrAlbumId).filter(Boolean));

  for (const album of flickrAlbums) {
    if (claimedAlbumIds.has(album.id) || matchLibrary(album.title)) continue;
    const flickrItems = await fetchFlickrAlbumPhotos(album.id);
    const galleryTitle = { en: album.title, da: album.title, de: album.title };
    for (const item of flickrItems) {
      photos.push({ ...item, gallerySlug: flickrAlbumSlug(album.id), galleryTitle });
    }
  }

  for (const gallery of galleries) {
    if (!gallery.slug) continue;

    const libraryAlbum = libraryForGallery.get(gallery.slug);
    if (libraryAlbum) {
      for (const item of imagesByLibrarySlug.get(libraryAlbum.slug) ?? []) {
        photos.push({ ...item, gallerySlug: gallery.slug, galleryTitle: gallery.title, galleryTags: gallery.tags });
      }
      continue;
    }

    if (gallery.flickrAlbumId) {
      const flickrItems = await fetchFlickrAlbumPhotos(gallery.flickrAlbumId);
      for (const item of flickrItems) {
        photos.push({
          ...item,
          gallerySlug: gallery.slug,
          galleryTitle: gallery.title,
          galleryTags: gallery.tags,
        });
      }
    }

    for (const item of gallery.images ?? []) {
      if (!item._key) continue;

      const caption = resolveSanityString(item.caption, locale);

      if (item.externalUrl) {
        const { src, srcSet } = externalPhotoSrcSet(item.externalUrl, GRID_SRC_WIDTHS_LARGE);
        photos.push({
          _key: item._key,
          imageUrl: src,
          imageSrcSet: srcSet,
          imageBlurUrl: externalPhotoBlurPlaceholder(item.externalUrl),
          alt: item.alt,
          caption: caption || undefined,
          width: item.externalWidth,
          height: item.externalHeight,
          gallerySlug: gallery.slug,
          galleryTitle: gallery.title,
          galleryTags: gallery.tags,
        });
      } else if (item.image?.asset?._ref) {
        const source = toSanityImageSource(item.image);
        const { src, srcSet } = photoSrcSet(source, GRID_SRC_WIDTHS_LARGE);
        const { width, height } = imageDimensionsFromAsset(item.image);
        photos.push({
          _key: item._key,
          imageUrl: src,
          imageSrcSet: srcSet,
          imageBlurUrl: photoBlurPlaceholder(source),
          alt: item.alt,
          caption: caption || undefined,
          width,
          height,
          gallerySlug: gallery.slug,
          galleryTitle: gallery.title,
          galleryTags: gallery.tags,
        });
      }
    }
  }

  return photos;
}

export type SanityProjectDocument = {
  id: string;
  name: string;
  screenshot?: string;
  highlight?: boolean;
  description?: LocalizedString;
  shortDescription?: LocalizedString;
  github?: string | null;
  url?: string | null;
  type?: string;
  technology?: string;
  sortOrder?: number;
  year?: string;
};

const PROJECTS_QUERY = `*[_type == "project"] | order(coalesce(sortOrder, 999) asc, name asc) {
  "id": slug.current,
  name,
  screenshot,
  highlight,
  description,
  shortDescription,
  github,
  url,
  type,
  technology,
  sortOrder,
  year
}`;

function localizedField(field: LocalizedString | undefined): Project["description"] {
  return {
    da: field?.da ?? "",
    de: field?.de ?? "",
    en: field?.en ?? "",
  };
}

function mapSanityProject(doc: SanityProjectDocument): Project {
  return {
    id: doc.id,
    name: doc.name,
    screenshot: doc.screenshot?.trim() ? doc.screenshot : null,
    highlight: Boolean(doc.highlight),
    description: localizedField(doc.description),
    short_description: localizedField(doc.shortDescription),
    github: doc.github || null,
    url: doc.url || null,
    type: doc.type ?? "",
    technology: doc.technology ?? "",
    sortOrder: doc.sortOrder ?? 999,
    year: doc.year || undefined,
  };
}

export async function fetchProjectsFromSanity(): Promise<Project[]> {
  const client = getSanityClient();
  if (!client) return [];
  try {
    const docs: SanityProjectDocument[] = await client.fetch(PROJECTS_QUERY);
    return docs.filter((d) => d?.id).map(mapSanityProject);
  } catch {
    return [];
  }
}

const HOME_PAGE_PHOTO_ROW_PROJECTION = `{
  imageKey,
  framing,
  stackPose,
  flickrAlbumId,
  flickrPhotoId,
  flickrServer,
  flickrSecret,
  flickrPhotoUrl,
  flickrThumbUrl,
  libraryAlbumSlug,
  libraryAlbumTitle,
  libraryPhotoId,
  libraryPhotoUrl,
  librarySrcSet,
  libraryThumbUrl,
  libraryBlurUrl,
  libraryAlt,
  "slug": gallery->slug.current,
  "title": gallery->title,
  "imageRow": gallery->images[_key == ^.imageKey][0] {
    _key,
    alt,
    externalUrl,
    externalWidth,
    externalHeight,
    image {
      ...,
      "dimensions": asset->metadata.dimensions
    }
  }
}`;

const HOME_PAGE_FAVORITES_QUERY = `*[_type == "homePage" && _id == "homePage"][0] {
  favoritePhotos[] ${HOME_PAGE_PHOTO_ROW_PROJECTION}
}`;

const HOME_PAGE_SPOTLIGHT_QUERY = `*[_type == "homePage" && _id == "homePage"][0] {
  spotlightSlides[] ${HOME_PAGE_PHOTO_ROW_PROJECTION}
}`;

const HOME_PAGE_SELECTED_WORK_QUERY = `*[_type == "homePage" && _id == "homePage"][0] {
  selectedWork[] ${HOME_PAGE_PHOTO_ROW_PROJECTION}
}`;

const HOME_PAGE_HERO_QUERY = `*[_type == "homePage" && _id == "homePage"][0] {
  heroImage[] ${HOME_PAGE_PHOTO_ROW_PROJECTION}
}`;

const CONTACT_PAGE_HERO_QUERY = `*[_type == "contactPage" && _id == "contactPage"][0] {
  heroImage[] ${HOME_PAGE_PHOTO_ROW_PROJECTION}
}`;

const GALLERY_CATEGORY_HERO_QUERY = `*[${publishedCategoryFilter} && slug.current == $slug][0] {
  heroImage[] ${HOME_PAGE_PHOTO_ROW_PROJECTION}
}`;

type HomePageImageRow = {
  _key?: string;
  alt?: string;
  externalUrl?: string;
  externalWidth?: number;
  externalHeight?: number;
  image: SanityImageRef;
};

type HomePageFavoriteRow = {
  imageKey?: string;
  framing?: {
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  };
  stackPose?: {
    rotate?: number;
    offsetX?: number;
    offsetY?: number;
    scale?: number;
  };
  slug?: string;
  title?: LocalizedString;
  imageRow?: HomePageImageRow | null;
  flickrAlbumId?: string;
  flickrPhotoId?: string;
  flickrServer?: string;
  flickrSecret?: string;
  flickrPhotoUrl?: string;
  flickrThumbUrl?: string;
  libraryAlbumSlug?: string;
  libraryAlbumTitle?: string;
  libraryPhotoId?: string;
  libraryPhotoUrl?: string;
  librarySrcSet?: string;
  libraryThumbUrl?: string;
  libraryBlurUrl?: string;
  libraryAlt?: string;
};

type LibraryPickImage = {
  _key: string;
  imageUrl: string;
  imageSrcSet: string;
  imageBlurUrl?: string;
  imageObjectPosition: string;
  imageScale?: number;
  alt?: string;
  gallerySlug: string;
  galleryTitle: LocalizedString;
};

/**
 * Albums the current request may show, by slug — library picks from albums that went private
 * (or were deleted) are skipped, since their public image URLs stop working.
 */
const FLICKR_SECRETS_TTL_MS = 10 * 60_000;
const flickrAlbumPhotosCache = new Map<string, { promise: Promise<flickrLib.FlickrPhotoRaw[]>; expiresAt: number }>();

/** Album photo rows, cached briefly; keyed by preview so private albums' rows never reach public pages. */
function cachedFlickrAlbumPhotos(albumId: string): Promise<flickrLib.FlickrPhotoRaw[]> {
  const cacheKey = `${isPreviewMode() ? "preview" : "public"}:${albumId}`;
  const cached = flickrAlbumPhotosCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;
  const promise = flickrLib.fetchFlickrAlbumPhotosRaw(albumId);
  flickrAlbumPhotosCache.set(cacheKey, { promise, expiresAt: Date.now() + FLICKR_SECRETS_TTL_MS });
  return promise;
}

/**
 * Flickr gives a photo a new secret when its privacy changes (e.g. an album made private), which
 * breaks the static URLs saved with Studio picks. Swap in the album's current server/secret/URL.
 */
async function withCurrentFlickrSecrets(rows: HomePageFavoriteRow[]): Promise<HomePageFavoriteRow[]> {
  const albumIds = [...new Set(rows.flatMap((r) => (r.flickrPhotoId && r.flickrAlbumId ? [r.flickrAlbumId] : [])))];
  if (albumIds.length === 0) return rows;
  const photosByAlbum = new Map(
    await Promise.all(albumIds.map(async (id) => [id, await cachedFlickrAlbumPhotos(id)] as const)),
  );
  return rows.map((row) => {
    const photo = row.flickrAlbumId ? photosByAlbum.get(row.flickrAlbumId)?.find((p) => p.id === row.flickrPhotoId) : undefined;
    if (!photo?.server || !photo.secret || photo.secret === row.flickrSecret) return row;
    // Keep the size that was picked (`…_k.jpg`); the large sizes have their own secret, so use Flickr's URL.
    const size = /_([a-z])\.jpg$/.exec(row.flickrPhotoUrl ?? "")?.[1];
    const sizedUrl = size ? (photo as Record<string, unknown>)[`url_${size}`] : undefined;
    return {
      ...row,
      flickrServer: photo.server,
      flickrSecret: photo.secret,
      flickrPhotoUrl: typeof sizedUrl === "string" ? sizedUrl : (photo.url_b ?? photo.url_z ?? undefined),
      flickrThumbUrl: photo.url_s ?? undefined,
    };
  });
}

async function libraryAlbumTitlesFor(rows: HomePageFavoriteRow[]): Promise<Map<string, string>> {
  if (!rows.some((row) => row.libraryPhotoId)) return new Map();
  return new Map((await photoLibrary.fetchLibraryAlbums()).map((a) => [a.slug, a.title]));
}

/** A photo picked from the self-hosted library: fixed-size variants, framed with CSS like Flickr. */
function libraryPickImage(
  row: HomePageFavoriteRow,
  albumTitles: Map<string, string>,
  label: string,
): LibraryPickImage | null {
  const { libraryPhotoId: id, libraryPhotoUrl: url, libraryAlbumSlug: slug } = row;
  if (!id || !url || !slug) return null;
  if (!albumTitles.has(slug)) {
    console.warn(`[sanity] ${label}: skipping library photo ${id} — album ${slug} is no longer public`);
    return null;
  }
  const framing = normalizeHomeFavoriteFraming(row.framing) ?? { x: 0.5, y: 0.5, width: 1, height: 1 };
  const title = albumTitles.get(slug) || row.libraryAlbumTitle || slug;
  return {
    _key: `library-${id}`,
    imageUrl: url,
    imageSrcSet: row.librarySrcSet || `${url} 2048w`,
    imageBlurUrl: row.libraryBlurUrl,
    imageObjectPosition: `${Math.round(framing.x * 100)}% ${Math.round(framing.y * 100)}%`,
    imageScale: flickrZoomScale(framing),
    alt: row.libraryAlt,
    gallerySlug: slug,
    galleryTitle: { en: title, da: title, de: title },
  };
}

export async function fetchHomeFavoritePhotos(): Promise<HomeFavoritePhoto[]> {
  const widths = [480, 720, 1080, 1440, 1920] as const;

  const client = getSanityLivePublishedClient();
  if (!client) {
    console.warn("[sanity] fetchHomeFavoritePhotos: Sanity not configured (check SANITY_PROJECT_ID)");
    return [];
  }

  try {
    const doc = await client.fetch<{ favoritePhotos?: HomePageFavoriteRow[] } | null>(
      HOME_PAGE_FAVORITES_QUERY,
    );
    if (!doc) {
      console.warn(
        "[sanity] fetchHomeFavoritePhotos: no published homePage document — publish Home page in Studio",
      );
      return [];
    }

    const rows = await withCurrentFlickrSecrets(doc.favoritePhotos ?? []);
    const total = Math.min(rows.length, MAX_HOME_FAVORITES);
    const out: HomeFavoritePhoto[] = [];

    const { externalPhotoSrcSet, externalPhotoBlurPlaceholder } = await import("./image.server");
    const { flickrStaticUrl, fetchFlickrAlbums } = flickrLib;
    const needsFlickrTitles = rows.some((row) => row.flickrPhotoId && row.flickrAlbumId);
    const flickrAlbumTitles = needsFlickrTitles
      ? new Map((await fetchFlickrAlbums()).map((a) => [a.id, a.title]))
      : new Map<string, string>();
    const libraryAlbumTitles = await libraryAlbumTitlesFor(rows);

    for (const row of rows) {
      if (out.length >= MAX_HOME_FAVORITES) break;
      const stackIndex = out.length;

      if (row.libraryPhotoId) {
        const photo = libraryPickImage(row, libraryAlbumTitles, "fetchHomeFavoritePhotos");
        if (photo) out.push({ ...photo, stackPose: resolveStackPose(row.stackPose, stackIndex, total) });
        continue;
      }

      if (row.flickrPhotoId && row.flickrServer && row.flickrSecret) {
        if (row.flickrAlbumId && !flickrAlbumTitles.has(row.flickrAlbumId)) {
          console.warn(
            `[sanity] fetchHomeFavoritePhotos: skipping ${row.flickrPhotoId} — album ${row.flickrAlbumId} is no longer public on Flickr`,
          );
          continue;
        }
        const { flickrPhotoId: pid, flickrServer: srv, flickrSecret: sec } = row;
        const imageUrl = row.flickrPhotoUrl || flickrStaticUrl(srv, pid, sec, "b");
        const framing = normalizeHomeFavoriteFraming(row.framing) ?? { x: 0.5, y: 0.5, width: 1, height: 1 };
        const srcSetParts: string[] = [];
        if (row.flickrThumbUrl) srcSetParts.push(`${row.flickrThumbUrl} 150w`);
        srcSetParts.push(`${imageUrl} ${flickrSizeWidth(imageUrl)}w`);
        const albumTitle = row.flickrAlbumId ? flickrAlbumTitles.get(row.flickrAlbumId) : undefined;
        out.push({
          _key: pid,
          imageUrl,
          imageSrcSet: srcSetParts.join(", "),
          imageBlurUrl: flickrStaticUrl(srv, pid, sec, "s"),
          imageObjectPosition: `${Math.round(framing.x * 100)}% ${Math.round(framing.y * 100)}%`,
          imageScale: flickrZoomScale(framing),
          stackPose: resolveStackPose(row.stackPose, stackIndex, total),
          gallerySlug: row.flickrAlbumId ? `flickr-${row.flickrAlbumId}` : `flickr-${pid}`,
          galleryTitle: albumTitle ? { en: albumTitle, da: albumTitle, de: albumTitle } : {},
        });
        continue;
      }

      const imageKey = row.imageKey?.trim();
      const slug = row.slug?.trim();
      const imageRow = row.imageRow;
      if (!slug || !imageKey || !imageRow) {
        console.warn("[sanity] fetchHomeFavoritePhotos: skipping pick (missing gallery, image, or key)");
        continue;
      }

      try {
        if (imageRow.externalUrl) {
          const { src, srcSet } = externalPhotoSrcSet(imageRow.externalUrl, widths, { fit: "4x5" });
          if (!src) {
            console.warn(`[sanity] fetchHomeFavoritePhotos: no URL for ${slug}/${imageKey}`);
            continue;
          }
          const framing = normalizeHomeFavoriteFraming(row.framing) ?? { x: 0.5, y: 0.5 };
          out.push({
            _key: imageKey,
            imageUrl: src,
            imageSrcSet: srcSet,
            imageBlurUrl: externalPhotoBlurPlaceholder(imageRow.externalUrl),
            imageObjectPosition: `${Math.round(framing.x * 100)}% ${Math.round(framing.y * 100)}%`,
            stackPose: resolveStackPose(row.stackPose, stackIndex, total),
            alt: imageRow.alt,
            gallerySlug: slug,
            galleryTitle: row.title ?? {},
          });
        } else if (imageRow.image) {
          const base = toSanityImageSource(imageRow.image);
          const framing =
            normalizeHomeFavoriteFraming(row.framing) ??
            framingFromImageSource(imageRow.image as import("@sanity/image-url").SanityImageSource);
          const source = applyHomeFavoriteFraming(base, framing);
          const { src, srcSet } = photoSrcSet(source, widths, { fit: "4x5" });
          if (!src) {
            console.warn(`[sanity] fetchHomeFavoritePhotos: no URL for ${slug}/${imageKey}`);
            continue;
          }
          out.push({
            _key: imageKey,
            imageUrl: src,
            imageSrcSet: srcSet,
            imageBlurUrl: photoBlurPlaceholder(source),
            imageObjectPosition: `${Math.round(framing.x * 100)}% ${Math.round(framing.y * 100)}%`,
            stackPose: resolveStackPose(row.stackPose, stackIndex, total),
            alt: imageRow.alt,
            gallerySlug: slug,
            galleryTitle: row.title ?? {},
          });
        } else {
          console.warn("[sanity] fetchHomeFavoritePhotos: skipping pick (no image or externalUrl)");
        }
      } catch (err) {
        console.warn(`[sanity] fetchHomeFavoritePhotos: failed ${slug}/${imageKey}`, err);
      }
    }

    return out;
  } catch (err) {
    console.error("[sanity] fetchHomeFavoritePhotos failed:", err);
    return [];
  }
}

const FLICKR_SIZE_WIDTHS: Record<string, number> = {
  s: 75, q: 150, t: 100, m: 240, n: 320, w: 400, z: 640, c: 800, b: 1024, h: 1600, k: 2048, o: 2048,
};

/** Nominal long-edge width for a Flickr static URL, inferred from its size-letter suffix. */
function flickrSizeWidth(url: string): number {
  const letter = /_([a-z])\.jpg(?:[?#].*)?$/i.exec(url)?.[1]?.toLowerCase();
  return (letter && FLICKR_SIZE_WIDTHS[letter]) || 1024;
}

/**
 * CSS zoom approximating a Studio crop's zoom for Flickr images: Flickr serves fixed
 * static derivatives, so (unlike Sanity assets) there's no server-side crop to bake the
 * zoom into — the frontend scales the rendered <img> instead.
 */
function flickrZoomScale(framing: { width: number }): number | undefined {
  if (!(framing.width > 0) || framing.width >= 1) return undefined;
  return 1 / framing.width;
}

export async function fetchHomeSpotlightSlides(): Promise<HomeSpotlightSlide[]> {
  const widths = COVER_WIDTHS_HOME_SPOTLIGHT;

  const client = getSanityLivePublishedClient();
  if (!client) {
    console.warn("[sanity] fetchHomeSpotlightSlides: Sanity not configured");
    return [];
  }

  try {
    const doc = await client.fetch<{ spotlightSlides?: HomePageFavoriteRow[] } | null>(
      HOME_PAGE_SPOTLIGHT_QUERY,
    );
    if (!doc) {
      console.warn(
        "[sanity] fetchHomeSpotlightSlides: no published homePage document — publish Home page in Studio",
      );
      return [];
    }

    const rows = await withCurrentFlickrSecrets(doc.spotlightSlides ?? []);
    const out: HomeSpotlightSlide[] = [];

    const { externalPhotoSrcSet, externalPhotoBlurPlaceholder } = await import("./image.server");
    const { flickrStaticUrl, fetchFlickrAlbums } = flickrLib;
    const needsFlickrTitles = rows.some((row) => row.flickrPhotoId && row.flickrAlbumId);
    const flickrAlbumTitles = needsFlickrTitles
      ? new Map((await fetchFlickrAlbums()).map((a) => [a.id, a.title]))
      : new Map<string, string>();
    const libraryAlbumTitles = await libraryAlbumTitlesFor(rows);

    for (const row of rows) {
      if (out.length >= MAX_HOME_SPOTLIGHT_SLIDES) break;

      if (row.libraryPhotoId) {
        const photo = libraryPickImage(row, libraryAlbumTitles, "fetchHomeSpotlightSlides");
        if (photo) out.push(photo);
        continue;
      }

      if (row.flickrPhotoId && row.flickrServer && row.flickrSecret) {
        if (row.flickrAlbumId && !flickrAlbumTitles.has(row.flickrAlbumId)) {
          console.warn(
            `[sanity] fetchHomeSpotlightSlides: skipping ${row.flickrPhotoId} — album ${row.flickrAlbumId} is no longer public on Flickr`,
          );
          continue;
        }
        const { flickrPhotoId: pid, flickrServer: srv, flickrSecret: sec } = row;
        const imageUrl = row.flickrPhotoUrl || flickrStaticUrl(srv, pid, sec, "b");
        const framing = normalizeHomeFavoriteFraming(row.framing) ?? { x: 0.5, y: 0.5, width: 1, height: 1 };
        const srcSetParts: string[] = [];
        if (row.flickrThumbUrl) srcSetParts.push(`${row.flickrThumbUrl} 150w`);
        srcSetParts.push(`${imageUrl} ${flickrSizeWidth(imageUrl)}w`);
        const albumTitle = row.flickrAlbumId ? flickrAlbumTitles.get(row.flickrAlbumId) : undefined;
        out.push({
          _key: pid,
          imageUrl,
          imageSrcSet: srcSetParts.join(", "),
          imageBlurUrl: flickrStaticUrl(srv, pid, sec, "s"),
          imageObjectPosition: `${Math.round(framing.x * 100)}% ${Math.round(framing.y * 100)}%`,
          imageScale: flickrZoomScale(framing),
          gallerySlug: row.flickrAlbumId ? `flickr-${row.flickrAlbumId}` : `flickr-${pid}`,
          galleryTitle: albumTitle ? { en: albumTitle, da: albumTitle, de: albumTitle } : {},
        });
        continue;
      }

      const imageKey = row.imageKey?.trim();
      const slug = row.slug?.trim();
      const imageRow = row.imageRow;
      if (!slug || !imageKey || !imageRow) {
        console.warn("[sanity] fetchHomeSpotlightSlides: skipping pick (missing gallery, image, or key)");
        continue;
      }

      try {
        if (imageRow.externalUrl) {
          const { src, srcSet } = externalPhotoSrcSet(imageRow.externalUrl, widths, {
            fit: "16x9",
            quality: 90,
          });
          if (!src) {
            console.warn(`[sanity] fetchHomeSpotlightSlides: no URL for ${slug}/${imageKey}`);
            continue;
          }
          const framing = normalizeHomeFavoriteFraming(row.framing) ?? { x: 0.5, y: 0.5 };
          out.push({
            _key: imageKey,
            imageUrl: src,
            imageSrcSet: srcSet,
            imageBlurUrl: externalPhotoBlurPlaceholder(imageRow.externalUrl),
            imageObjectPosition: `${Math.round(framing.x * 100)}% ${Math.round(framing.y * 100)}%`,
            alt: imageRow.alt,
            gallerySlug: slug,
            galleryTitle: row.title ?? {},
          });
        } else if (imageRow.image) {
          const base = toSanityImageSource(imageRow.image);
          const framing =
            normalizeHomeFavoriteFraming(row.framing) ??
            framingFromImageSource(imageRow.image as import("@sanity/image-url").SanityImageSource);
          const source = applyHomeFavoriteFraming(base, framing);
          const { src, srcSet } = photoSrcSet(source, widths, { fit: "16x9", quality: 90 });
          if (!src) {
            console.warn(`[sanity] fetchHomeSpotlightSlides: no URL for ${slug}/${imageKey}`);
            continue;
          }
          out.push({
            _key: imageKey,
            imageUrl: src,
            imageSrcSet: srcSet,
            imageBlurUrl: photoBlurPlaceholder(source),
            imageObjectPosition: `${Math.round(framing.x * 100)}% ${Math.round(framing.y * 100)}%`,
            alt: imageRow.alt,
            gallerySlug: slug,
            galleryTitle: row.title ?? {},
          });
        } else {
          console.warn("[sanity] fetchHomeSpotlightSlides: skipping pick (no image or externalUrl)");
        }
      } catch (err) {
        console.warn(`[sanity] fetchHomeSpotlightSlides: failed ${slug}/${imageKey}`, err);
      }
    }

    return out;
  } catch (err) {
    console.error("[sanity] fetchHomeSpotlightSlides failed:", err);
    return [];
  }
}

/** Larger showcase grid (home page + about page) — individual best shots, hand-picked like favorites/spotlight. */
export async function fetchHomeSelectedWork(): Promise<HomeSelectedWorkPhoto[]> {
  const widths = [480, 720, 1080, 1440, 1920] as const;

  const client = getSanityLivePublishedClient();
  if (!client) {
    console.warn("[sanity] fetchHomeSelectedWork: Sanity not configured");
    return [];
  }

  try {
    const doc = await client.fetch<{ selectedWork?: HomePageFavoriteRow[] } | null>(
      HOME_PAGE_SELECTED_WORK_QUERY,
    );
    if (!doc) {
      console.warn(
        "[sanity] fetchHomeSelectedWork: no published homePage document — publish Home page in Studio",
      );
      return [];
    }

    const rows = await withCurrentFlickrSecrets(doc.selectedWork ?? []);
    const out: HomeSelectedWorkPhoto[] = [];

    const { externalPhotoSrcSet, externalPhotoBlurPlaceholder } = await import("./image.server");
    const { flickrStaticUrl, fetchFlickrAlbums } = flickrLib;
    const needsFlickrTitles = rows.some((row) => row.flickrPhotoId && row.flickrAlbumId);
    const flickrAlbumTitles = needsFlickrTitles
      ? new Map((await fetchFlickrAlbums()).map((a) => [a.id, a.title]))
      : new Map<string, string>();
    const libraryAlbumTitles = await libraryAlbumTitlesFor(rows);

    for (const row of rows) {
      if (out.length >= MAX_HOME_SELECTED_WORK) break;

      if (row.libraryPhotoId) {
        const photo = libraryPickImage(row, libraryAlbumTitles, "fetchHomeSelectedWork");
        if (photo) out.push(photo);
        continue;
      }

      if (row.flickrPhotoId && row.flickrServer && row.flickrSecret) {
        if (row.flickrAlbumId && !flickrAlbumTitles.has(row.flickrAlbumId)) {
          console.warn(
            `[sanity] fetchHomeSelectedWork: skipping ${row.flickrPhotoId} — album ${row.flickrAlbumId} is no longer public on Flickr`,
          );
          continue;
        }
        const { flickrPhotoId: pid, flickrServer: srv, flickrSecret: sec } = row;
        const imageUrl = row.flickrPhotoUrl || flickrStaticUrl(srv, pid, sec, "b");
        const framing = normalizeHomeFavoriteFraming(row.framing) ?? { x: 0.5, y: 0.5, width: 1, height: 1 };
        const srcSetParts: string[] = [];
        if (row.flickrThumbUrl) srcSetParts.push(`${row.flickrThumbUrl} 150w`);
        srcSetParts.push(`${imageUrl} ${flickrSizeWidth(imageUrl)}w`);
        const albumTitle = row.flickrAlbumId ? flickrAlbumTitles.get(row.flickrAlbumId) : undefined;
        out.push({
          _key: pid,
          imageUrl,
          imageSrcSet: srcSetParts.join(", "),
          imageBlurUrl: flickrStaticUrl(srv, pid, sec, "s"),
          imageObjectPosition: `${Math.round(framing.x * 100)}% ${Math.round(framing.y * 100)}%`,
          imageScale: flickrZoomScale(framing),
          gallerySlug: row.flickrAlbumId ? `flickr-${row.flickrAlbumId}` : `flickr-${pid}`,
          galleryTitle: albumTitle ? { en: albumTitle, da: albumTitle, de: albumTitle } : {},
        });
        continue;
      }

      const imageKey = row.imageKey?.trim();
      const slug = row.slug?.trim();
      const imageRow = row.imageRow;
      if (!slug || !imageKey || !imageRow) {
        console.warn("[sanity] fetchHomeSelectedWork: skipping pick (missing gallery, image, or key)");
        continue;
      }

      try {
        if (imageRow.externalUrl) {
          const { src, srcSet } = externalPhotoSrcSet(imageRow.externalUrl, widths, { fit: "4x5" });
          if (!src) {
            console.warn(`[sanity] fetchHomeSelectedWork: no URL for ${slug}/${imageKey}`);
            continue;
          }
          const framing = normalizeHomeFavoriteFraming(row.framing) ?? { x: 0.5, y: 0.5 };
          out.push({
            _key: imageKey,
            imageUrl: src,
            imageSrcSet: srcSet,
            imageBlurUrl: externalPhotoBlurPlaceholder(imageRow.externalUrl),
            imageObjectPosition: `${Math.round(framing.x * 100)}% ${Math.round(framing.y * 100)}%`,
            alt: imageRow.alt,
            gallerySlug: slug,
            galleryTitle: row.title ?? {},
          });
        } else if (imageRow.image) {
          const base = toSanityImageSource(imageRow.image);
          const framing =
            normalizeHomeFavoriteFraming(row.framing) ??
            framingFromImageSource(imageRow.image as import("@sanity/image-url").SanityImageSource);
          const source = applyHomeFavoriteFraming(base, framing);
          const { src, srcSet } = photoSrcSet(source, widths, { fit: "4x5" });
          if (!src) {
            console.warn(`[sanity] fetchHomeSelectedWork: no URL for ${slug}/${imageKey}`);
            continue;
          }
          out.push({
            _key: imageKey,
            imageUrl: src,
            imageSrcSet: srcSet,
            imageBlurUrl: photoBlurPlaceholder(source),
            imageObjectPosition: `${Math.round(framing.x * 100)}% ${Math.round(framing.y * 100)}%`,
            alt: imageRow.alt,
            gallerySlug: slug,
            galleryTitle: row.title ?? {},
          });
        } else {
          console.warn("[sanity] fetchHomeSelectedWork: skipping pick (no image or externalUrl)");
        }
      } catch (err) {
        console.warn(`[sanity] fetchHomeSelectedWork: failed ${slug}/${imageKey}`, err);
      }
    }

    return out;
  } catch (err) {
    console.error("[sanity] fetchHomeSelectedWork failed:", err);
    return [];
  }
}

/** Shared by any single-photo "heroImage" picker field (home page, contact page, category pages, …). */
async function fetchSingleHeroPhoto(
  query: string,
  label: string,
  params?: Record<string, unknown>,
): Promise<ResponsiveCoverImage | null> {
  const client = getSanityLivePublishedClient();
  if (!client) return null;

  try {
    const doc = await client.fetch<{ heroImage?: HomePageFavoriteRow[] } | null>(query, params ?? {});
    const [row] = await withCurrentFlickrSecrets(doc?.heroImage?.slice(0, 1) ?? []);
    if (!row) return null;

    const { externalPhotoSrcSet, externalPhotoBlurPlaceholder, COVER_WIDTHS_HOME_HERO } = await import(
      "./image.server"
    );
    const { flickrStaticUrl, fetchFlickrAlbums } = flickrLib;

    if (row.libraryPhotoId) {
      const photo = libraryPickImage(row, await libraryAlbumTitlesFor([row]), label);
      if (!photo) return null;
      return { src: photo.imageUrl, srcSet: photo.imageSrcSet, blurSrc: photo.imageBlurUrl, sizes: "100vw" };
    }

    if (row.flickrPhotoId && row.flickrServer && row.flickrSecret) {
      if (row.flickrAlbumId) {
        const albums = await fetchFlickrAlbums();
        if (!albums.some((a) => a.id === row.flickrAlbumId)) {
          console.warn(
            `[sanity] ${label}: hiding ${row.flickrPhotoId} — album ${row.flickrAlbumId} is no longer public on Flickr`,
          );
          return null;
        }
      }
      const { flickrPhotoId: pid, flickrServer: srv, flickrSecret: sec } = row;
      const imageUrl = row.flickrPhotoUrl || flickrStaticUrl(srv, pid, sec, "b");
      const srcSetParts: string[] = [];
      if (row.flickrThumbUrl) srcSetParts.push(`${row.flickrThumbUrl} 150w`);
      srcSetParts.push(`${imageUrl} ${flickrSizeWidth(imageUrl)}w`);
      return {
        src: imageUrl,
        srcSet: srcSetParts.join(", "),
        blurSrc: flickrStaticUrl(srv, pid, sec, "s"),
        sizes: "100vw",
      };
    }

    const imageRow = row.imageRow;
    if (!imageRow) return null;

    if (imageRow.externalUrl) {
      const { src, srcSet } = externalPhotoSrcSet(imageRow.externalUrl, COVER_WIDTHS_HOME_HERO, {
        fit: "16x9",
        quality: 90,
      });
      if (!src) return null;
      return { src, srcSet, blurSrc: externalPhotoBlurPlaceholder(imageRow.externalUrl), sizes: "100vw" };
    }

    if (imageRow.image) {
      const base = toSanityImageSource(imageRow.image);
      const framing =
        normalizeHomeFavoriteFraming(row.framing) ??
        framingFromImageSource(imageRow.image as import("@sanity/image-url").SanityImageSource);
      const source = applyHomeFavoriteFraming(base, framing);
      const { src, srcSet } = photoSrcSet(source, COVER_WIDTHS_HOME_HERO, { fit: "16x9", quality: 90 });
      if (!src) return null;
      return { src, srcSet, blurSrc: photoBlurPlaceholder(source), sizes: "100vw" };
    }

    return null;
  } catch (err) {
    console.error(`[sanity] ${label} failed:`, err);
    return null;
  }
}

/** Manually-picked home page hero photo — falls back to `resolveHomePhotoCover` (featured gallery) when unset. */
export async function fetchHomeHeroPhoto(): Promise<ResponsiveCoverImage | null> {
  return fetchSingleHeroPhoto(HOME_PAGE_HERO_QUERY, "fetchHomeHeroPhoto");
}

/** Manually-picked contact page hero photo. */
export async function fetchContactHeroPhoto(): Promise<ResponsiveCoverImage | null> {
  return fetchSingleHeroPhoto(CONTACT_PAGE_HERO_QUERY, "fetchContactHeroPhoto");
}

/** Manually-picked hero photo for a gallery category's listing page. */
export async function fetchCategoryHeroPhoto(slug: string): Promise<ResponsiveCoverImage | null> {
  return fetchSingleHeroPhoto(GALLERY_CATEGORY_HERO_QUERY, "fetchCategoryHeroPhoto", { slug });
}
