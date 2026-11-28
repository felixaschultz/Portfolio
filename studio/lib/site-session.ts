import type { SanityClient } from "sanity";
import { randomHex } from "./crypto";
import { siteBaseUrl } from "./siteBaseUrl";

/**
 * Short-lived secret that lets the site trust this Studio session (private Flickr data, site preview).
 * Stored in the dataset under a dotted id — never publicly readable; the site checks it with its own token.
 * Keep the type/prefix in sync with `app/lib/preview.server.ts`.
 */
const SECRET_TYPE = "portfolioPreviewSecret";
const SECRET_ID_PREFIX = "portfolio-preview-secret.";
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
/** Mint a new secret when the current one has less than this left. */
const RENEW_MARGIN_MS = 10 * 60 * 1000;

export type SiteSession = { id: string; secret: string; expiresAt: number };

let current: Promise<SiteSession> | null = null;
let currentExpiresAt = 0;

async function mintSession(client: SanityClient): Promise<SiteSession> {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const session: SiteSession = { id: `${SECRET_ID_PREFIX}${randomHex(12)}`, secret: randomHex(24), expiresAt };
  await client.create({
    _id: session.id,
    _type: SECRET_TYPE,
    secret: session.secret,
    expiresAt: new Date(expiresAt).toISOString(),
  });
  // Best-effort cleanup of expired secrets from earlier sessions.
  client
    .delete({ query: `*[_type == "${SECRET_TYPE}" && expiresAt < now()]` })
    .catch((err) => console.warn("[site-session] cleanup failed:", err));
  return session;
}

export function getSiteSession(client: SanityClient): Promise<SiteSession> {
  if (!current || currentExpiresAt - Date.now() < RENEW_MARGIN_MS) {
    currentExpiresAt = Date.now() + SESSION_TTL_MS;
    current = mintSession(client).catch((err) => {
      current = null;
      throw err;
    });
  }
  return current;
}

/** GET a site `/api/studio/*` endpoint as this Studio session. */
export async function fetchSiteStudioApi<T>(client: SanityClient, path: string): Promise<T> {
  const session = await getSiteSession(client);
  const res = await fetch(`${siteBaseUrl()}${path}`, {
    headers: { Authorization: `Bearer ${session.id}:${session.secret}` },
  });
  if (!res.ok) throw new Error(`Site API ${path} → HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** Site URL that switches on preview mode (drafts + private Flickr albums), then lands on `path`. */
export async function sitePreviewUrl(client: SanityClient, path: string): Promise<string> {
  const session = await getSiteSession(client);
  const params = new URLSearchParams({ id: session.id, secret: session.secret, redirect: path });
  return `${siteBaseUrl()}/preview?${params}`;
}

/**
 * Opens the site preview in a new tab. The tab is opened synchronously (before the async
 * secret round-trip) so popup blockers treat it as user-initiated.
 */
export function openSitePreview(client: SanityClient, path: string): void {
  const tab = window.open("about:blank", "_blank");
  sitePreviewUrl(client, path)
    .then((url) => {
      if (tab) tab.location.href = url;
      else window.open(url, "_blank");
    })
    .catch((err) => {
      tab?.close();
      console.error("[site-session] preview failed:", err);
      window.alert("Could not open the preview. Check the console for details.");
    });
}
