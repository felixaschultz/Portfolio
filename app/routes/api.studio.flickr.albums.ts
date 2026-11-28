import type { Route } from "./+types/api.studio.flickr.albums";
import { isFlickrOAuthConfigured } from "../lib/flickr-oauth.server";
import { fetchFlickrAlbums } from "../lib/flickr.server";
import { requireStudio, studioJson, studioPreflight } from "../lib/studio-api.server";

export type StudioFlickrAlbumVisibility = "public" | "partial" | "private";

/** All albums incl. private ones (when Flickr OAuth is set up), tagged with how much of each is public. */
export async function loader({ request }: Route.LoaderArgs) {
  const denied = await requireStudio(request);
  if (denied) return denied;

  const authenticated = isFlickrOAuthConfigured();
  const [allAlbums, publicAlbums] = await Promise.all([
    fetchFlickrAlbums({ signed: authenticated }),
    authenticated ? fetchFlickrAlbums({ signed: false }) : Promise.resolve(null),
  ]);
  const publicCounts = new Map((publicAlbums ?? allAlbums).map((a) => [a.id, a.photoCount]));

  const albums = allAlbums.map((album) => {
    const publicCount = publicCounts.get(album.id) ?? 0;
    const visibility: StudioFlickrAlbumVisibility =
      publicCount === 0 ? "private" : publicCount < album.photoCount ? "partial" : "public";
    return {
      id: album.id,
      title: album.title,
      description: album.description,
      primaryPhotoId: album.primaryPhotoId,
      primaryPhotoServer: album.primaryPhotoServer,
      primaryPhotoSecret: album.primaryPhotoSecret,
      photoCount: album.photoCount,
      dateCreate: album.dateCreate,
      visibility,
    };
  });

  return studioJson({ authenticated, albums });
}

export function action() {
  return studioPreflight();
}
