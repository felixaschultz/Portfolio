import type { Route } from "./+types/api.studio.flickr.albums.$albumId.photos";
import { isFlickrOAuthConfigured } from "../lib/flickr-oauth.server";
import { fetchFlickrAlbumPhotosRaw } from "../lib/flickr.server";
import { requireStudio, studioJson, studioPreflight } from "../lib/studio-api.server";

export async function loader({ request, params }: Route.LoaderArgs) {
  const denied = await requireStudio(request);
  if (denied) return denied;

  const albumId = params.albumId.trim();
  if (!/^\d+$/.test(albumId)) return studioJson({ error: "Invalid albumId" }, 400);

  const photos = await fetchFlickrAlbumPhotosRaw(albumId, { signed: isFlickrOAuthConfigured() });
  return studioJson({ photos });
}

export function action() {
  return studioPreflight();
}
