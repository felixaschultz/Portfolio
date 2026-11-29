/**
 * Read-only access to the self-hosted photo library (photo-api.felix-schultz.dk) for pickers.
 * Only public albums are listed: their image URLs are permanent, while private albums use
 * expiring signed links that would break once saved on a page.
 */

export type LibraryAlbum = {
  slug: string;
  title: string;
  visibility: "public" | "private";
  photoCount: number;
};

export type LibraryPhoto = {
  id: string;
  width: number;
  height: number;
  title: string | null;
  alt: string | null;
  src: string;
  srcSet: string;
  fullSrc: string;
  fullSrcSet: string;
  blurSrc: string;
};

export function photoLibraryUrl(): string {
  const fromEnv = import.meta.env.SANITY_STUDIO_PHOTO_API_URL as string | undefined;
  return (fromEnv?.trim() || "https://photo-api.felix-schultz.dk").replace(/\/$/, "");
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${photoLibraryUrl()}${path}`);
  if (!res.ok) throw new Error(`Photo library: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function fetchLibraryAlbums(): Promise<LibraryAlbum[]> {
  const { albums } = await getJson<{ albums: LibraryAlbum[] }>("/api/v1/albums");
  return albums.filter((a) => a.visibility === "public" && a.photoCount > 0);
}

export async function fetchLibraryAlbumPhotos(slug: string): Promise<LibraryPhoto[]> {
  const { album } = await getJson<{ album: { photos: LibraryPhoto[] } }>(`/api/v1/albums/${encodeURIComponent(slug)}`);
  return album.photos;
}

/** A small srcset entry for grid thumbnails (the 1024px `src` is too heavy for a picker grid). */
export function libraryThumbUrl(photo: Pick<LibraryPhoto, "srcSet" | "src">, maxWidth = 480): string {
  const entries = photo.srcSet
    .split(",")
    .map((entry) => entry.trim().split(/\s+/))
    .map(([url, descriptor]) => ({ url, width: parseInt(descriptor ?? "", 10) }))
    .filter((entry) => entry.url && entry.width > 0 && entry.width <= maxWidth)
    .sort((a, b) => b.width - a.width);
  return entries[0]?.url ?? photo.src;
}
