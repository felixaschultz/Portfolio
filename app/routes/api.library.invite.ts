import type { Route } from "./+types/api.library.invite";
import { sendAlbumInvites, verifyLibrarySignature } from "../lib/account-invite.server";
import { isValidLocale } from "../lib/i18n";

/** Called by the photo library when an album is shared: POST {album, emails, locale}, HMAC-signed. */
export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });

  const body = await request.text();
  if (!verifyLibrarySignature(body, request.headers.get("x-library-signature"))) {
    return Response.json({ error: "invalid signature — check invite_secret / PHOTO_LIBRARY_INVITE_SECRET" }, { status: 401 });
  }

  let input: { album?: unknown; emails?: unknown; locale?: unknown };
  try {
    input = JSON.parse(body);
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const slug = typeof input.album === "string" && /^[a-z0-9-]+$/.test(input.album) ? input.album : null;
  if (!slug || !Array.isArray(input.emails)) {
    return Response.json({ error: "album and emails are required" }, { status: 400 });
  }
  const locale = typeof input.locale === "string" && isValidLocale(input.locale) ? input.locale : "da";

  const result = await sendAlbumInvites(slug, input.emails, locale);
  if (result.sent === 0 && result.failed > 0) {
    return Response.json({ error: "the site couldn’t send the email (check RESEND_API_KEY)", ...result }, { status: 502 });
  }
  return Response.json(result);
}
