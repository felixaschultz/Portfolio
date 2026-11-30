import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  ImagesIcon,
  ResetIcon,
  SearchIcon,
  TrashIcon,
} from "@sanity/icons";
import { Box, Button, Card, Flex, Grid, Spinner, Stack, Text, TextInput } from "@sanity/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  PatchEvent,
  type ArrayInputProps,
  set,
  useClient,
  useCurrentUser,
} from "sanity";
import { createImageUrlBuilder, type SanityImageSource } from "@sanity/image-url";
import {
  type HomeFavoriteFraming,
  applyHomeFavoriteFraming,
  framingFromImageSource,
} from "../lib/home-favorite-framing";
import { fetchAlbumPhotos, type FlickrPhoto } from "../lib/flickr";
import {
  fetchLibraryAlbumPhotos,
  fetchLibraryAlbums,
  libraryThumbUrl,
  type LibraryAlbum,
  type LibraryPhoto,
} from "../lib/photo-library";
import { HomeFavoriteFramingEditor } from "./HomeFavoriteFramingEditor";
import { HomeFavoriteStackPoseEditor } from "./HomeFavoriteStackPoseEditor";
import {
  HomeFavoriteStackPreview,
  type HomeFavoriteStackPreviewCard,
} from "./HomeFavoriteStackPreview";
import {
  type HomeFavoriteStackPose,
  defaultStackPose,
  resolveStackPose,
} from "../lib/home-favorite-stack";

/** Flickr and the photo library have no server-side crop, so default to no zoom (unlike the Sanity default's slight zoom). */
const FLICKR_DEFAULT_FRAMING: HomeFavoriteFraming = { x: 0.5, y: 0.5, width: 1, height: 1 };

const MAX_FAVORITES = 5;
const MAX_SPOTLIGHT = 8;
const MAX_SELECTED_WORK = 12;
const MAX_HERO = 1;

function fieldMode(props: ArrayInputProps): "favorites" | "spotlight" | "selectedWork" | "hero" {
  const segment = props.path?.[props.path.length - 1];
  if (segment === "spotlightSlides") return "spotlight";
  if (segment === "selectedWork") return "selectedWork";
  if (segment === "heroImage") return "hero";
  return "favorites";
}

const GALLERY_LIST_QUERY = `*[_type == "gallery" && defined(slug.current) && defined(images[0])] | order(title.en asc) {
  _id,
  title,
  "slug": slug.current,
  "imageCount": count(images)
}`;

const FLICKR_ALBUM_LIST_QUERY = `*[_type == "flickrAlbumMeta" && defined(flickrAlbumId)] | order(albumTitle asc) {
  _id,
  flickrAlbumId,
  albumTitle
}`;

const GALLERY_IMAGES_PAGE = 80;

const GALLERY_IMAGES_QUERY = `*[_type == "gallery" && _id == $id][0] {
  _id,
  title,
  "imageCount": count(images),
  "images": images[0...${GALLERY_IMAGES_PAGE}] {
    _key,
    alt,
    image {
      ...,
      asset-> {
        _id,
        url
      }
    }
  }
}`;

const PICK_THUMBS_QUERY = `*[_type == "gallery" && _id in $ids] {
  _id,
  title,
  images[] { _key, alt, image }
}`;

type PickValue = {
  _key: string;
  gallery?: { _ref?: string; _type?: string };
  imageKey?: string;
  framing?: HomeFavoriteFraming;
  stackPose?: HomeFavoriteStackPose;
  flickrAlbumId?: string;
  flickrPhotoId?: string;
  flickrServer?: string;
  flickrSecret?: string;
  flickrPhotoUrl?: string;
  flickrThumbUrl?: string;
  libraryAlbumSlug?: string;
  libraryAlbumTitle?: string;
  libraryPhotoId?: string;
  libraryPhotoUrl?: string;
  librarySrcSet?: string;
  libraryThumbUrl?: string;
  libraryBlurUrl?: string;
  libraryAlt?: string;
};

/** Library and Flickr picks are framed with CSS (no server-side crop), unlike Sanity images. */
function isUrlPick(pick: PickValue): boolean {
  return Boolean(pick.flickrPhotoId || pick.libraryPhotoId);
}

type GalleryListItem = {
  _id: string;
  title?: { en?: string; da?: string; de?: string };
  slug?: string;
  imageCount?: number;
};

type GalleryWithImages = GalleryListItem & {
  imageCount?: number;
  images?: { _key?: string; alt?: string; image?: SanityImageSource }[];
};

type FlickrAlbumItem = {
  _id: string;
  flickrAlbumId: string;
  albumTitle?: string;
};

type FlickrPhotoItem = {
  id: string;
  server: string;
  secret: string;
  title: string;
  thumbUrl: string;
  bestUrl: string; // largest available size (url_b ?? url_z ?? url_n)
};

function buildThumbUrl(
  client: ReturnType<typeof useClient>,
  source: SanityImageSource | undefined,
  framing: HomeFavoriteFraming | null | undefined,
  width: number,
  height: number,
) {
  if (!source) return null;
  try {
    const imageSource = framing ? applyHomeFavoriteFraming(source, framing) : source;
    return createImageUrlBuilder(client)
      .image(imageSource)
      .width(width)
      .height(height)
      .fit("crop")
      .auto("format")
      .quality(width >= 200 ? 82 : 75)
      .url();
  } catch {
    return null;
  }
}

function thumbUrl(
  client: ReturnType<typeof useClient>,
  source: SanityImageSource | undefined,
  framing?: HomeFavoriteFraming | null,
) {
  return buildThumbUrl(client, source, framing, 120, 150);
}

function flickrThumbFromPick(pick: PickValue): string | null {
  if (!pick.flickrServer || !pick.flickrPhotoId || !pick.flickrSecret) return null;
  return `https://live.staticflickr.com/${pick.flickrServer}/${pick.flickrPhotoId}_${pick.flickrSecret}_q.jpg`;
}

// Parse server + secret from a Flickr static URL:
// https://live.staticflickr.com/{server}/{photoId}_{secret}_{size}.jpg
function parseFlickrUrl(url: string): { server: string; secret: string } | null {
  const m = /live\.staticflickr\.com\/(\d+)\/\d+_([a-f0-9]+)_/.exec(url);
  if (!m) return null;
  return { server: m[1]!, secret: m[2]! };
}

