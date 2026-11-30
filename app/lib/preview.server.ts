import { AsyncLocalStorage } from "node:async_hooks";
import { createClient } from "@sanity/client";
import { SignJWT, jwtVerify } from "jose";

/**
 * Site preview mode: when active for a request, Sanity reads include drafts and Flickr
 * requests are OAuth-signed (private albums/photos visible). Entered via `/preview`, either from
 * Studio (a short-lived Studio secret) or by a signed-in site account listed in PREVIEW_EMAILS;
 * both get the same signed cookie.
 */

const PREVIEW_COOKIE = "site_preview";
const PREVIEW_HOURS = 8;

/** Studio writes these to the dataset; ids containing a dot are never publicly readable. */
export const STUDIO_SECRET_TYPE = "portfolioPreviewSecret";
const STUDIO_SECRET_ID_PREFIX = "portfolio-preview-secret.";

const previewStorage = new AsyncLocalStorage<{ preview: boolean }>();

export function isPreviewMode(): boolean {
  return previewStorage.getStore()?.preview ?? false;
}

export function runWithPreview<T>(preview: boolean, fn: () => T): T {
  return previewStorage.run({ preview }, fn);
}

function cookieSecret(): Uint8Array | null {
  const secret =
    process.env.PREVIEW_SECRET?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.PURCHASE_JWT_SECRET?.trim();
  if (!secret || secret.length < 16) return null;
  return new TextEncoder().encode(secret);
}

function cookieAttributes(maxAge: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export async function createPreviewCookie(): Promise<string | null> {
  const secret = cookieSecret();
  if (!secret) return null;
  const token = await new SignJWT({ typ: "preview" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${PREVIEW_HOURS}h`)
    .sign(secret);
  return `${PREVIEW_COOKIE}=${token}; ${cookieAttributes(PREVIEW_HOURS * 3600)}`;
}

export function previewClearCookieHeader(): string {
  return `${PREVIEW_COOKIE}=; ${cookieAttributes(0)}`;
}

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name && rest.length > 0) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export async function isPreviewRequest(request: Request): Promise<boolean> {
  const token = readCookie(request.headers.get("cookie"), PREVIEW_COOKIE);
  const secret = cookieSecret();
  if (!token || !secret) return false;
  try {
    const { payload } = await jwtVerify(token, secret);
    return payload.typ === "preview";
  } catch {
    return false;
  }
}

// ── Site accounts ─────────────────────────────────────────────────────────────

const DEFAULT_PREVIEW_EMAILS = "felix.schultz@intastellar.com";

/** Accounts (Intastellar-verified emails) that may turn on preview from the site itself. */
export function canPreviewAsAccount(email: string | null | undefined): boolean {
  if (!email) return false;
  const allowed = (process.env.PREVIEW_EMAILS ?? DEFAULT_PREVIEW_EMAILS)
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(email.trim().toLowerCase());
}

// ── Studio secrets ────────────────────────────────────────────────────────────

type StudioSecretDoc = { _id: string; secret?: string; expiresAt?: string };

/** Successful checks are remembered briefly so Studio API calls don't each hit Sanity. */
const VERIFIED_TTL_MS = 60_000;
const verified = new Map<string, number>();

/** Checks a Studio-issued `{id, secret}` pair against the (private) document Studio wrote. */
export async function verifyStudioSecret(id: string, secret: string): Promise<boolean> {
  if (!id.startsWith(STUDIO_SECRET_ID_PREFIX) || secret.length < 32) return false;

  const cacheKey = `${id}:${secret}`;
  const cachedUntil = verified.get(cacheKey);
  if (cachedUntil && cachedUntil > Date.now()) return true;

  const projectId = process.env.SANITY_PROJECT_ID;
  const token = process.env.SANITY_API_TOKEN;
  if (!projectId || !token) {
    console.warn("[preview] SANITY_API_TOKEN is required to verify Studio preview secrets");
    return false;
  }
  const client = createClient({
    projectId,
    dataset: process.env.SANITY_DATASET ?? "production",
    apiVersion: process.env.SANITY_API_VERSION ?? "2024-05-16",
    token,
    useCdn: false,
    perspective: "raw",
  });

  try {
    const doc = await client.fetch<StudioSecretDoc | null>(
      `*[_type == $type && _id == $id][0]{ _id, secret, expiresAt }`,
      { type: STUDIO_SECRET_TYPE, id },
    );
    if (!doc?.secret || doc.secret !== secret) return false;
    const expiresAt = doc.expiresAt ? Date.parse(doc.expiresAt) : NaN;
    if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
    verified.set(cacheKey, Math.min(expiresAt, Date.now() + VERIFIED_TTL_MS));
    return true;
  } catch (err) {
    console.error("[preview] verifyStudioSecret failed:", err);
    return false;
  }
}

/** Reads `Authorization: Bearer <id>:<secret>` from Studio API calls. */
export async function verifyStudioRequest(request: Request): Promise<boolean> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+([^:\s]+):(\S+)$/i.exec(header);
  if (!match) return false;
  return verifyStudioSecret(match[1], match[2]);
}

/** Only same-site paths, so `/preview?redirect=` can't be used as an open redirect. */
export function safeRedirectPath(value: string | null, fallback = "/"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  return value;
}
