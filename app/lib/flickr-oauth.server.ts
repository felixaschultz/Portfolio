import { createHmac, randomBytes } from "node:crypto";

/**
 * Minimal OAuth 1.0a (HMAC-SHA1) signing for the Flickr API.
 * Signed requests act as the account owner, so they also return private photos and albums.
 */

export type FlickrOAuthCredentials = {
  consumerKey: string;
  consumerSecret: string;
  token?: string;
  tokenSecret?: string;
};

/** RFC 3986 percent-encoding, as required by the OAuth signature base string. */
function oauthEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Returns `url` with all OAuth params (including `oauth_signature`) added to its query string. GET only. */
export function signFlickrUrl(url: URL, creds: FlickrOAuthCredentials, extraOAuthParams: Record<string, string> = {}): URL {
  const signed = new URL(url.toString());
  const oauthParams: Record<string, string> = {
    oauth_consumer_key: creds.consumerKey,
    oauth_nonce: randomBytes(16).toString("hex"),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_version: "1.0",
    ...(creds.token ? { oauth_token: creds.token } : {}),
    ...extraOAuthParams,
  };
  for (const [key, value] of Object.entries(oauthParams)) signed.searchParams.set(key, value);

  const params = [...signed.searchParams.entries()]
    .map(([k, v]) => [oauthEncode(k), oauthEncode(v)] as const)
    .sort(([ak, av], [bk, bv]) => (ak === bk ? (av < bv ? -1 : 1) : ak < bk ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const baseUrl = `${signed.origin}${signed.pathname}`;
  const baseString = ["GET", oauthEncode(baseUrl), oauthEncode(params)].join("&");
  const signingKey = `${oauthEncode(creds.consumerSecret)}&${oauthEncode(creds.tokenSecret ?? "")}`;

  signed.searchParams.set("oauth_signature", createHmac("sha1", signingKey).update(baseString).digest("base64"));
  return signed;
}

/** Owner credentials from env — null unless the one-time `npm run flickr:oauth` setup has been done. */
export function flickrOwnerCredentials(): FlickrOAuthCredentials | null {
  const consumerKey = process.env.FLICKR_API_KEY?.trim();
  const consumerSecret = process.env.FLICKR_API_SECRET?.trim();
  const token = process.env.FLICKR_OAUTH_TOKEN?.trim();
  const tokenSecret = process.env.FLICKR_OAUTH_TOKEN_SECRET?.trim();
  if (!consumerKey || !consumerSecret || !token || !tokenSecret) return null;
  return { consumerKey, consumerSecret, token, tokenSecret };
}

export function isFlickrOAuthConfigured(): boolean {
  return flickrOwnerCredentials() !== null;
}
