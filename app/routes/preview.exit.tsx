import { redirect } from "react-router";
import type { Route } from "./+types/preview.exit";
import { previewClearCookieHeader, safeRedirectPath } from "../lib/preview.server";

export function loader({ request }: Route.LoaderArgs) {
  const target = safeRedirectPath(new URL(request.url).searchParams.get("redirect"), "/");
  return redirect(target, {
    headers: { "Set-Cookie": previewClearCookieHeader(), "Cache-Control": "private, no-store" },
  });
}
