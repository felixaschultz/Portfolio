import type { SanityClient } from "sanity";
import { fetchSiteStudioApi } from "./site-session";

const FLICKR_API_BASE = "https://www.flickr.com/services/rest/";

function getConfig(): { apiKey: string; userId: string } | null {
  const apiKey = (import.meta.env.SANITY_STUDIO_FLICKR_API_KEY as string | undefined)?.trim();
  const userId = (import.meta.env.SANITY_STUDIO_FLICKR_USER_ID as string | undefined)?.trim();
  if (!apiKey || !userId) return null;
  return { apiKey, userId };
}

export type FlickrAlbum = {
  id: string;
  title: string;
  description: string;
  primaryPhotoId: string;
  primaryPhotoServer: string;
  primaryPhotoSecret: string;
  photoCount: number;
  dateCreate: string;
  /** From the site API only — how much of the album the public site can show. */
  visibility?: "public" | "partial" | "private";
};

export type FlickrPhoto = {
  id: string;
  title: string;
  url_s?: string;
  url_n?: string;
  url_z?: string;
  url_b?: string;
  width_b?: number;
  height_b?: number;
  url_h?: string;
  width_h?: number;
  height_h?: number;
  url_k?: string;
  width_k?: number;
  height_k?: number;
};

function coverUrl(server: string, photoId: string, secret: string, size: string): string {
  return `https://live.staticflickr.com/${server}/${photoId}_${secret}_${size}.jpg`;
}

export function albumCoverUrl(album: FlickrAlbum, size = "z"): string {
  return coverUrl(album.primaryPhotoServer, album.primaryPhotoId, album.primaryPhotoSecret, size);
}

export function albumFlickrUrl(albumId: string, userId: string): string {
  return `https://www.flickr.com/photos/${userId}/albums/${albumId}`;
}

export type FlickrAlbumsResult = {
  albums: FlickrAlbum[];
  /** False when only public albums could be loaded (site unreachable or Flickr OAuth not set up). */
  includesPrivate: boolean;
};

/**
 * Albums via the site API (signed — includes private albums), falling back to the public
 * Flickr API directly when the site can't be reached.
 */
export async function fetchAlbums(client: SanityClient): Promise<FlickrAlbumsResult> {
  try {
    const data = await fetchSiteStudioApi<{ authenticated: boolean; albums: FlickrAlbum[] }>(
      client,
      "/api/studio/flickr/albums",
    );
    return { albums: data.albums, includesPrivate: data.authenticated };
  } catch (err) {
    console.warn("[flickr] Site API unavailable, loading public albums only:", err);
    return { albums: await fetchPublicAlbums(), includesPrivate: false };
  }
}

/** Photos via the site API (includes private photos), falling back to the public Flickr API. */
export async function fetchAlbumPhotos(albumId: string, client: SanityClient): Promise<FlickrPhoto[]> {
  try {
    const data = await fetchSiteStudioApi<{ photos: FlickrPhoto[] }>(
      client,
      `/api/studio/flickr/albums/${encodeURIComponent(albumId)}/photos`,
    );
    return data.photos;
  } catch (err) {
    console.warn("[flickr] Site API unavailable, loading public photos only:", err);
    return fetchPublicAlbumPhotos(albumId);
  }
}

async function fetchPublicAlbums(): Promise<FlickrAlbum[]> {
  const config = getConfig();
  if (!config) return [];

  const albums: FlickrAlbum[] = [];
  let page = 1;

  while (true) {
    const url = new URL(FLICKR_API_BASE);
    url.searchParams.set("method", "flickr.photosets.getList");
    url.searchParams.set("api_key", config.apiKey);
    url.searchParams.set("user_id", config.userId);
    url.searchParams.set("format", "json");
    url.searchParams.set("nojsoncallback", "1");
    url.searchParams.set("per_page", "500");
    url.searchParams.set("page", String(page));

    const res = await fetch(url.toString());
    if (!res.ok) throw new Error(`Flickr API HTTP ${res.status}`);

    const data = await res.json();
    if (data.stat !== "ok" || !data.photosets) throw new Error(data.message ?? data.stat);

    for (const ps of data.photosets.photoset) {
      albums.push({
        id: ps.id,
        title: ps.title._content,
        description: ps.description._content,
        primaryPhotoId: ps.primary,
        primaryPhotoServer: ps.server,
        primaryPhotoSecret: ps.secret,
        photoCount: ps.count_photos,
        dateCreate: ps.date_create,
      });
    }

    if (page >= data.photosets.pages) break;
    page++;
  }

  return albums;
}

async function fetchPublicAlbumPhotos(albumId: string): Promise<FlickrPhoto[]> {
  const config = getConfig();
  if (!config) return [];

  const url = new URL(FLICKR_API_BASE);
  url.searchParams.set("method", "flickr.photosets.getPhotos");
  url.searchParams.set("api_key", config.apiKey);
  url.searchParams.set("user_id", config.userId);
  url.searchParams.set("photoset_id", albumId);
  url.searchParams.set("extras", "url_s,url_n,url_z,url_b,url_h,url_k");
  url.searchParams.set("format", "json");
  url.searchParams.set("nojsoncallback", "1");
  url.searchParams.set("per_page", "500");

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`Flickr API HTTP ${res.status}`);

  const data = await res.json();
  if (data.stat !== "ok" || !data.photoset) throw new Error(data.message ?? data.stat);

  return data.photoset.photo as FlickrPhoto[];
}
