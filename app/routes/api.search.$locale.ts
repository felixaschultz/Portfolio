import type { Route } from "./+types/api.search.$locale";
import { defaultLocale, isValidLocale, type Locale } from "../lib/i18n";
import { isPreviewMode } from "../lib/preview.server";
import { buildSearchIndex } from "../lib/search.server";

export async function loader({ params }: Route.LoaderArgs) {
  const locale = isValidLocale(params.locale ?? "") ? (params.locale as Locale) : defaultLocale;
  const items = await buildSearchIndex(locale);

  return Response.json(items, {
    headers: {
      // Preview indexes include drafts and private albums — never let a shared cache keep them.
      "Cache-Control": isPreviewMode() ? "private, no-store" : "public, max-age=300, stale-while-revalidate=600",
    },
  });
}
