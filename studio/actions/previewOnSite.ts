import { EyeOpenIcon } from "@sanity/icons";
import { useClient, type DocumentActionComponent, type SanityDocument } from "sanity";
import { openSitePreview } from "../lib/site-session";

type PreviewDoc = SanityDocument & { slug?: { current?: string }; flickrAlbumId?: string };

/** Site path for a document, or null when it has no page of its own (preview the front page then). */
function sitePathFor(type: string, doc: PreviewDoc | null): string | null {
  const slug = doc?.slug?.current;
  switch (type) {
    case "homePage":
      return "/en";
    case "contactPage":
      return "/en/contact";
    case "gallery":
      return slug ? `/en/photography/${slug}` : null;
    case "galleryCategory":
      return slug ? `/en/photography/category/${slug}` : null;
    case "flickrAlbumMeta":
      return doc?.flickrAlbumId ? `/en/photography/flickr-${doc.flickrAlbumId}` : null;
    case "project":
      return slug ? `/en/projects/${slug}` : null;
    default:
      return null;
  }
}

/** Opens the matching page on the site in preview mode — unpublished edits and private Flickr albums visible. */
export const PreviewOnSiteAction: DocumentActionComponent = (props) => {
  const client = useClient({ apiVersion: "2024-05-16" });
  const doc = (props.draft ?? props.published) as PreviewDoc | null;
  const path = sitePathFor(props.type, doc);

  return {
    label: path ? "Preview on site" : "Preview front page",
    icon: EyeOpenIcon,
    title: "Opens the site in preview mode: unpublished changes and private Flickr albums are visible",
    onHandle: () => openSitePreview(client, path ?? "/en"),
  };
};
