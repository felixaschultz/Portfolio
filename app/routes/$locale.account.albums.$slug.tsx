import { useMemo } from "react";
import { Link, redirect, useLoaderData, useParams, type ShouldRevalidateFunctionArgs } from "react-router";
import { useTranslation } from "react-i18next";
import type { Route } from "./+types/$locale.account.albums.$slug";
import { GalleryImage } from "../components/GalleryImage";
import { GalleryLightbox, useGalleryLightbox } from "../components/GalleryLightbox";
import { GalleryMasonry } from "../components/GalleryMasonry";
import { AlbumPhoto } from "../components/GalleryView";
import { getAccountUser } from "../lib/account.server";
import type { GalleryImageItem } from "../lib/galleries";
import { createI18n, defaultLocale, isValidLocale, type Locale } from "../lib/i18n";
import { moodForImage, type HeroMood } from "../lib/hero-theme.server";
import { fetchSharedLibraryAlbum } from "../lib/photo-library.server";
import { buildPageMeta } from "../lib/seo";
import { MAX_SYNC_ZIP_ENTRIES } from "../lib/zip-download.server";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

function routeLocale(value: string | undefined): Locale {
  return isValidLocale(value ?? "") ? (value as Locale) : defaultLocale;
}

type SharedPhoto = GalleryImageItem & { originalUrl: string | null };

type LoaderData = {
  heroMood: HeroMood | null;
  slug: string;
  title: string;
  description: string | null;
  date: string | null;
  downloads: boolean;
  canDownloadAll: boolean;
  images: SharedPhoto[];
};

export async function loader({ request, params }: Route.LoaderArgs) {
  const locale = routeLocale(params.locale);
  const user = await getAccountUser(request);
  if (!user) throw redirect(`/${locale}/account`);

  // The library only returns the album when it's shared with this (Intastellar-verified) email.
  const album = await fetchSharedLibraryAlbum(params.slug, user.email);
  if (!album) throw redirect(`/${locale}/account`);

  const date = album.takenAt ? new Date(album.takenAt) : null;
  const data: LoaderData = {
    slug: album.slug,
    title: album.title,
    description: album.description,
    date:
      date && !Number.isNaN(date.getTime())
        ? date.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
        : null,
    downloads: album.downloads,
    heroMood: await moodForImage(album.photos[0] ?? null),
    canDownloadAll: album.downloads && album.photos.length <= MAX_SYNC_ZIP_ENTRIES,
    images: album.photos.map((photo) => ({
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
      originalUrl: album.downloads ? (photo.originalUrl ?? null) : null,
    })),
  };
  return Response.json(data, { headers: PRIVATE_HEADERS });
}

/** Opening or switching photos only changes :photo — the album data stays. */
export function shouldRevalidate({ currentParams, nextParams, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  if (currentParams.slug === nextParams.slug && currentParams.locale === nextParams.locale) return false;
  return defaultShouldRevalidate;
}

export function headers() {
  return PRIVATE_HEADERS;
}

export function meta({ params, data }: Route.MetaArgs) {
  const locale = routeLocale(params.locale);
  const { t } = createI18n(locale);
  const title = (data as LoaderData | undefined)?.title;
  return buildPageMeta({
    title: title ?? t("account.title"),
    description: t("account.lede"),
    locale,
    path: "/account",
    indexable: false,
  });
}

export default function SharedAlbumPage() {
  const { t } = useTranslation();
  const { locale } = useParams();
  const { slug, title, description, date, downloads, canDownloadAll, images } = useLoaderData() as LoaderData;
  const basePath = `/${locale}/account/albums/${slug}`;
  const openPhoto = useGalleryLightbox(basePath);
  const originals = useMemo(() => new Map(images.map((img) => [img._key, img.originalUrl])), [images]);
  const hero = images[0] ?? null;
  const metaLine = [t("account.albumMeta", { count: images.length }), date].filter(Boolean).join(" · ");

  const downloadAll = canDownloadAll ? (
    <a href={`${basePath}/download`} className="btn-primary" download>
      {t("account.downloadAll")}
    </a>
  ) : null;

  return (
    <article className="gallery-album">
      <div className="gallery-album__hero-toolbar">
        <Link to={`/${locale}/account`} className="gallery-album__back gallery-album__back--on-cover">
          ← {t("account.back")}
        </Link>
      </div>

      <section className="home-hero" aria-labelledby="shared-album-heading">
        {hero ? (
          <button type="button" className="gallery-album__hero-media" onClick={() => openPhoto(hero._key)} aria-label={title}>
            <GalleryImage
              src={hero.imageFullUrl || hero.imageUrl}
              srcSet={hero.imageFullSrcSet || hero.imageSrcSet}
              sizes="100vw"
              alt={hero.alt || title}
              blurSrc={hero.imageBlurUrl}
              loading="eager"
              fetchPriority="high"
            />
          </button>
        ) : null}
        <div className="home-hero__shade" aria-hidden />
        <div className="home-hero__content">
          <p className="account-eyebrow account-eyebrow--on-photo">{t("account.albumsTitle")}</p>
          <h1 id="shared-album-heading" className="home-hero__title font-display">
            {title}
          </h1>
          <p className="gallery-album__meta">{metaLine}</p>
          {description ? <p className="gallery-album__description">{description}</p> : null}
          {downloads ? (
            <div className="account-album-actions">
              {downloadAll}
              <span className="account-album-actions__hint">
                {canDownloadAll ? t("account.downloadsHint") : t("account.downloadAllTooMany")}
              </span>
            </div>
          ) : null}
        </div>
      </section>

      <div className="gallery-album__stream-wrap">
        <GalleryMasonry
          images={images}
          seed={slug}
          className="gallery-album__stream"
          renderItem={(image, index) => (
            <AlbumPhoto
              key={image._key}
              image={image}
              index={index}
              title={title}
              caption={image.caption ?? ""}
              onOpen={openPhoto}
              animate={images.length <= 60}
            />
          )}
        />
      </div>

      <GalleryLightbox
        images={images}
        albumTitle={title}
        captionFor={(img) => img.caption ?? ""}
        basePath={basePath}
        actions={(img) => {
          const url = originals.get(img._key);
          return url ? (
            <a href={url} className="gallery-lightbox__btn" download>
              {t("account.downloadOriginal")}
            </a>
          ) : null;
        }}
      />
    </article>
  );
}
