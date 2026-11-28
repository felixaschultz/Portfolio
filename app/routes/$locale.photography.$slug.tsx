import { redirect, useLoaderData } from "react-router";
import type { Route } from "./+types/$locale.photography.$slug";
import { GalleryView } from "../components/GalleryView";
import type { GalleryNavItem } from "../lib/galleries";
import { fetchGalleryDetailBySlug, fetchGalleryNavList } from "../lib/sanity.server";
import { createI18n, defaultLocale, isValidLocale, type Locale } from "../lib/i18n";
import { buildGalleryAlbumMetaLine } from "../lib/gallery-meta";
import { buildGalleryPageMeta } from "../lib/gallery-seo";
import { buildPageMeta } from "../lib/seo";
import { seoCopy } from "../lib/seo-copy";

export async function loader({ params }: Route.LoaderArgs) {
  const locale = isValidLocale(params.locale ?? "") ? (params.locale as Locale) : defaultLocale;
  const [gallery, navGalleries] = await Promise.all([
    fetchGalleryDetailBySlug(params.slug!, locale),
    fetchGalleryNavList(),
  ]);
  if (!gallery) {
    throw new Response("Not Found", { status: 404 });
  }
  // e.g. a flickr-… URL whose album now lives in the photo library under its own slug
  if (gallery.slug !== params.slug) {
    throw redirect(`/${locale}/photography/${gallery.slug}`, 301);
  }
  const index = navGalleries.findIndex((g) => g.slug === gallery.slug);
  const toNav = (item: (typeof navGalleries)[number] | undefined): GalleryNavItem | null =>
    item ?? null;

  const i18n = createI18n(locale);
  const metaLine = buildGalleryAlbumMetaLine(gallery, locale, i18n.t.bind(i18n));

  return {
    gallery,
    metaLine,
    nextGallery: index >= 0 ? toNav(navGalleries[index + 1]) : null,
    prevGallery: index > 0 ? toNav(navGalleries[index - 1]) : null,
    /** @deprecated Stale bundles may still read this */
    photo: gallery,
  };
}

export function meta({ data, params }: Route.MetaArgs) {
  const locale = isValidLocale(params.locale ?? "") ? (params.locale as Locale) : defaultLocale;
  const gallery = data?.gallery ?? data?.photo;
  if (gallery) {
    return buildGalleryPageMeta(gallery, locale);
  }
  return buildPageMeta({
    title: seoCopy(locale, "photographyTitle"),
    description: seoCopy(locale, "photographyDescription"),
    locale,
    path: "/photography",
  });
}

export default function PhotographyGalleryPage() {
  const data = useLoaderData<typeof loader>();
  const gallery = data.gallery ?? data.photo;
  if (!gallery) {
    throw new Error("Gallery not found");
  }
  return (
    <GalleryView
      gallery={gallery}
      metaLine={data.metaLine}
      nextGallery={data.nextGallery ?? null}
      prevGallery={data.prevGallery ?? null}
    />
  );
}
