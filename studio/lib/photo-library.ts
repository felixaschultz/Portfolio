import type { SanityClient } from "sanity";
import { fetchSiteStudioApi } from "./site-session";

/**
 * Read-only access to the self-hosted photo library (photo-api.felix-schultz.dk) for pickers.
 * Private albums come through the site (it holds the API key); their image links are stable
 * secret links, and the site only shows photos picked from them in preview.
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

/** Every album incl. private ones via the site, falling back to the public albums directly. */
export async function fetchLibraryAlbums(client: SanityClient): Promise<LibraryAlbum[]> {
  try {
    const { albums } = await fetchSiteStudioApi<{ albums: LibraryAlbum[] }>(client, "/api/studio/library/albums");
    return albums.filter((a) => a.photoCount > 0);
  } catch (err) {
    console.warn("[photo-library] Site API unavailable, loading public albums only:", err);
    const { albums } = await getJson<{ albums: LibraryAlbum[] }>("/api/v1/albums");
    return albums.filter((a) => a.visibility === "public" && a.photoCount > 0);
  }
}

export async function fetchLibraryAlbumPhotos(album: Pick<LibraryAlbum, "slug" | "visibility">, client: SanityClient): Promise<LibraryPhoto[]> {
  const slug = encodeURIComponent(album.slug);
  if (album.visibility === "private") {
    const { photos } = await fetchSiteStudioApi<{ photos: LibraryPhoto[] }>(client, `/api/studio/library/albums/${slug}/photos`);
    return photos;
  }
  const { album: detail } = await getJson<{ album: { photos: LibraryPhoto[] } }>(`/api/v1/albums/${slug}`);
  return detail.photos;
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
