import { defineConfig, definePlugin } from "sanity";
import { structureTool } from "sanity/structure";
import { schemaTypes } from "./schema";
import { defaultDocumentNode, structure } from "./structure";
import { portfolioTheme } from "./theme";
import { FlickrAlbumsPanel } from "./components/FlickrAlbumsPanel";
import { PreviewOnSiteAction } from "./actions/previewOnSite";

const projectId = process.env.SANITY_STUDIO_PROJECT_ID;
const dataset = process.env.SANITY_STUDIO_DATASET ?? "production";

if (!projectId || projectId === "your_project_id") {
  throw new Error(
    "Missing SANITY_STUDIO_PROJECT_ID (or SANITY_PROJECT_ID in ../.env) — set it before building or running Studio.",
  );
}

const flickrPlugin = definePlugin({
  name: "flickr-albums",
  tools: [
    {
      name: "flickr-albums",
      title: "Flickr",
      component: FlickrAlbumsPanel,
    },
  ],
});

export default defineConfig({
  name: "portfolio",
  title: "Felix Portfolio",
  projectId,
  dataset,
  // Vision (Monaco) breaks on mobile Safari; use local `npm run studio` if you need GROQ playground.
  theme: portfolioTheme,
  plugins: [structureTool({ structure, defaultDocumentNode }), flickrPlugin()],
  schema: { types: schemaTypes },
  document: {
    actions: (prev) => [...prev, PreviewOnSiteAction],
  },
});
