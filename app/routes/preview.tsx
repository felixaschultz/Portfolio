import { redirect } from "react-router";
import type { Route } from "./+types/preview";
import { createPreviewCookie, safeRedirectPath, verifyStudioSecret } from "../lib/preview.server";

/** Studio "Preview on site" lands here: `/preview?id=…&secret=…&redirect=/en`. */
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id") ?? "";
  const secret = url.searchParams.get("secret") ?? "";
  const target = safeRedirectPath(url.searchParams.get("redirect"), "/en");

  if (!(await verifyStudioSecret(id, secret))) {
    return new Response("Preview link is invalid or has expired. Open the preview again from Studio.", {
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
