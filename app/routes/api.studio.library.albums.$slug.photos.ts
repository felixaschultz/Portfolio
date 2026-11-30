import type { Route } from "./+types/api.studio.library.albums.$slug.photos";
import { fetchLibraryAlbumPhotosForStudio } from "../lib/photo-library.server";
import { requireStudio, studioJson, studioPreflight } from "../lib/studio-api.server";

export async function loader({ request, params }: Route.LoaderArgs) {
  const denied = await requireStudio(request);
  if (denied) return denied;

  const photos = await fetchLibraryAlbumPhotosForStudio(params.slug.trim());
  if (!photos) return studioJson({ error: "Album not found" }, 404);
  return studioJson({ photos });
}

export function action() {
  return studioPreflight();
}
