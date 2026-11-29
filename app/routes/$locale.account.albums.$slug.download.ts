import { redirect } from "react-router";
import type { Route } from "./+types/$locale.account.albums.$slug.download";
import { getAccountUser } from "../lib/account.server";
import { isValidLocale } from "../lib/i18n";
import { fetchSharedLibraryAlbum } from "../lib/photo-library.server";
import {
  MAX_SYNC_ZIP_ENTRIES,
  buildZipResponse,
  numberedFilename,
  zipNameFromTitle,
} from "../lib/zip-download.server";

/** Zip of a shared album's originals — only for the emails it's shared with, and only if downloads are on. */
export async function loader({ request, params }: Route.LoaderArgs) {
  const locale = isValidLocale(params.locale) ? params.locale : "en";
  const user = await getAccountUser(request);
  if (!user) throw redirect(`/${locale}/account`);

  const album = await fetchSharedLibraryAlbum(params.slug, user.email);
  if (!album?.downloads) throw new Response("Not found", { status: 404 });
  if (album.photos.length > MAX_SYNC_ZIP_ENTRIES) {
    throw new Response("Too many photos for one download", { status: 413 });
  }

  const entries = album.photos
    .filter((photo) => photo.originalUrl)
    .map((photo, index) => ({
      path: numberedFilename(index, photo.originalName?.trim() || `${photo.id}.jpg`),
      url: photo.originalUrl!,
    }));
  if (!entries.length) throw new Response("Not found", { status: 404 });

  return buildZipResponse(entries, `${zipNameFromTitle(album.title, album.slug)}.zip`);
}
