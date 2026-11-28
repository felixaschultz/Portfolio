import { collectGalleryTags } from "../lib/gallery-tags";
import { localizedField } from "../lib/i18n";
import { fetchGalleriesForList, fetchPublishedGalleryCategories } from "../lib/sanity.server";

/**
 * Categories (from Sanity) and tags in use across all galleries — the photo library dashboard
 * offers these when tagging albums, so its albums land on the existing category/tag pages.
 */
export async function loader() {
  const [categories, galleries] = await Promise.all([fetchPublishedGalleryCategories(), fetchGalleriesForList()]);
  return Response.json(
    {
      categories: categories
        .filter((c) => c.slug)
        .map((c) => ({ slug: c.slug, title: localizedField(c.title, "en") || localizedField(c.title, "da") || c.slug })),
      tags: collectGalleryTags(galleries),
    },
    {
      headers: {
        "Cache-Control": "public, max-age=300, s-maxage=300",
        "Access-Control-Allow-Origin": "*",
      },
    },
  );
}
