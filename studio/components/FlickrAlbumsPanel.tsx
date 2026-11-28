import { useEffect, useState } from "react";
import { Badge, Box, Button, Card, Flex, Grid, Spinner, Stack, Text, type BadgeTone } from "@sanity/ui";
import { useClient } from "sanity";
import { useRouter } from "sanity/router";
import { albumCoverUrl, albumFlickrUrl, fetchAlbums, type FlickrAlbum } from "../lib/flickr";
import { openSitePreview } from "../lib/site-session";

const VISIBILITY_BADGE: Record<NonNullable<FlickrAlbum["visibility"]>, { label: string; tone: BadgeTone } | null> = {
  public: null,
  partial: { label: "Partly private", tone: "caution" },
  private: { label: "Private", tone: "critical" },
};

function AlbumCard({ album, userId }: { album: FlickrAlbum; userId: string }) {
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const client = useClient({ apiVersion: "2024-05-16" });
  const router = useRouter();

  const docId = `flickr-meta-${album.id}`;

  const copy = async () => {
    await navigator.clipboard.writeText(album.id);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const editMetadata = async () => {
    setSaving(true);
    try {
      await client
        .transaction()
        .createIfNotExists({
          _id: docId,
          _type: "flickrAlbumMeta",
          flickrAlbumId: album.id,
          albumTitle: album.title,
        })
        .commit();
      router.navigateIntent("edit", { id: docId, type: "flickrAlbumMeta" });
    } catch (err) {
      console.error("[flickr] Failed to create metadata doc:", err);
    } finally {
      setSaving(false);
    }
  };

  const badge = album.visibility ? VISIBILITY_BADGE[album.visibility] : null;

  const date = new Date(parseInt(album.dateCreate, 10) * 1000).toLocaleDateString("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  return (
    <Card border radius={2} padding={0} style={{ overflow: "hidden" }}>
      <Stack>
        <Box
          style={{
            aspectRatio: "4 / 3",
            overflow: "hidden",
            background: "var(--card-muted-bg-color)",
          }}
        >
          <img
            src={albumCoverUrl(album, "z")}
            alt=""
            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          />
        </Box>
        <Stack space={2} padding={3}>
          <Flex gap={2} align="flex-start" justify="space-between">
            <Text size={1} weight="semibold" style={{ wordBreak: "break-word" }}>
              {album.title}
            </Text>
            {badge ? (
              <Badge tone={badge.tone} fontSize={0} style={{ flexShrink: 0 }}>
                {badge.label}
              </Badge>
            ) : null}
          </Flex>
          <Text size={0} muted>
            {album.photoCount} photos · {date}
          </Text>
          <Flex gap={2} wrap="wrap" marginTop={1}>
            <Button
              text={saving ? "Opening…" : "Edit metadata"}
              tone="primary"
              mode="ghost"
              fontSize={0}
              padding={2}
              disabled={saving}
              onClick={editMetadata}
            />
            <Button
              text={copied ? "Copied!" : "Copy ID"}
              tone={copied ? "positive" : "default"}
              mode="ghost"
              fontSize={0}
              padding={2}
              onClick={copy}
            />
            <Button
              text="Preview ↗"
              mode="ghost"
              fontSize={0}
              padding={2}
              title="Open this album on the site in preview mode (private photos visible)"
              onClick={() => openSitePreview(client, `/en/photography/flickr-${album.id}`)}
            />
            <a href={albumFlickrUrl(album.id, userId)} target="_blank" rel="noopener noreferrer">
              <Button text="Flickr ↗" mode="ghost" fontSize={0} padding={2} />
            </a>
          </Flex>
        </Stack>
      </Stack>
    </Card>
  );
}

export function FlickrAlbumsPanel() {
  const [albums, setAlbums] = useState<FlickrAlbum[]>([]);
  const [includesPrivate, setIncludesPrivate] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const client = useClient({ apiVersion: "2024-05-16" });

  const userId = (import.meta.env.SANITY_STUDIO_FLICKR_USER_ID as string | undefined) ?? "";

  useEffect(() => {
    fetchAlbums(client)
      .then((result) => {
        setAlbums(result.albums);
        setIncludesPrivate(result.includesPrivate);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load albums"))
      .finally(() => setLoading(false));
  }, [client]);

  return (
    <Box padding={4}>
      <Stack space={4}>
        <Flex align="center" justify="space-between" gap={3} wrap="wrap">
          <Text size={3} weight="semibold">
            Flickr Albums
          </Text>
          <Button
            text="Preview site ↗"
            mode="ghost"
            fontSize={1}
            title="Open the front page in preview mode — drafts and private albums visible"
            onClick={() => openSitePreview(client, "/en")}
          />
        </Flex>
        <Text size={1} muted>
          All your Flickr albums. Click <strong>Edit metadata</strong> to add categories, tags, and
          location — the document is created automatically. Standalone albums appear on the site
          without any Studio setup. Albums marked <strong>Private</strong> are hidden on the public
          site but show up in <strong>Preview</strong>.
        </Text>
        {!loading && !error && !includesPrivate ? (
          <Card tone="caution" padding={3} radius={2} border>
            <Text size={1}>
              Showing public albums only — the site API is unreachable or Flickr OAuth isn’t set up
              (run <code>npm run flickr:oauth</code> and set FLICKR_OAUTH_TOKEN / FLICKR_OAUTH_TOKEN_SECRET).
            </Text>
          </Card>
        ) : null}

        {loading ? (
          <Flex align="center" gap={3} padding={4}>
            <Spinner />
            <Text size={1} muted>Loading albums…</Text>
          </Flex>
        ) : error ? (
          <Card tone="critical" padding={3} radius={2} border>
            <Text size={1}>{error}</Text>
          </Card>
        ) : albums.length === 0 ? (
          <Text size={1} muted>No albums found.</Text>
        ) : (
          <Grid columns={[2, 3, 4]} gap={3}>
            {albums.map((album) => (
              <AlbumCard key={album.id} album={album} userId={userId} />
            ))}
          </Grid>
        )}
      </Stack>
    </Box>
  );
}
