import type { Route } from "./+types/api.studio.library.albums";
import { fetchLibraryAlbumsForStudio } from "../lib/photo-library.server";
import { requireStudio, studioJson, studioPreflight } from "../lib/studio-api.server";

/** Every photo-library album incl. private ones, for Studio's photo pickers. */
export async function loader({ request }: Route.LoaderArgs) {
  const denied = await requireStudio(request);
  if (denied) return denied;

  const albums = await fetchLibraryAlbumsForStudio();
  return studioJson({
    albums: albums.map((album) => ({
      slug: album.slug,
      title: album.title,
      visibility: album.visibility,
      photoCount: album.photoCount,
    })),
  });
}

export function action() {
  return studioPreflight();
}
