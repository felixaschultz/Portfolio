import { redirect, useLoaderData } from "react-router";
import type { Route } from "./+types/$locale.photography.category.$category";
import { PhotographyOverview } from "../components/PhotographyOverview";
import {
  categoryOptionsFromRefs,
  galleryHasCategory,
  resolveActiveCategorySlug,
} from "../lib/gallery-categories";
import { moodForImage } from "../lib/hero-theme.server";
import {
  fetchCategoryHeroPhoto,
  fetchGalleriesForList,
  fetchPublishedGalleryCategories,
} from "../lib/sanity.server";
import { defaultLocale, isValidLocale, type Locale } from "../lib/i18n";
import { buildPageMeta } from "../lib/seo";
import { seoCopy } from "../lib/seo-copy";
export async function loader({ params }: Route.LoaderArgs) {
  const locale = isValidLocale(params.locale ?? "") ? (params.locale as Locale) : defaultLocale;
  const [galleries, publishedCategories] = await Promise.all([
    fetchGalleriesForList(),
    fetchPublishedGalleryCategories(),
  ]);
  const categoryOptions = categoryOptionsFromRefs(publishedCategories, locale);
  const activeCategorySlug = resolveActiveCategorySlug(params.category ?? "", categoryOptions);

  if (!activeCategorySlug) {
    throw redirect(`/${locale}/photography`);
  }

  const activeCategory = categoryOptions.find((c) => c.slug === activeCategorySlug);
  const categoryLabel = activeCategory?.label ?? activeCategorySlug;
  const categoryDescription = activeCategory?.description ?? null;
  const heroPhoto = await fetchCategoryHeroPhoto(activeCategorySlug);

  return {
    galleries,
    publishedCategories,
    activeCategorySlug,
    categoryLabel,
    categoryDescription,
    heroPhoto,
    // Same fallback as PhotographyOverview: the first gallery in this category.
    heroMood: await moodForImage(
      heroPhoto ??
        (() => {
          const lead = galleries.find((g) => galleryHasCategory(g, activeCategorySlug));
          return lead ? { src: lead.coverUrl, blurSrc: lead.coverBlurUrl } : null;
        })(),
    ),
    locale,
    currentYear: new Date().getUTCFullYear(),
  };
}

export function meta({ data, params }: Route.MetaArgs) {
  const locale = isValidLocale(params.locale ?? "") ? (params.locale as Locale) : defaultLocale;
  const label = data?.categoryLabel;
  const title = label
    ? `${label} — ${seoCopy(locale, "photographyTitle")}`
    : seoCopy(locale, "photographyTitle");
  return buildPageMeta({
    title,
    description: seoCopy(locale, "photographyDescription"),
    locale,
    path: label ? `/photography/category/${params.category}` : "/photography",
  });
}

export default function PhotographyCategoryPage() {
  const {
    galleries,
    publishedCategories,
    activeCategorySlug,
    categoryLabel,
    categoryDescription,
    heroPhoto,
    currentYear,
  } = useLoaderData<typeof loader>();
  return (
    <PhotographyOverview
      galleries={galleries}
      publishedCategories={publishedCategories}
      currentYear={currentYear}
      activeCategorySlug={activeCategorySlug}
      categoryLabel={categoryLabel}
      categoryDescription={categoryDescription}
      heroPhoto={heroPhoto}
    />
  );
}
