import { Links, Meta, Outlet, Scripts, ScrollRestoration, useMatches, useParams, useRouteLoaderData } from "react-router";
import type { Route } from "./+types/root";
import {
  GoogleTagManagerHead,
  GoogleTagManagerNoScript,
  GoogleTagManagerRouteTracker,
} from "./components/GoogleTagManager";
import { IntaShieldScript } from "@intastellar/shield-react";
import { PreviewBanner } from "./components/PreviewBanner";
import { RouteErrorBoundary } from "./components/RouteErrorBoundary";
import { defaultLocale, isValidLocale } from "./lib/i18n";
import { getGtmId } from "./lib/gtm";
import { getHomeHeroMood, type HeroMood } from "./lib/hero-theme.server";
import { isPreviewMode, isPreviewRequest, runWithPreview } from "./lib/preview.server";
import { SHIELD_SITE_KEY } from "./lib/shield";
import "./app.css";

/** Scopes site preview mode to the request so data helpers can read drafts and private Flickr albums. */
const previewMiddleware: Route.MiddlewareFunction = async ({ request }, next) => {
  const preview = await isPreviewRequest(request);
  if (!preview) return next();

  const response = await runWithPreview(true, () => next());
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};

export const middleware: Route.MiddlewareFunction[] = [previewMiddleware];

export async function loader() {
  return { preview: isPreviewMode(), heroMood: await getHomeHeroMood() };
}

export const links: Route.LinksFunction = () => [
  { rel: "preconnect", href: "https://photo-api.felix-schultz.dk" },
  { rel: "dns-prefetch", href: "https://photo-api.felix-schultz.dk" },
  { rel: "preconnect", href: "https://fonts.googleapis.com" },
  {
    rel: "preconnect",
    href: "https://fonts.gstatic.com",
    crossOrigin: "anonymous",
  },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,400&family=Instrument+Serif:ital@0;1&display=swap",
  },
  { rel: "icon", href: "/assets/logo-mark.svg", type: "image/svg+xml" },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const gtmId = getGtmId();
  const rootData = useRouteLoaderData<typeof loader>("root");
  // The deepest page with a hero of its own sets the mood; others use the home hero's.
  const matches = useMatches();
  const heroMood =
    matches
      .map((match) => (match.data as { heroMood?: HeroMood | null } | undefined)?.heroMood)
      .filter((mood): mood is HeroMood => Boolean(mood?.glow))
      .at(-1) ?? null;
  const { locale } = useParams();
  const lang = isValidLocale(locale ?? "") ? locale : defaultLocale;

  return (
    <html
      lang={lang}
      className={heroMood ? "has-ambient" : undefined}
      style={(heroMood?.theme ?? undefined) as React.CSSProperties | undefined}
      suppressHydrationWarning
    >
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <script
          dangerouslySetInnerHTML={{
            __html: `window.INTA = {
  policy_link: "https://www.felix-schultz.net/en/privacy",
  settings: {
    rootDomain: "felix-schultz.net",
    company: "Intastellar Solutions, International",
    design: "nova",
    color: "var(--color-accent)",
    novaBackgroundColor: "#2f2f2f"
  }
};`,
          }}
        />
        <script src="https://consents.cdn.intastellarsolutions.com/uc.js" />
        {gtmId ? <GoogleTagManagerHead containerId={gtmId} /> : null}
        <script src="https://analytics.consentsmanagement.com/api/a" data-site="isp49uv0Tv1W5mol" async defer />
        <Meta />
        <Links />
      </head>
      <body>
        {gtmId ? <GoogleTagManagerNoScript containerId={gtmId} /> : null}
        {heroMood?.glow ? (
          // The page's hero, blurred, behind the whole page — it takes on the photo's colours.
          <div className="site-ambient" aria-hidden>
            <img src={heroMood.glow} alt="" />
          </div>
        ) : null}
        <div id="root-app">{children}</div>
        {rootData?.preview ? <PreviewBanner /> : null}
        {/* Intastellar Shield on every page: it reveals protected addresses and reports any left in the open. */}
        <IntaShieldScript siteKey={SHIELD_SITE_KEY} />
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return (
    <>
      <GoogleTagManagerRouteTracker />
      <Outlet />
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} showBrand className="error-page--standalone" />;
}
