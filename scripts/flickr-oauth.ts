/**
 * One-time Flickr OAuth setup: authorizes this app to read your private photos/albums.
 * Prints FLICKR_OAUTH_TOKEN / FLICKR_OAUTH_TOKEN_SECRET to add to .env.local and Vercel.
 *
 * Usage:
 *   npm run flickr:oauth
 */
import { config } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { signFlickrUrl, type FlickrOAuthCredentials } from "../app/lib/flickr-oauth.server";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
config({ path: resolve(rootDir, ".env") });
config({ path: resolve(rootDir, ".env.local"), override: true });

const OAUTH_BASE = "https://www.flickr.com/services/oauth";

async function oauthStep(path: string, creds: FlickrOAuthCredentials, extra: Record<string, string>) {
  const url = signFlickrUrl(new URL(`${OAUTH_BASE}/${path}`), creds, extra);
  const res = await fetch(url.toString());
  const body = await res.text();
  if (!res.ok) throw new Error(`${path} failed (HTTP ${res.status}): ${body}`);
  return new URLSearchParams(body);
}

async function main() {
  const consumerKey = process.env.FLICKR_API_KEY?.trim();
  const consumerSecret = process.env.FLICKR_API_SECRET?.trim();
  if (!consumerKey || !consumerSecret) {
    throw new Error("Set FLICKR_API_KEY and FLICKR_API_SECRET in .env.local first.");
  }

  const request = await oauthStep("request_token", { consumerKey, consumerSecret }, { oauth_callback: "oob" });
  const requestToken = request.get("oauth_token");
  const requestTokenSecret = request.get("oauth_token_secret");
  if (!requestToken || !requestTokenSecret) throw new Error(`Unexpected response: ${request}`);

  console.log("\n1. Open this URL while signed in to Flickr and click “OK, I'll authorize it”:\n");
  console.log(`   ${OAUTH_BASE}/authorize?oauth_token=${requestToken}&perms=read\n`);

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const verifier = (await rl.question("2. Paste the 9-digit code Flickr shows you: ")).trim().replace(/\s/g, "");
  rl.close();

  const access = await oauthStep(
    "access_token",
    { consumerKey, consumerSecret, token: requestToken, tokenSecret: requestTokenSecret },
    { oauth_verifier: verifier },
  );
  const token = access.get("oauth_token");
  const tokenSecret = access.get("oauth_token_secret");
  if (!token || !tokenSecret) throw new Error(`Unexpected response: ${access}`);

  console.log(`\nAuthorized as ${access.get("username") ?? "?"} (${access.get("user_nsid") ?? "?"}).`);
  console.log("Add these to .env.local and to the Vercel project env:\n");
  console.log(`FLICKR_OAUTH_TOKEN=${token}`);
  console.log(`FLICKR_OAUTH_TOKEN_SECRET=${tokenSecret}\n`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
