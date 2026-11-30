import { redirect } from "react-router";
import type { Route } from "./+types/preview";
import { getAccountUser } from "../lib/account.server";
import { canPreviewAsAccount, createPreviewCookie, safeRedirectPath, verifyStudioSecret } from "../lib/preview.server";

/**
 * Studio "Preview on site" lands here: `/preview?id=…&secret=…&redirect=/en`.
 * Without a Studio secret, a signed-in account listed in PREVIEW_EMAILS is let in instead.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id") ?? "";
  const secret = url.searchParams.get("secret") ?? "";
  const target = safeRedirectPath(url.searchParams.get("redirect"), "/en");

  const allowed = id
    ? await verifyStudioSecret(id, secret)
    : canPreviewAsAccount((await getAccountUser(request))?.email);
  if (!allowed) {
    const message = id
      ? "Preview link is invalid or has expired. Open the preview again from Studio."
      : "Preview is only available to the site owner. Sign in on the account page first.";
    return new Response(message, {
      status: 401,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
    });
  }

  const cookie = await createPreviewCookie();
  if (!cookie) {
    return new Response("Preview is not configured (set PREVIEW_SECRET).", {
      status: 500,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
    });
  }

  return redirect(target, { headers: { "Set-Cookie": cookie, "Cache-Control": "private, no-store" } });
}
