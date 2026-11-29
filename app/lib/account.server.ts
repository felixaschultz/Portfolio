import { SignJWT, jwtVerify } from "jose";
import { normalizeShopEmail } from "./shop-email";

/**
 * Visitor accounts via Intastellar sign-in. The browser SDK hands us an Intastellar token; we
 * verify it with Intastellar server-side, then keep our own signed session cookie, so pages never
 * trust anything the browser claims about who it is.
 */

const ACCOUNT_COOKIE = "site_account";
const ACCOUNT_DAYS = 30;
const INTASTELLAR_VERIFY_URL = "https://apis.intastellaraccounts.com/verify";

export type AccountUser = {
  email: string;
  /** Full name, or the email when Intastellar has none. */
  name: string;
  /** As entered in Intastellar (may contain a middle initial, e.g. "Felix A."). */
  firstName: string | null;
  image: string | null;
};

export function intastellarClientId(): string | null {
  return process.env.INTASTELLAR_CLIENT_ID?.trim() || null;
}

function cookieSecret(): Uint8Array | null {
  const secret =
    process.env.ACCOUNT_SESSION_SECRET?.trim() ||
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

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name && rest.length > 0) return decodeURIComponent(rest.join("="));
  }
  return null;
}

type IntastellarProfile = Record<string, unknown>;

type IntastellarVerifyResponse = {
  statusCode?: number;
  error?: string;
  /** `account.user` holds the email, `name: { firstName, lastName }` and the picture. */
  account?: { account_url?: string; profile?: IntastellarProfile; user?: IntastellarProfile };
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

type ProfileName = { first: string; last: string };

/** Intastellar sends `name: { firstName, lastName }`; older shapes are accepted too. */
function profileName(profile: IntastellarProfile | undefined): ProfileName | null {
  if (!profile) return null;
  const name = profile.name;
  if (typeof name === "string" && name.trim()) {
    const [first, ...rest] = name.trim().split(/\s+/);
    return { first, last: rest.join(" ") };
  }
  const parts = name && typeof name === "object" ? (name as Record<string, unknown>) : {};
  const first = text(parts.firstName) || text(parts.first) || text(profile.firstName) || text(profile.first_name);
  const last = text(parts.lastName) || text(parts.last) || text(profile.lastName) || text(profile.last_name);
  return first || last ? { first, last } : null;
}

const IMAGE_FIELDS = ["image", "profileImage", "profile_image", "avatar", "picture", "photo", "profilePicture"];

/** The profile picture as an absolute https URL — Intastellar may send a path relative to `account_url`. */
function profileImage(profiles: (IntastellarProfile | undefined)[], accountUrl: string): string | null {
  for (const profile of profiles) {
    for (const field of IMAGE_FIELDS) {
      const value = text(profile?.[field]);
      if (!value) continue;
      try {
        const url = new URL(value, accountUrl || "https://my.intastellaraccounts.com");
        if (url.protocol === "http:") url.protocol = "https:";
        if (url.protocol === "https:") return url.toString();
      } catch {
        // not a URL — try the next field
      }
    }
  }
  return null;
}

/**
 * Asks Intastellar whether the token is genuine and returns the account it belongs to.
 * `displayName` (what the sign-in popup reported) is only used when Intastellar's own response
 * has no name — it's cosmetic, shown back to the same visitor; the email always comes from Intastellar.
 */
export async function verifyIntastellarToken(token: string, displayName = ""): Promise<AccountUser | null> {
  if (!token.trim() || token.length > 4096) return null;
  try {
    const res = await fetch(INTASTELLAR_VERIFY_URL, {
      headers: { Authorization: `Bearer ${token.trim()}` },
      signal: AbortSignal.timeout(8000),
    });
    const data = (await res.json()) as IntastellarVerifyResponse;
    if (data.statusCode !== 200) return null;
    const account = data.account;
    const user = account?.user;
    const extra = (user?.[0] && typeof user[0] === "object" ? user[0] : undefined) as IntastellarProfile | undefined;
    const profiles = [user, account?.profile, extra];
    const email = normalizeShopEmail(profiles.map((p) => text(p?.email)).find(Boolean) ?? "");
    if (!email) return null;

    let name = profiles.map(profileName).find(Boolean) ?? null;
    if (!name && displayName.trim()) {
      const [first, ...rest] = displayName.trim().slice(0, 80).split(/\s+/);
      name = { first, last: rest.join(" ") };
    }
    const fullName = name ? [name.first, name.last].filter(Boolean).join(" ") : "";
    return {
      email,
      name: fullName || email,
      firstName: name?.first || null,
      image: profileImage(profiles, text(account?.account_url)),
    };
  } catch (err) {
    console.error("[account] Intastellar verify failed:", err);
    return null;
  }
}

export async function createAccountCookie(user: AccountUser): Promise<string | null> {
  const secret = cookieSecret();
  if (!secret) return null;
  const token = await new SignJWT({ typ: "account", email: user.email, name: user.name, firstName: user.firstName, image: user.image })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${ACCOUNT_DAYS}d`)
    .sign(secret);
  return `${ACCOUNT_COOKIE}=${token}; ${cookieAttributes(ACCOUNT_DAYS * 86400)}`;
}

export function accountClearCookieHeader(): string {
  return `${ACCOUNT_COOKIE}=; ${cookieAttributes(0)}`;
}

export async function getAccountUser(request: Request): Promise<AccountUser | null> {
  const token = readCookie(request.headers.get("cookie"), ACCOUNT_COOKIE);
  const secret = cookieSecret();
  if (!token || !secret) return null;
  try {
    const { payload } = await jwtVerify(token, secret);
    if (payload.typ !== "account" || typeof payload.email !== "string") return null;
    return {
      email: payload.email,
      name: typeof payload.name === "string" ? payload.name : payload.email,
      firstName: typeof payload.firstName === "string" ? payload.firstName : null,
      image: typeof payload.image === "string" ? payload.image : null,
    };
  } catch {
    return null;
  }
}
