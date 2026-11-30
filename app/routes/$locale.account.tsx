import { Form, Link, redirect, useLoaderData, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { Route } from "./+types/$locale.account";
import { AccountSignIn } from "../components/AccountSignIn";
import { GalleryImage } from "../components/GalleryImage";
import {
  accountClearCookieHeader,
  createAccountCookie,
  getAccountUser,
  intastellarClientId,
  verifyIntastellarToken,
} from "../lib/account.server";
import type { ResponsiveCoverImage } from "../lib/galleries";
import { normalizeShopEmail } from "../lib/shop-email";
import {
  createI18n,
  defaultLocale,
  isValidLocale,
  localizedField,
  type Locale,
} from "../lib/i18n";
import { fetchSharedLibraryAlbums } from "../lib/photo-library.server";
import { canPreviewAsAccount, previewClearCookieHeader } from "../lib/preview.server";
import { moodForImage, type HeroMood } from "../lib/hero-theme.server";
import {
  fetchContactHeroPhoto,
  fetchGalleryNavList,
  fetchHomeHeroPhoto,
} from "../lib/sanity.server";
import { buildPageMeta } from "../lib/seo";
import {
  accountPurchaseDownloadPath,
  fetchAccountPurchases,
} from "../lib/shop.server";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

function routeLocale(value: string | undefined): Locale {
  return isValidLocale(value ?? "") ? (value as Locale) : defaultLocale;
}

/** Formatted on the server so SSR and hydration render the same text. */
function formatDate(iso: string | null, locale: Locale): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleDateString(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
}

type Cover = { src: string; srcSet?: string; blurSrc?: string };

/** From an album-invite email: `/account?invite={album-slug}&email={address}`. */
type Invite = { album: string; email: string | null };

type SignedOutData = {
  user: null;
  clientId: string | null;
  heroPhoto: ResponsiveCoverImage | null;
  heroMood: HeroMood | null;
  invite: Invite | null;
};

type SignedInData = {
  user: { email: string; name: string; firstName: string | null; image: string | null };
  /** Set when an invite link was meant for a different address than the signed-in one. */
  invitedEmail: string | null;
  /** The site owner may turn on preview (drafts and private albums) from here. */
  canPreview: boolean;
  albums: {
    slug: string;
    title: string;
    photoCount: number;
    date: string | null;
    cover: Cover | null;
  }[];
  purchases: {
    paymentIntentId: string;
    galleryTitle: string;
    imageCount: number;
    licenseLabel: string;
    amountLabel: string;
    date: string | null;
    cover: Cover | null;
  }[];
};

export async function loader({ request, params }: Route.LoaderArgs) {
  const locale = routeLocale(params.locale);
  const user = await getAccountUser(request);
  const invite = readInvite(new URL(request.url));

  // Already signed in with the invited address: go straight to the album.
  if (user && invite && (!invite.email || invite.email === user.email)) {
    throw redirect(`/${locale}/account/albums/${invite.album}`);
  }

  if (!user) {
    const heroPhoto =
      (await fetchHomeHeroPhoto()) ?? (await fetchContactHeroPhoto());
    const data: SignedOutData = {
      user: null,
      clientId: intastellarClientId(),
      heroPhoto,
      heroMood: await moodForImage(heroPhoto),
      invite,
    };
    return Response.json(data, { headers: PRIVATE_HEADERS });
  }

  const [purchases, albums, galleries] = await Promise.all([
    fetchAccountPurchases(user.email, locale),
    fetchSharedLibraryAlbums(user.email),
    fetchGalleryNavList().catch(() => []),
  ]);
  const galleryCovers = new Map(galleries.map((g) => [g.slug, g]));

  const data: SignedInData = {
    user,
    invitedEmail: invite?.email ?? null,
    canPreview: canPreviewAsAccount(user.email),
    albums: albums.map((album) => ({
      slug: album.slug,
      title: album.title,
      photoCount: album.photoCount,
      date: formatDate(album.takenAt, locale),
      cover: album.cover
        ? {
            src: album.cover.src,
            srcSet: album.cover.srcSet,
            blurSrc: album.cover.blurSrc,
          }
        : null,
    })),
    purchases: purchases.map((purchase) => {
      const gallery = galleryCovers.get(purchase.gallerySlug);
      return {
        paymentIntentId: purchase.paymentIntentId,
        // Older orders only stored the slug; the gallery's own title reads better.
        galleryTitle:
          localizedField(gallery?.title, locale) || purchase.galleryTitle,
        imageCount: purchase.imageCount,
        licenseLabel: purchase.licenseLabel,
        amountLabel: purchase.amountLabel,
        date: formatDate(purchase.paidAt, locale),
        cover: gallery?.coverUrl
          ? {
              src: gallery.coverUrl,
              srcSet: gallery.coverSrcSet,
              blurSrc: gallery.coverBlurUrl,
            }
          : null,
      };
    }),
  };
  return Response.json(data, { headers: PRIVATE_HEADERS });
}

function readInvite(url: URL): Invite | null {
  const album = url.searchParams.get("invite")?.trim() ?? "";
  if (!/^[a-z0-9-]+$/.test(album)) return null;
  return { album, email: normalizeShopEmail(url.searchParams.get("email") ?? "") };
}

export async function action({ request, params }: Route.ActionArgs) {
  const locale = routeLocale(params.locale);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const { t } = createI18n(locale);

  if (intent === "signin") {
    const user = await verifyIntastellarToken(String(form.get("token") ?? ""), String(form.get("name") ?? ""));
    const cookie = user ? await createAccountCookie(user) : null;
    if (!cookie) return { error: t("account.signInFailed") };
    // From an invite: open the album (its page sends them back here if it isn't shared with this account).
    const invite = String(form.get("invite") ?? "");
    const target = /^[a-z0-9-]+$/.test(invite) ? `/${locale}/account/albums/${invite}` : `/${locale}/account`;
    return redirect(target, {
      headers: { "Set-Cookie": cookie, ...PRIVATE_HEADERS },
    });
  }

  if (intent === "signout") {
    // Signing out also ends preview, which may have been entered from this account.
    const headers = new Headers(PRIVATE_HEADERS);
    headers.append("Set-Cookie", accountClearCookieHeader());
    headers.append("Set-Cookie", previewClearCookieHeader());
    return redirect(`/${locale}/account`, { headers });
  }

  if (intent === "download") {
    const user = await getAccountUser(request);
    if (!user) return redirect(`/${locale}/account`);
    const path = await accountPurchaseDownloadPath(
      String(form.get("paymentIntentId") ?? ""),
      user.email,
    );
    if (!path) return { error: t("account.downloadFailed") };
    return redirect(path, { headers: PRIVATE_HEADERS });
  }

  return { error: t("account.signInFailed") };
}

export function headers() {
  return PRIVATE_HEADERS;
}

export function meta({ params }: Route.MetaArgs) {
  const locale = routeLocale(params.locale);
  const { t } = createI18n(locale);
  return buildPageMeta({
    title: t("account.title"),
    description: t("account.lede"),
    locale,
    path: "/account",
    indexable: false,
  });
}

export default function AccountPage({ actionData }: Route.ComponentProps) {
  const data = useLoaderData() as SignedOutData | SignedInData;
  const error = (actionData as { error?: string } | undefined)?.error;
  return data.user ? (
    <SignedIn data={data as SignedInData} error={error} />
  ) : (
    <SignedOut data={data as SignedOutData} error={error} />
  );
}

function SignedOut({ data, error }: { data: SignedOutData; error?: string }) {
  const { t } = useTranslation();
  const { invite } = data;
  const benefits = [
    "benefitDownloads",
    "benefitAlbums",
    "benefitOriginals",
  ] as const;

  return (
    <section className="account-split">
      <div className="account-split__media" aria-hidden>
        {data.heroPhoto ? (
          <GalleryImage
            src={data.heroPhoto.src}
            srcSet={data.heroPhoto.srcSet}
            sizes="(min-width: 1024px) 55vw, 100vw"
            blurSrc={data.heroPhoto.blurSrc}
            alt=""
            loading="eager"
            fetchPriority="high"
          />
        ) : null}
        <div className="account-split__shade" />
      </div>

      <div className="account-split__panel">
        <div className="account-split__inner">
          <p className="account-eyebrow">
            {invite ? t("account.inviteEyebrow") : t("account.eyebrow")}
          </p>
          <h1 className="account-split__title font-display">
            {invite ? t("account.inviteTitle") : t("account.title")}
          </h1>
          <p className="account-split__lede">
            {invite
              ? t(invite.email ? "account.inviteLede" : "account.inviteLedeNoEmail", { email: invite.email })
              : t("account.lede")}
          </p>

          <ul className="account-benefits">
            {benefits.map((key) => (
              <li key={key}>
                <span className="account-benefits__mark" aria-hidden>
                  ✓
                </span>
                {t(`account.${key}`)}
              </li>
            ))}
          </ul>

          <div className="account-split__action">
            {data.clientId ? (
              <div className="account-split__buttons">
                {/* Invitees often don't have an Intastellar account yet, so creating one comes first. */}
                <AccountSignIn
                  clientId={data.clientId}
                  type={invite ? "signup" : "signin"}
                  email={invite?.email ?? undefined}
                  invite={invite?.album}
                  label={invite ? t("account.createAccount") : undefined}
                />
                <AccountSignIn
                  clientId={data.clientId}
                  type={invite ? "signin" : "signup"}
                  email={invite?.email ?? undefined}
                  invite={invite?.album}
                  label={invite ? t("account.haveAccount") : t("account.createAccount")}
                  variant="ghost"
                />
              </div>
            ) : (
              <p className="text-[var(--color-muted)]">
                {t("account.notConfigured")}
              </p>
            )}
            {error ? (
              <p
                role="alert"
                className="mt-3 text-sm text-[var(--color-accent)]"
              >
                {error}
              </p>
            ) : null}
          </div>
          <p className="account-split__note">{t("account.signInNote")}</p>
        </div>
      </div>
    </section>
  );
}

function initials(name: string): string {
  const parts = name.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

function SignedIn({ data, error }: { data: SignedInData; error?: string }) {
  const { t } = useTranslation();
  const { locale } = useParams();
  const { user, albums, purchases } = data;
  // Sessions without a name store the email there — never greet with an email address.
  const hasName = user.name.trim() !== "" && user.name !== user.email;
  const firstName = user.firstName || (hasName ? user.name.trim().split(/\s+/)[0] : "");

  return (
    <div className="account-page">
      <header className="account-profile">
        <div className="account-profile__who">
          {user.image ? (
            <img
              src={user.image}
              alt=""
              className="account-avatar"
              referrerPolicy="no-referrer"
            />
          ) : (
            <span
              className="account-avatar account-avatar--initials"
              aria-hidden
            >
              {initials(hasName ? user.name : user.email)}
            </span>
          )}
          <div>
            <p className="account-eyebrow">{t("account.eyebrow")}</p>
            <h1 className="account-profile__title font-display">
              {firstName ? t("account.greeting", { name: firstName }) : t("account.greetingNoName")}
            </h1>
            <p className="account-profile__meta">
              {user.email} ·{" "}
              {t("account.summary", {
                albums: albums.length,
                purchases: purchases.length,
              })}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.canPreview ? (
            <a href={`/preview?redirect=${encodeURIComponent(`/${locale ?? defaultLocale}`)}`} className="btn-ghost">
              {t("account.previewSite")}
            </a>
          ) : null}
          <Form method="post">
            <input type="hidden" name="intent" value="signout" />
            <button type="submit" className="btn-ghost">
              {t("account.signOut")}
            </button>
          </Form>
        </div>
      </header>

      {error ? (
        <p role="alert" className="account-alert">
          {error}
        </p>
      ) : null}

      {data.invitedEmail && data.invitedEmail !== user.email ? (
        <p role="alert" className="account-alert">
          {t("account.inviteMismatch", { invited: data.invitedEmail, email: user.email })}
        </p>
      ) : null}

      {/* An empty section only shows when there's nothing at all, so a buyer doesn't see "no albums" first. */}
      {albums.length || !purchases.length ? (
        <section className="account-section" aria-labelledby="account-albums">
          <h2
            id="account-albums"
            className="account-section__title font-display"
          >
            {t("account.albumsTitle")}
          </h2>
          {albums.length ? (
            <ul className="account-albums">
              {albums.map((album, index) => (
                <li key={album.slug}>
                  <Link
                    to={`/${locale}/account/albums/${album.slug}`}
                    className="account-album"
                  >
                    {album.cover ? (
                      <GalleryImage
                        src={album.cover.src}
                        srcSet={album.cover.srcSet}
                        blurSrc={album.cover.blurSrc}
                        sizes="(min-width: 1024px) 34rem, (min-width: 640px) 50vw, 100vw"
                        alt=""
                        loading={index < 2 ? "eager" : "lazy"}
                      />
                    ) : null}
                    <span className="account-album__shade" aria-hidden />
                    <span className="account-album__copy">
                      <span className="account-album__title font-display">
                        {album.title}
                      </span>
                      <span className="account-album__meta">
                        {t("account.albumMeta", { count: album.photoCount })}
                        {album.date ? ` · ${album.date}` : ""}
                      </span>
                      <span className="account-album__cta">
                        {t("account.openAlbum")} →
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="account-empty">
              {t("account.albumsEmpty", { email: user.email })}
            </p>
          )}
        </section>
      ) : null}

      {purchases.length || !albums.length ? (
        <section
          className="account-section"
          aria-labelledby="account-purchases"
        >
          <h2
            id="account-purchases"
            className="account-section__title font-display"
          >
            {t("account.purchasesTitle")}
          </h2>
          {purchases.length ? (
            <ul className="account-purchases">
              {purchases.map((purchase) => (
                <li key={purchase.paymentIntentId} className="account-purchase">
                  <span className="account-purchase__thumb">
                    {purchase.cover ? (
                      <GalleryImage
                        src={purchase.cover.src}
                        srcSet={purchase.cover.srcSet}
                        blurSrc={purchase.cover.blurSrc}
                        sizes="6rem"
                        alt=""
                      />
                    ) : null}
                  </span>
                  <div className="account-purchase__body">
                    <p className="account-purchase__title">
                      {purchase.galleryTitle}
                    </p>
                    <p className="account-purchase__meta">
                      {[
                        t("account.albumMeta", { count: purchase.imageCount }),
                        purchase.licenseLabel,
                        purchase.date
                          ? t("account.purchasedOn", { date: purchase.date })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <span className="account-purchase__amount">
                    {purchase.amountLabel}
                  </span>
                  <Form method="post" reloadDocument>
                    <input type="hidden" name="intent" value="download" />
                    <input
                      type="hidden"
                      name="paymentIntentId"
                      value={purchase.paymentIntentId}
                    />
                    <button type="submit" className="btn-ghost">
                      {t("account.download")}
                    </button>
                  </Form>
                </li>
              ))}
            </ul>
          ) : (
            <p className="account-empty">
              {t("account.purchasesEmpty", { email: user.email })}
            </p>
          )}
        </section>
      ) : null}
    </div>
  );
}
