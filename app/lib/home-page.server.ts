import type { GalleryListItem, ResponsiveCoverImage } from "./galleries";
import { fetchFeaturedGalleriesForList, fetchHomeHeroPhoto } from "./sanity.server";

/** Lead featured gallery on the home page (first image, 16:9 hero). */
export function resolveHomePhotoCover(
  featuredGalleries: GalleryListItem[],
): ResponsiveCoverImage | null {
  const leadGallery = featuredGalleries[0];
  if (!leadGallery) return null;

  return {
    src: leadGallery.coverHeroUrl ?? leadGallery.coverUrl,
    srcSet: leadGallery.coverHeroSrcSet ?? leadGallery.coverSrcSet,
    blurSrc: leadGallery.coverBlurUrl,
    sizes: "100vw",
  };
}

/**
 * The hero visitors actually see: the photo picked in Studio, or — when that isn't visible to
 * them (e.g. from a private album outside preview) — the lead featured gallery's cover.
 */
export async function fetchHomeHeroCover(): Promise<ResponsiveCoverImage | null> {
  return (await fetchHomeHeroPhoto()) ?? resolveHomePhotoCover(await fetchFeaturedGalleriesForList());
}
