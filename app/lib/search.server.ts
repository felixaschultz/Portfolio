import { categoryLabel, galleryHasCategory } from "./gallery-categories";
import { galleryPhotoPath, type GalleryListItem } from "./galleries";
import type { Locale } from "./i18n";
import { createI18n, localizedField } from "./i18n";
import { fetchTitledLibraryPhotos } from "./photo-library.server";
import { isPreviewMode } from "./preview.server";
import type { SearchIndexItem } from "./search";
import { fetchGalleriesForList, fetchPublishedGalleryCategories, fetchTitledSanityPhotos } from "./sanity.server";
import { seoCopy } from "./seo-copy";

export type { SearchIndexItem, SearchResultType } from "./search";

/** Keyed by preview too: in preview the data includes drafts and private albums. */
const searchIndexCache = new Map<string, { items: SearchIndexItem[]; builtAt: number }>();
const SEARCH_INDEX_TTL_MS = 5 * 60 * 1000;
const SEARCH_LOCALES = ["da", "en", "de"] as const;

export async function buildSearchIndex(locale: Locale): Promise<SearchIndexItem[]> {
  const now = Date.now();
  const cacheKey = `${isPreviewMode() ? "preview" : "public"}:${locale}`;
  const cached = searchIndexCache.get(cacheKey);
  if (cached && now - cached.builtAt < SEARCH_INDEX_TTL_MS) {
    return cached.items;
  }

  const items = await buildSearchIndexUncached(locale);
  searchIndexCache.set(cacheKey, { items, builtAt: now });
  return items;
}

/** Smallest srcset entry at least `minWidth` wide — a cover's 1024px `src` is too heavy for a result row. */
function smallSrc(srcSet: string | undefined, fallback: string | undefined, minWidth = 200): string | undefined {
  const entries = (srcSet ?? "")
    .split(",")
    .map((entry) => entry.trim().split(/\s+/))
    .map(([url, descriptor]) => ({ url, width: parseInt(descriptor ?? "", 10) }))
    .filter((entry) => entry.url && entry.width > 0)
    .sort((a, b) => a.width - b.width);
  return (entries.find((entry) => entry.width >= minWidth) ?? entries.at(-1))?.url ?? fallback;
}

/** Year plus month names in every site language, so "juni 2026" or "december" find an album. */
function dateWords(iso: string | undefined): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const months = SEARCH_LOCALES.map((l) => date.toLocaleDateString(l, { month: "long", timeZone: "UTC" }));
  return [String(date.getUTCFullYear()), ...new Set(months)].join(" ");
}

function albumThumb(gallery: GalleryListItem): string | undefined {
  return smallSrc(gallery.coverSrcSet, gallery.coverUrl);
}

async function buildSearchIndexUncached(locale: Locale): Promise<SearchIndexItem[]> {
  const t = createI18n(locale).t;
  const [galleries, categories, libraryPhotos, sanityPhotos] = await Promise.all([
    fetchGalleriesForList(),
    fetchPublishedGalleryCategories(),
    fetchTitledLibraryPhotos(),
    fetchTitledSanityPhotos(),
  ]);
  const newestFirst = [...galleries].sort((a, b) => (b.takenAt ?? "").localeCompare(a.takenAt ?? ""));
  const items: SearchIndexItem[] = [];

  for (const gallery of newestFirst) {
    const title = localizedField(gallery.title, locale) || gallery.slug;
    const otherTitles = SEARCH_LOCALES.map((l) => localizedField(gallery.title, l)).filter((x) => x && x !== title);
    items.push({
      id: `album-${gallery.slug}`,
      type: "album",
      title,
      excerpt: gallery.location || localizedField(gallery.description, locale) || undefined,
      href: `/${locale}/photography/${gallery.slug}`,
      thumb: albumThumb(gallery),
      date: gallery.takenAt,
      count: gallery.imageCount,
      keywords: [
        ...otherTitles,
        localizedField(gallery.description, locale),
        gallery.location,
        ...(gallery.tags ?? []),
        ...(gallery.categories ?? []).map((c) => categoryLabel(c, locale)),
        dateWords(gallery.takenAt),
      ]
        .filter(Boolean)
        .join(" "),
    });
  }

  for (const category of categories) {
    const inCategory = newestFirst.filter((g) => galleryHasCategory(g, category.slug));
    if (inCategory.length === 0) continue;
    items.push({
      id: `category-${category.slug}`,
      type: "category",
      title: categoryLabel(category, locale),
      excerpt: localizedField(category.description, locale) || undefined,
      href: `/${locale}/photography/category/${category.slug}`,
      thumb: albumThumb(inCategory[0]),
      count: inCategory.length,
      keywords: SEARCH_LOCALES.map((l) => localizedField(category.title, l)).join(" "),
    });
  }

  const tagAlbums = new Map<string, GalleryListItem[]>();
  for (const gallery of newestFirst) {
    for (const tag of gallery.tags ?? []) {
      const key = tag.trim().toLowerCase();
      if (key) tagAlbums.set(key, [...(tagAlbums.get(key) ?? []), gallery]);
    }
  }
  for (const [tag, albums] of tagAlbums) {
    items.push({
      id: `tag-${tag}`,
      type: "tag",
      title: `#${tag}`,
      href: `/${locale}/photography/tag/${encodeURIComponent(tag.replace(/\s+/g, "-"))}`,
      thumb: albumThumb(albums[0]),
      count: albums.length,
      keywords: tag,
    });
  }

  for (const photo of [...libraryPhotos, ...sanityPhotos]) {
    const title = photo.title || photo.alt;
    if (!title) continue;
    items.push({
      id: `photo-${photo.key}`,
      type: "photo",
      title,
      excerpt: photo.albumTitle,
      href: galleryPhotoPath(`/${locale}`, photo.albumSlug, photo.key),
      thumb: photo.thumb,
      date: photo.takenAt ?? undefined,
      keywords: [photo.alt, photo.albumTitle, dateWords(photo.takenAt ?? undefined)].filter(Boolean).join(" "),
    });
  }

  const page = (id: string, title: string, excerpt: string, path: string, keywords: string): SearchIndexItem => ({
    id: `page-${id}`,
    type: "page",
    title,
    excerpt,
    href: `/${locale}${path}`,
    keywords,
  });
  items.push(
    page("photography", t("nav.photography"), t("photography.description"), "/photography", "photography galleries albums fotografi galerie"),
    page("photos", seoCopy(locale, "allPhotosTitle"), seoCopy(locale, "allPhotosDescription"), "/photography/photos", "all photos pictures images billeder fotos"),
    page("about", t("nav.about"), "Felix A. Schultz", "/about", "about om ueber photographer fotograf"),
    page("contact", t("nav.contact"), t("contact.description"), "/contact", "contact kontakt booking email"),
    page("home", "Home", "felix-schultz.net", "", "home forside startseite"),
  );

  return items;
}