function mapFlickrPhoto(photo: FlickrPhoto, preferLarge: boolean): FlickrPhotoItem | null {
  const srcUrl = photo.url_s ?? photo.url_n;
  if (!srcUrl) return null;
  const parsed = parseFlickrUrl(srcUrl);
  if (!parsed) return null;
  return {
    id: photo.id,
    server: parsed.server,
    secret: parsed.secret,
    title: photo.title,
    thumbUrl: photo.url_s ?? photo.url_n ?? srcUrl,
    bestUrl: preferLarge
      ? photo.url_k ?? photo.url_h ?? photo.url_b ?? photo.url_z ?? photo.url_n ?? srcUrl
      : photo.url_b ?? photo.url_z ?? photo.url_n ?? srcUrl,
  };
}

function galleryLabel(g: { title?: GalleryListItem["title"]; slug?: string }): string {
  return g.title?.en || g.title?.da || g.slug || "Gallery";
}

function flickrAlbumLabel(a: FlickrAlbumItem): string {
  return a.albumTitle || a.flickrAlbumId;
}

export function HomeFavoritePhotosInput(props: ArrayInputProps) {
  const mode = fieldMode(props);
  const isSpotlight = mode === "spotlight";
  const wideAspect = mode === "spotlight" || mode === "hero";
  const useStackUI = mode === "favorites";
  const preferLargeFlickr = mode !== "favorites";
  const max =
    mode === "favorites"
      ? MAX_FAVORITES
      : mode === "spotlight"
        ? MAX_SPOTLIGHT
        : mode === "hero"
          ? MAX_HERO
          : MAX_SELECTED_WORK;
  const thumbAspect = wideAspect ? "16/9" : "4/5";
  const thumbW = wideAspect ? 160 : 120;
  const thumbH = wideAspect ? 90 : 150;

  const baseClient = useClient({ apiVersion: "2024-05-16" });
  const user = useCurrentUser();
  const writeToken = import.meta.env.SANITY_STUDIO_API_TOKEN as string | undefined;
  const userId = user?.id;
  const client = useMemo(
    () =>
      baseClient.withConfig({
        useCdn: false,
        ...(!userId && writeToken ? { token: writeToken } : {}),
      }),
    [baseClient, userId, writeToken],
  );

  // ── Sanity gallery state ────────────────────────────────────────────────────
  const [galleryList, setGalleryList] = useState<GalleryListItem[]>([]);
  /** Picks whose image no longer loads (e.g. deleted from Flickr) — flagged so they can be replaced. */
  const [brokenPicks, setBrokenPicks] = useState<ReadonlySet<string>>(new Set());
  const markBroken = useCallback(
    (key: string) => setBrokenPicks((prev) => (prev.has(key) ? prev : new Set(prev).add(key))),
    [],
  );
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [activeGalleryId, setActiveGalleryId] = useState<string | null>(null);
  const [activeGallery, setActiveGallery] = useState<GalleryWithImages | null>(null);
  const [imagesLoading, setImagesLoading] = useState(false);
  const [imagesError, setImagesError] = useState<string | null>(null);
  const [pickGalleries, setPickGalleries] = useState<GalleryWithImages[]>([]);

  // ── Flickr album state ──────────────────────────────────────────────────────
  const [flickrAlbumList, setFlickrAlbumList] = useState<FlickrAlbumItem[]>([]);
  const [flickrAlbumsLoading, setFlickrAlbumsLoading] = useState(true);
  const [activeFlickrAlbumId, setActiveFlickrAlbumId] = useState<string | null>(null);
  const [flickrPhotos, setFlickrPhotos] = useState<FlickrPhotoItem[]>([]);
  const [flickrPhotosLoading, setFlickrPhotosLoading] = useState(false);
  const [flickrPhotosError, setFlickrPhotosError] = useState<string | null>(null);

  // ── Photo library state ─────────────────────────────────────────────────────
  const [libraryAlbums, setLibraryAlbums] = useState<LibraryAlbum[]>([]);
  const [libraryAlbumsLoading, setLibraryAlbumsLoading] = useState(true);
  const [libraryAlbumsError, setLibraryAlbumsError] = useState<string | null>(null);
  const [activeLibrarySlug, setActiveLibrarySlug] = useState<string | null>(null);
  const [libraryPhotos, setLibraryPhotos] = useState<LibraryPhoto[]>([]);
  const [libraryPhotosLoading, setLibraryPhotosLoading] = useState(false);
  const [libraryPhotosError, setLibraryPhotosError] = useState<string | null>(null);

  // ── Photo browser (sidebar) ───────────────────────────────────────────────
  const [browserOpen, setBrowserOpen] = useState(false);

  useEffect(() => {
    if (!browserOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBrowserOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [browserOpen]);

  // ── Picks ──────────────────────────────────────────────────────────────────
  const picks = useMemo(() => {
    const raw = props.value;
    if (!Array.isArray(raw)) return [] as PickValue[];
    return raw.filter(
      (row): row is PickValue =>
        Boolean(row && typeof row === "object" && row._key) &&
        (Boolean(row.gallery?._ref && row.imageKey) ||
          Boolean(row.flickrPhotoId && row.flickrServer && row.flickrSecret) ||
          Boolean(row.libraryPhotoId && row.libraryPhotoUrl)),
    );
  }, [props.value]);

  const selectedSet = useMemo(() => {
    const keys = new Set<string>();
    for (const p of picks) {
      if (p.libraryPhotoId) {
        keys.add(`library:${p.libraryPhotoId}`);
      } else if (p.flickrPhotoId) {
        keys.add(`flickr:${p.flickrPhotoId}`);
      } else if (p.gallery?._ref && p.imageKey) {
        keys.add(`${p.gallery._ref}:${p.imageKey}`);
      }
    }
    return keys;
  }, [picks]);

  const pickGalleryIds = useMemo(
    () =>
      [
        ...new Set(
          picks.filter((p) => !p.flickrPhotoId).map((p) => p.gallery?._ref).filter(Boolean),
        ),
      ] as string[],
    [picks],
  );

  // ── Effects ────────────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    setListLoading(true);
    setListError(null);
    void client
      .fetch<GalleryListItem[]>(GALLERY_LIST_QUERY)
      .then((rows) => {
        if (cancelled) return;
        setGalleryList(rows ?? []);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setGalleryList([]);
        setListError(err instanceof Error ? err.message : "Failed to load galleries.");
      })
      .finally(() => {
        if (!cancelled) setListLoading(false);
      });
    return () => { cancelled = true; };
  }, [client]);

  useEffect(() => {
    let cancelled = false;
    setFlickrAlbumsLoading(true);
    void client
      .fetch<FlickrAlbumItem[]>(FLICKR_ALBUM_LIST_QUERY)
      .then((rows) => {
        if (!cancelled) setFlickrAlbumList(rows ?? []);
      })
      .catch(() => {
        if (!cancelled) setFlickrAlbumList([]);
      })
      .finally(() => {
        if (!cancelled) setFlickrAlbumsLoading(false);
      });
    return () => { cancelled = true; };
  }, [client]);

  useEffect(() => {
    if (pickGalleryIds.length === 0) {
      setPickGalleries([]);
      return;
    }
    let cancelled = false;
    void client.fetch<GalleryWithImages[]>(PICK_THUMBS_QUERY, { ids: pickGalleryIds }).then((rows) => {
      if (!cancelled) setPickGalleries(rows ?? []);
    });
    return () => { cancelled = true; };
  }, [client, pickGalleryIds.join("|")]);

  useEffect(() => {
    if (!activeGalleryId) {
      setActiveGallery(null);
      setImagesError(null);
      return;
    }
    const galleryId = activeGalleryId;
    let cancelled = false;
    setImagesLoading(true);
    setImagesError(null);
    setActiveGallery(null);
    void client
      .fetch<GalleryWithImages | null>(GALLERY_IMAGES_QUERY, { id: galleryId })
      .then((row) => {
        if (cancelled) return;
        if (!row?._id) {
          setActiveGallery(null);
          setImagesError("Could not load photos for this gallery.");
          return;
        }
        setActiveGallery(row);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setActiveGallery(null);
        setImagesError(err instanceof Error ? err.message : "Failed to load gallery photos.");
      })
      .finally(() => {
        if (!cancelled) setImagesLoading(false);
      });
    return () => { cancelled = true; };
  }, [client, activeGalleryId]);

  useEffect(() => {
    if (!activeFlickrAlbumId) {
      setFlickrPhotos([]);
      setFlickrPhotosError(null);
      return;
    }
    const albumId = activeFlickrAlbumId;
    let cancelled = false;
    setFlickrPhotosLoading(true);
    setFlickrPhotosError(null);
    setFlickrPhotos([]);
    fetchAlbumPhotos(albumId, client)
      .then((raw) => {
        if (cancelled) return;
        setFlickrPhotos(raw.flatMap((p) => { const m = mapFlickrPhoto(p, preferLargeFlickr); return m ? [m] : []; }));
      })
      .catch((err: unknown) => {
        if (!cancelled)
          setFlickrPhotosError(err instanceof Error ? err.message : "Failed to load Flickr photos.");
      })
      .finally(() => {
        if (!cancelled) setFlickrPhotosLoading(false);
      });
    return () => { cancelled = true; };
  }, [activeFlickrAlbumId, preferLargeFlickr, client]);

  useEffect(() => {
    let cancelled = false;
    setLibraryAlbumsLoading(true);
    setLibraryAlbumsError(null);
    fetchLibraryAlbums(client)
      .then((albums) => {
        if (!cancelled) setLibraryAlbums(albums);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLibraryAlbumsError(err instanceof Error ? err.message : "Failed to load the photo library.");
      })
      .finally(() => {
        if (!cancelled) setLibraryAlbumsLoading(false);
      });
    return () => { cancelled = true; };
  }, [client]);

  useEffect(() => {
    if (!activeLibrarySlug) {
      setLibraryPhotos([]);
      setLibraryPhotosError(null);
      return;
    }
    const album = libraryAlbums.find((a) => a.slug === activeLibrarySlug) ?? { slug: activeLibrarySlug, visibility: "public" as const };
    let cancelled = false;
    setLibraryPhotosLoading(true);
    setLibraryPhotosError(null);
    setLibraryPhotos([]);
    fetchLibraryAlbumPhotos(album, client)
      .then((photos) => {
        if (!cancelled) setLibraryPhotos(photos);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLibraryPhotosError(err instanceof Error ? err.message : "Failed to load photos.");
      })
      .finally(() => {
        if (!cancelled) setLibraryPhotosLoading(false);
      });
    return () => { cancelled = true; };
  }, [activeLibrarySlug, libraryAlbums, client]);

  // ── Write helpers ──────────────────────────────────────────────────────────
  const writePicks = useCallback(
    (next: PickValue[]) => { props.onChange(PatchEvent.from(set(next))); },
    [props],
  );

  const updatePickFraming = useCallback(
    (pickKey: string, framing: HomeFavoriteFraming) => {
      writePicks(picks.map((p) => (p._key === pickKey ? { ...p, framing } : p)));
    },
    [picks, writePicks],
  );

  const updatePickStackPose = useCallback(
    (pickKey: string, stackPose: HomeFavoriteStackPose) => {
      writePicks(picks.map((p) => (p._key === pickKey ? { ...p, stackPose } : p)));
    },
    [picks, writePicks],
  );

  const movePick = useCallback(
    (pickKey: string, direction: -1 | 1) => {
      const index = picks.findIndex((p) => p._key === pickKey);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= picks.length) return;
      const next = [...picks];
      [next[index], next[target]] = [next[target]!, next[index]!];
      writePicks(next);
    },
    [picks, writePicks],
  );

  const removePick = useCallback(
    (pickKey: string) => { writePicks(picks.filter((p) => p._key !== pickKey)); },
    [picks, writePicks],
  );

  const rebalanceStackPoses = useCallback(() => {
    writePicks(
      picks.map((pick, index) => ({ ...pick, stackPose: defaultStackPose(index, picks.length) })),
    );
  }, [picks, writePicks]);

  const resetPickFraming = useCallback(
    (pick: PickValue) => {
      if (isUrlPick(pick)) {
        updatePickFraming(pick._key, FLICKR_DEFAULT_FRAMING);
        return;
      }
      const gallery = pickGalleries.find((g) => g._id === pick.gallery?._ref);
      const image = gallery?.images?.find((img) => img._key === pick.imageKey)?.image;
      updatePickFraming(pick._key, framingFromImageSource(image));
    },
    [pickGalleries, picks, updatePickFraming],
  );

  // ── Toggle picks ───────────────────────────────────────────────────────────
  const toggle = useCallback(
    (galleryId: string, imageKey: string, image?: SanityImageSource) => {
      const id = `${galleryId}:${imageKey}`;
      if (selectedSet.has(id)) {
        writePicks(picks.filter((p) => `${p.gallery?._ref}:${p.imageKey}` !== id));
        return;
      }
      if (picks.length >= max) return;
      const nextIndex = picks.length;
      const nextTotal = nextIndex + 1;
      writePicks([
        ...picks,
        {
          _key: crypto.randomUUID(),
          gallery: { _ref: galleryId, _type: "reference" },
          imageKey,
          framing: framingFromImageSource(image),
          ...(useStackUI ? { stackPose: defaultStackPose(nextIndex, nextTotal) } : {}),
        },
      ]);
    },
    [useStackUI, max, picks, selectedSet, writePicks],
  );

  const toggleFlickr = useCallback(
    (albumId: string, photoId: string, server: string, secret: string, bestUrl: string, smallUrl: string) => {
      const id = `flickr:${photoId}`;
      if (selectedSet.has(id)) {
        writePicks(picks.filter((p) => p.flickrPhotoId !== photoId));
        return;
      }
      if (picks.length >= max) return;
      const nextIndex = picks.length;
      const nextTotal = nextIndex + 1;
      writePicks([
        ...picks,
        {
          _key: crypto.randomUUID(),
          flickrAlbumId: albumId,
          flickrPhotoId: photoId,
          flickrServer: server,
          flickrSecret: secret,
          flickrPhotoUrl: bestUrl,
          flickrThumbUrl: smallUrl,
          ...(useStackUI ? { stackPose: defaultStackPose(nextIndex, nextTotal) } : {}),
        },
      ]);
    },
    [useStackUI, max, picks, selectedSet, writePicks],
  );

  const toggleLibrary = useCallback(
    (album: LibraryAlbum, photo: LibraryPhoto) => {
      if (selectedSet.has(`library:${photo.id}`)) {
        writePicks(picks.filter((p) => p.libraryPhotoId !== photo.id));
        return;
      }
      if (picks.length >= max) return;
      const nextIndex = picks.length;
      writePicks([
        ...picks,
        {
          _key: crypto.randomUUID(),
          libraryAlbumSlug: album.slug,
          libraryAlbumTitle: album.title,
          libraryPhotoId: photo.id,
          libraryPhotoUrl: photo.fullSrc,
          librarySrcSet: photo.fullSrcSet,
          libraryThumbUrl: libraryThumbUrl(photo),
          libraryBlurUrl: photo.blurSrc,
          ...(photo.alt || photo.title ? { libraryAlt: photo.alt ?? photo.title ?? undefined } : {}),
          framing: FLICKR_DEFAULT_FRAMING,
          ...(useStackUI ? { stackPose: defaultStackPose(nextIndex, nextIndex + 1) } : {}),
        },
      ]);
    },
    [useStackUI, max, picks, selectedSet, writePicks],
  );

  // ── Filtered lists ─────────────────────────────────────────────────────────
  const filteredGalleryList = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return galleryList;
    return galleryList.filter(
      (g) => galleryLabel(g).toLowerCase().includes(q) || g.slug?.toLowerCase().includes(q),
    );
  }, [filter, galleryList]);

  const filteredFlickrAlbumList = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return flickrAlbumList;
    return flickrAlbumList.filter(
      (a) =>
        (a.albumTitle ?? "").toLowerCase().includes(q) ||
        a.flickrAlbumId.toLowerCase().includes(q),
    );
  }, [filter, flickrAlbumList]);

  const filteredLibraryAlbums = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return libraryAlbums;
    return libraryAlbums.filter((a) => a.title.toLowerCase().includes(q) || a.slug.includes(q));
  }, [filter, libraryAlbums]);

  const activeImages = useMemo(
    () => (activeGallery?.images ?? []).filter((row) => row?._key && row.image),
    [activeGallery],
  );

  // ── Resolve helpers ────────────────────────────────────────────────────────
  function resolvePickImage(pick: PickValue): SanityImageSource | undefined {
    if (isUrlPick(pick)) return undefined;
    const gallery = pickGalleries.find((g) => g._id === pick.gallery?._ref);
    return gallery?.images?.find((img) => img._key === pick.imageKey)?.image;
  }

  function resolvePickThumb(pick: PickValue): string | null {
    if (pick.libraryPhotoId) return pick.libraryThumbUrl ?? pick.libraryPhotoUrl ?? null;
    if (pick.flickrPhotoId) return flickrThumbFromPick(pick);
    return buildThumbUrl(client, resolvePickImage(pick), pick.framing ?? null, thumbW, thumbH);
  }

  function resolvePickLabel(pick: PickValue, index: number): string {
    const label = resolvePickSourceLabel(pick, index);
    return brokenPicks.has(pick._key) ? `${label} — image removed, replace it` : label;
  }

  function resolvePickSourceLabel(pick: PickValue, index: number): string {
    const prefix = `#${index + 1}`;
    if (pick.libraryPhotoId) {
      return `${prefix} · Library: ${pick.libraryAlbumTitle ?? pick.libraryAlbumSlug ?? "photo"}`;
    }
    if (pick.flickrPhotoId) {
      const album = flickrAlbumList.find((a) => a.flickrAlbumId === pick.flickrAlbumId);
      return `${prefix} · Flickr: ${album ? flickrAlbumLabel(album) : pick.flickrAlbumId ?? "photo"}`;
    }
    const gallery = pickGalleries.find((g) => g._id === pick.gallery?._ref);
    return `${prefix}${gallery ? ` · ${galleryLabel(gallery)}` : ""}`;
  }

  function pickFraming(pick: PickValue): HomeFavoriteFraming {
    if (pick.framing) return pick.framing;
    if (isUrlPick(pick)) return FLICKR_DEFAULT_FRAMING;
    return framingFromImageSource(resolvePickImage(pick));
  }

  function pickStackPose(pick: PickValue, index: number): HomeFavoriteStackPose {
    return resolveStackPose(pick.stackPose, index, picks.length);
  }

  // ── Stack preview cards ────────────────────────────────────────────────────
  const stackPreviewCards = useMemo((): HomeFavoriteStackPreviewCard[] => {
    return picks.map((pick, index) => {
      const framing = pickFraming(pick);
      const imageUrl = brokenPicks.has(pick._key)
        ? null
        : pick.libraryPhotoId
        ? (pick.libraryThumbUrl ?? pick.libraryPhotoUrl ?? null)
        : pick.flickrPhotoId
          ? flickrThumbFromPick(pick)
          : buildThumbUrl(client, resolvePickImage(pick), pick.framing, 296, 370);
      const caption = pick.libraryPhotoId
        ? `Library: ${pick.libraryAlbumTitle ?? pick.libraryAlbumSlug ?? "photo"}`
        : pick.flickrPhotoId
        ? (() => {
            const album = flickrAlbumList.find((a) => a.flickrAlbumId === pick.flickrAlbumId);
            return `Flickr: ${album ? flickrAlbumLabel(album) : (pick.flickrAlbumId ?? "photo")}`;
          })()
        : (() => {
            const gallery = pickGalleries.find((g) => g._id === pick.gallery?._ref);
            return gallery ? galleryLabel(gallery) : "Gallery";
          })();
      return {
        key: pick._key,
        imageUrl,
        caption,
        pose: resolveStackPose(pick.stackPose, index, picks.length),
        objectPosition: `${Math.round(framing.x * 100)}% ${Math.round(framing.y * 100)}%`,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picks, pickGalleries, flickrAlbumList, brokenPicks, client]);

  // ── Render photo grids ─────────────────────────────────────────────────────
  function renderGalleryPhotoGrid(galleryId: string) {
    const ready = activeGallery?._id === galleryId;
    if (imagesLoading || !ready) {
      return (
        <Flex align="center" gap={2} padding={3}>
          <Spinner muted />
          <Text size={1} muted>Loading photos…</Text>
        </Flex>
      );
    }
    if (imagesError) {
      return (
        <Card padding={3} radius={2} tone="critical">
          <Text size={1}>{imagesError}</Text>
        </Card>
      );
    }
    if (activeImages.length === 0) {
      return <Text size={1} muted>No photos in this gallery.</Text>;
    }
    return (
      <Stack space={2}>
        {(activeGallery?.imageCount ?? 0) > GALLERY_IMAGES_PAGE ? (
          <Text size={1} muted>
            Showing first {GALLERY_IMAGES_PAGE} of {activeGallery?.imageCount} photos.
          </Text>
        ) : null}
        <Grid columns={[4, 5, 6]} gap={2}>
          {activeImages.map((row) => {
            const id = `${galleryId}:${row._key}`;
            const selected = selectedSet.has(id);
            const order = picks.findIndex(
              (p) => p.gallery?._ref === galleryId && p.imageKey === row._key,
            );
            const atMax = picks.length >= max && !selected;
            const url = thumbUrl(client, row.image);
            return (
              <button
                key={row._key}
                type="button"
                disabled={atMax}
                onClick={() => toggle(galleryId, row._key!, row.image)}
                style={{
                  padding: 0,
                  border: "none",
                  background: "none",
                  cursor: atMax ? "not-allowed" : "pointer",
                  opacity: atMax ? 0.4 : 1,
                  borderRadius: 6,
                  overflow: "hidden",
                }}
                aria-pressed={selected}
              >
                <Card padding={0} radius={2} tone={selected ? "positive" : "default"}>
                  {url ? (
                    <Box style={{ aspectRatio: thumbAspect, position: "relative" }}>
                      <img
                        src={url}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                      />
                      {selected ? (
                        <Box
                          style={{
                            position: "absolute", top: 4, right: 4,
                            width: 20, height: 20, borderRadius: 999,
                            background: "var(--card-positive-fg-color)",
                            color: "white", fontSize: 10, fontWeight: 700,
                            display: "flex", alignItems: "center", justifyContent: "center",
                          }}
                        >
                          {order + 1}
                        </Box>
                      ) : null}
                    </Box>
                  ) : (
                    <Flex padding={3} align="center" justify="center">
                      <Text muted><ImagesIcon /></Text>
                    </Flex>
                  )}
                </Card>
              </button>
            );
          })}
        </Grid>
      </Stack>
    );
  }

  function renderLibraryPhotoGrid(album: LibraryAlbum) {
    if (libraryPhotosLoading || activeLibrarySlug !== album.slug) {
      return (
        <Flex align="center" gap={2} padding={3}>
          <Spinner muted />
          <Text size={1} muted>Loading library photos…</Text>
        </Flex>
      );
    }
    if (libraryPhotosError) {
      return (
        <Card padding={3} radius={2} tone="critical">
          <Text size={1}>{libraryPhotosError}</Text>
        </Card>
      );
    }
    if (libraryPhotos.length === 0) {
      return <Text size={1} muted>No photos in this album.</Text>;
    }
    return (
      <Stack space={3}>
      {album.visibility === "private" ? (
        <Card padding={3} radius={2} tone="caution">
          <Text size={1}>Private album: photos picked here only show in site preview until the album is made public.</Text>
        </Card>
      ) : null}
      <Grid columns={[4, 5, 6]} gap={2}>
        {libraryPhotos.map((photo) => {
          const selected = selectedSet.has(`library:${photo.id}`);
          const order = picks.findIndex((p) => p.libraryPhotoId === photo.id);
          const atMax = picks.length >= max && !selected;
          return (
            <button
              key={photo.id}
              type="button"
              disabled={atMax}
              onClick={() => toggleLibrary(album, photo)}
              style={{
                padding: 0,
                border: "none",
                background: "none",
                cursor: atMax ? "not-allowed" : "pointer",
                opacity: atMax ? 0.4 : 1,
                borderRadius: 6,
                overflow: "hidden",
              }}
              aria-pressed={selected}
              title={photo.title || undefined}
            >
              <Card padding={0} radius={2} tone={selected ? "positive" : "default"}>
                <Box style={{ aspectRatio: thumbAspect, position: "relative" }}>
                  <img
                    src={libraryThumbUrl(photo, 320)}
                    alt={photo.alt || photo.title || ""}
                    loading="lazy"
                    decoding="async"
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                  />
                  {selected ? (
                    <Box
                      style={{
                        position: "absolute", top: 4, right: 4,
                        width: 20, height: 20, borderRadius: 999,
                        background: "var(--card-positive-fg-color)",
                        color: "white", fontSize: 10, fontWeight: 700,
                        display: "flex", alignItems: "center", justifyContent: "center",
                      }}
                    >
                      {order + 1}
                    </Box>
                  ) : null}
                </Box>
              </Card>
            </button>
          );
        })}
      </Grid>
      </Stack>
    );
  }

  function renderFlickrPhotoGrid(albumId: string) {
    const ready = activeFlickrAlbumId === albumId;
    if (flickrPhotosLoading || !ready) {
      return (
        <Flex align="center" gap={2} padding={3}>
          <Spinner muted />
          <Text size={1} muted>Loading Flickr photos…</Text>
        </Flex>
      );
    }
    if (flickrPhotosError) {
      return (
        <Card padding={3} radius={2} tone="critical">
          <Text size={1}>{flickrPhotosError}</Text>
        </Card>
      );
    }
    if (flickrPhotos.length === 0) {
      return <Text size={1} muted>No photos in this album.</Text>;
    }
    return (
      <Grid columns={[4, 5, 6]} gap={2}>
        {flickrPhotos.map((photo) => {
          const id = `flickr:${photo.id}`;
          const selected = selectedSet.has(id);
          const order = picks.findIndex((p) => p.flickrPhotoId === photo.id);
          const atMax = picks.length >= max && !selected;
          return (
            <button
              key={photo.id}
              type="button"
              disabled={atMax}
              onClick={() => toggleFlickr(albumId, photo.id, photo.server, photo.secret, photo.bestUrl, photo.thumbUrl)}
              style={{
                padding: 0,
                border: "none",
                background: "none",
                cursor: atMax ? "not-allowed" : "pointer",
                opacity: atMax ? 0.4 : 1,
                borderRadius: 6,
                overflow: "hidden",
              }}
              aria-pressed={selected}
              title={photo.title || undefined}
            >
              <Card padding={0} radius={2} tone={selected ? "positive" : "default"}>
                <Box style={{ aspectRatio: thumbAspect, position: "relative" }}>
                  <img
                    src={photo.thumbUrl}
                    alt={photo.title || ""}
                    loading="lazy"
                    decoding="async"
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                  />
                  {selected ? (
                    <Box
                      style={{
                        position: "absolute", top: 4, right: 4,
                        width: 20, height: 20, borderRadius: 999,
                        background: "var(--card-positive-fg-color)",
                        color: "white", fontSize: 10, fontWeight: 700,
                        display: "flex", alignItems: "center", justifyContent: "center",
                      }}
                    >
                      {order + 1}
                    </Box>
                  ) : null}
                </Box>
              </Card>
            </button>
          );
        })}
      </Grid>
    );
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  const browserTitle =
    mode === "spotlight"
      ? "Choose spotlight slides"
      : mode === "selectedWork"
        ? "Choose selected-work photos"
        : mode === "hero"
          ? "Choose hero photo"
          : "Choose favorite photos";

  return (
    <Stack space={4}>
      <Flex align="center" justify="space-between" gap={3}>
        <Text size={1} muted>
          {picks.length} / {max} picked
        </Text>
        <Button
          icon={ImagesIcon}
          mode="ghost"
          tone="primary"
          text={picks.length > 0 ? "Edit photos" : "Choose photos"}
          onClick={() => setBrowserOpen(true)}
        />
      </Flex>

      {picks.length > 0 ? (
        <Stack space={4}>
          {useStackUI ? <HomeFavoriteStackPreview cards={stackPreviewCards} /> : null}

          {useStackUI ? (
            <Stack space={3}>
              <Flex align="center" justify="space-between" gap={2}>
                <Text size={1} weight="semibold">Stack order &amp; fold</Text>
                <Button
                  icon={ResetIcon}
                  mode="bleed"
                  fontSize={1}
                  text="Reset all folds"
                  onClick={rebalanceStackPoses}
                />
              </Flex>
              <Text size={1} muted>
                #1 is the back of the deck; higher numbers sit in front on the home page. Use arrows to reorder.
              </Text>
              {picks.map((pick, index) => {
                const url = resolvePickThumb(pick);
                const label = resolvePickLabel(pick, index);
                const pose = pickStackPose(pick, index);
                return (
                  <Card key={pick._key} padding={3} radius={2} border tone="transparent">
                    <Flex gap={3} align="flex-start">
                      <Box style={{ width: 72, flexShrink: 0 }}>
                        {brokenPicks.has(pick._key) ? (
                          <MissingThumb aspectRatio="4/5" />
                        ) : url ? (
                          <img
                            src={url}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            onError={() => markBroken(pick._key)}
                            style={{ width: "100%", aspectRatio: "4/5", objectFit: "cover", borderRadius: 4 }}
                          />
                        ) : (
                          <Flex align="center" justify="center" style={{ aspectRatio: "4/5" }}>
                            <Spinner muted />
                          </Flex>
                        )}
                      </Box>
                      <Box flex={1}>
                        <Stack space={3}>
                          <Flex align="center" justify="space-between" gap={2}>
                            <Text size={1} weight="medium">{label}</Text>
                            <Flex gap={1}>
                              <Button
                                icon={ArrowUpIcon}
                                mode="bleed"
                                disabled={index === 0}
                                aria-label="Move earlier in stack (back)"
                                onClick={() => movePick(pick._key, -1)}
                              />
                              <Button
                                icon={ArrowDownIcon}
                                mode="bleed"
                                disabled={index === picks.length - 1}
                                aria-label="Move later in stack (front)"
                                onClick={() => movePick(pick._key, 1)}
                              />
                              <Button
                                icon={TrashIcon}
                                mode="bleed"
                                tone="critical"
                                aria-label="Remove from favorites"
                                onClick={() => removePick(pick._key)}
                              />
                            </Flex>
                          </Flex>
                          <HomeFavoriteStackPoseEditor
                            pose={pose}
                            label="Fold"
                            onChange={(stackPose) => updatePickStackPose(pick._key, stackPose)}
                            onReset={() => updatePickStackPose(pick._key, defaultStackPose(index, picks.length))}
                          />
                        </Stack>
                      </Box>
                    </Flex>
                  </Card>
                );
              })}
            </Stack>
          ) : (
            <Stack space={3}>
              <Text size={1} weight="semibold">
                {mode === "spotlight" ? "Slide order" : mode === "hero" ? "Hero photo" : "Photo order"}
              </Text>
              <Text size={1} muted>
                {mode === "spotlight"
                  ? "First slide shows first on the home page. Use arrows to reorder."
                  : mode === "hero"
                    ? "This photo is used as the home page hero background."
                    : "First photo shows first in the grid. Use arrows to reorder."}
              </Text>
              {picks.map((pick, index) => {
                const url = resolvePickThumb(pick);
                const label = resolvePickLabel(pick, index);
                return (
                  <Card key={pick._key} padding={3} radius={2} border tone="transparent">
                    <Flex gap={3} align="center">
                      {brokenPicks.has(pick._key) ? (
                        <Box style={{ width: 96, flexShrink: 0 }}>
                          <MissingThumb aspectRatio={thumbAspect} />
                        </Box>
                      ) : url ? (
                        <img
                          src={url}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          onError={() => markBroken(pick._key)}
                          style={{ width: 96, aspectRatio: thumbAspect, objectFit: "cover", borderRadius: 4, flexShrink: 0 }}
                        />
                      ) : null}
                      <Text
                        size={1}
                        weight="medium"
                        style={{ flex: 1, color: brokenPicks.has(pick._key) ? "var(--card-critical-fg-color, #c4314b)" : undefined }}
                      >
                        {label}
                      </Text>
                      <Flex gap={1}>
                        <Button
                          icon={ArrowUpIcon}
                          mode="bleed"
                          disabled={index === 0}
                          aria-label="Move earlier"
                          onClick={() => movePick(pick._key, -1)}
                        />
                        <Button
                          icon={ArrowDownIcon}
                          mode="bleed"
                          disabled={index === picks.length - 1}
                          aria-label="Move later"
                          onClick={() => movePick(pick._key, 1)}
                        />
                        <Button
                          icon={TrashIcon}
                          mode="bleed"
                          tone="critical"
                          aria-label={mode === "spotlight" ? "Remove slide" : "Remove photo"}
                          onClick={() => removePick(pick._key)}
                        />
                      </Flex>
                    </Flex>
                  </Card>
                );
              })}
            </Stack>
          )}

          {/* Crop editors */}
          {picks.length > 0 ? (
            <Stack space={4}>
              <Text size={1} weight="semibold">
                {isSpotlight
                  ? "Slide crops (16:9)"
                  : mode === "selectedWork"
                    ? "Selected work crops"
                    : mode === "hero"
                      ? "Hero crop (16:9)"
                      : "Card crops"}
              </Text>
              {picks.filter((pick) => !brokenPicks.has(pick._key)).map((pick) => {
                const index = picks.indexOf(pick);
                const image = resolvePickImage(pick);
                const imageUrl = pick.libraryPhotoId
                  ? pick.libraryPhotoUrl
                  : pick.flickrPhotoId
                    ? pick.flickrPhotoUrl
                    : undefined;
                return (
                  <Card key={`crop-${pick._key}`} padding={3} radius={2} border tone="transparent">
                    <HomeFavoriteFramingEditor
                      client={client}
                      image={image}
                      imageUrl={imageUrl}
                      framing={pickFraming(pick)}
                      label={resolvePickLabel(pick, index)}
                      aspectRatio={wideAspect ? "16 / 9" : "4 / 5"}
                      onChange={(framing) => updatePickFraming(pick._key, framing)}
                      onReset={() => resetPickFraming(pick)}
                    />
                  </Card>
                );
              })}
            </Stack>
          ) : null}
        </Stack>
      ) : null}

      {browserOpen && typeof document !== "undefined"
        ? createPortal(
            <div style={{ position: "fixed", inset: 0, zIndex: 100000, display: "flex", justifyContent: "flex-end" }}>
              <div
                onClick={() => setBrowserOpen(false)}
                style={{ position: "absolute", inset: 0, background: "rgba(0, 0, 0, 0.5)" }}
              />
              <Card
                shadow={4}
                style={{
                  position: "relative",
                  width: "min(480px, 100vw)",
                  height: "100%",
                  display: "flex",
                  flexDirection: "column",
                  overflow: "hidden",
                }}
              >
                <Box
                  padding={3}
                  style={{ borderBottom: "1px solid var(--card-border-color)", flexShrink: 0 }}
                >
                  <Flex align="center" justify="space-between" gap={2}>
                    <Text size={2} weight="semibold">{browserTitle}</Text>
                    <Button
                      icon={CloseIcon}
                      mode="bleed"
                      aria-label="Close"
                      onClick={() => setBrowserOpen(false)}
                    />
                  </Flex>
                </Box>

                <Box padding={3} style={{ overflowY: "auto", flex: 1 }}>
                  <Stack space={4}>
                    <TextInput
                      icon={SearchIcon}
                      placeholder="Search library, galleries and Flickr albums…"
                      value={filter}
                      onChange={(e) => setFilter(e.currentTarget.value)}
                    />

                    {listError ? (
                      <Card padding={3} radius={2} tone="critical">
                        <Text size={1}>{listError}</Text>
                      </Card>
                    ) : null}

                    {/* Photo library (private albums too — their photos only show in site preview) */}
                    {libraryAlbumsLoading ? (
                      <Flex align="center" gap={2}>
                        <Spinner muted />
                        <Text size={1} muted>Loading photo library…</Text>
                      </Flex>
                    ) : libraryAlbumsError ? (
                      <Card padding={3} radius={2} tone="caution">
                        <Text size={1}>{libraryAlbumsError}</Text>
                      </Card>
                    ) : filteredLibraryAlbums.length > 0 ? (
                      <Stack space={1}>
                        <Text size={0} muted weight="semibold" style={{ paddingLeft: 4, paddingBottom: 4, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                          Photo library
                        </Text>
                        <Card padding={2} radius={2} border tone="transparent">
                          <Stack space={1}>
                            {filteredLibraryAlbums.map((album) => {
                              const open = activeLibrarySlug === album.slug;
                              return (
                                <Box key={album.slug}>
                                  <Button
                                    mode="bleed"
                                    tone={open ? "primary" : "default"}
                                    onClick={() => {
                                      setActiveLibrarySlug(open ? null : album.slug);
                                      setActiveGalleryId(null);
                                      setActiveFlickrAlbumId(null);
                                    }}
                                    style={{ width: "100%", justifyContent: "flex-start" }}
                                  >
                                    <Flex align="center" gap={2} style={{ width: "100%" }}>
                                      <Text muted>{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</Text>
                                      <Text size={1} weight="medium">{album.title}</Text>
                                      <Text size={0} muted style={{ marginLeft: "auto" }}>
                                        {album.visibility === "private" ? "Private · " : ""}
                                        {album.photoCount} photos
                                      </Text>
                                    </Flex>
                                  </Button>
                                  {open ? (
                                    <Box paddingLeft={3} paddingTop={2} paddingBottom={3}>
                                      {renderLibraryPhotoGrid(album)}
                                    </Box>
                                  ) : null}
                                </Box>
                              );
                            })}
                          </Stack>
                        </Card>
                      </Stack>
                    ) : null}

                    {/* Sanity galleries */}
                    {listLoading ? (
                      <Flex align="center" gap={2}>
                        <Spinner muted />
                        <Text size={1} muted>Loading gallery list…</Text>
                      </Flex>
                    ) : listError ? null : filteredGalleryList.length > 0 ? (
                      <Stack space={1}>
                        <Text size={0} muted weight="semibold" style={{ paddingLeft: 4, paddingBottom: 4, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                          Sanity galleries
                        </Text>
                        <Card padding={2} radius={2} border tone="transparent">
                          <Stack space={1}>
                            {filteredGalleryList.map((gallery) => {
                              const open = activeGalleryId === gallery._id;
                              return (
                                <Box key={gallery._id}>
                                  <Button
                                    mode="bleed"
                                    tone={open ? "primary" : "default"}
                                    onClick={() => {
                                      setActiveGalleryId(open ? null : gallery._id);
                                      setActiveFlickrAlbumId(null);
                                      setActiveLibrarySlug(null);
                                    }}
                                    style={{ width: "100%", justifyContent: "flex-start" }}
                                  >
                                    <Flex align="center" gap={2} style={{ width: "100%" }}>
                                      <Text muted>{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</Text>
                                      <Text size={1} weight="medium">{galleryLabel(gallery)}</Text>
                                      <Text size={0} muted style={{ marginLeft: "auto" }}>
                                        {gallery.imageCount ?? 0} photos
                                      </Text>
                                    </Flex>
                                  </Button>
                                  {open ? (
                                    <Box paddingLeft={3} paddingTop={2} paddingBottom={3}>
                                      {renderGalleryPhotoGrid(gallery._id)}
                                    </Box>
                                  ) : null}
                                </Box>
                              );
                            })}
                          </Stack>
                        </Card>
                      </Stack>
                    ) : null}

                    {/* Flickr albums */}
                    {flickrAlbumsLoading ? (
                      <Flex align="center" gap={2}>
                        <Spinner muted />
                        <Text size={1} muted>Loading Flickr albums…</Text>
                      </Flex>
                    ) : filteredFlickrAlbumList.length > 0 ? (
                      <Stack space={1}>
                        <Text size={0} muted weight="semibold" style={{ paddingLeft: 4, paddingBottom: 4, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                          Flickr albums
                        </Text>
                        <Card padding={2} radius={2} border tone="transparent">
                          <Stack space={1}>
                            {filteredFlickrAlbumList.map((album) => {
                              const open = activeFlickrAlbumId === album.flickrAlbumId;
                              return (
                                <Box key={album._id}>
                                  <Button
                                    mode="bleed"
                                    tone={open ? "primary" : "default"}
                                    onClick={() => {
                                      setActiveFlickrAlbumId(open ? null : album.flickrAlbumId);
                                      setActiveGalleryId(null);
                                      setActiveLibrarySlug(null);
                                    }}
                                    style={{ width: "100%", justifyContent: "flex-start" }}
                                  >
                                    <Flex align="center" gap={2} style={{ width: "100%" }}>
                                      <Text muted>{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</Text>
                                      <Text size={1} weight="medium">{flickrAlbumLabel(album)}</Text>
                                      <Text size={0} muted style={{ marginLeft: "auto" }}>Flickr</Text>
                                    </Flex>
                                  </Button>
                                  {open ? (
                                    <Box paddingLeft={3} paddingTop={2} paddingBottom={3}>
                                      {renderFlickrPhotoGrid(album.flickrAlbumId)}
                                    </Box>
                                  ) : null}
                                </Box>
                              );
                            })}
                          </Stack>
                        </Card>
                      </Stack>
                    ) : null}

                    {!activeGalleryId && !activeFlickrAlbumId && !activeLibrarySlug ? (
                      <Text size={1} muted>Expand an album above to browse and select photos.</Text>
                    ) : null}
                  </Stack>
                </Box>
              </Card>
            </div>,
            document.body,
          )
        : null}
    </Stack>
  );
}

function MissingThumb({ aspectRatio }: { aspectRatio: string }) {
  return (
    <Card tone="critical" radius={2} style={{ aspectRatio, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <Text size={0} muted title="The image no longer exists at its source">
        <ImagesIcon />
      </Text>
    </Card>
  );
}
