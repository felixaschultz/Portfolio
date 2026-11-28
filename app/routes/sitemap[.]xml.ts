import type { Route } from "./+types/sitemap[.]xml";
import type { Locale } from "../lib/i18n";
import { localesForSitemap } from "../lib/site-domains";
import { getProjects } from "../lib/projects.server";
import { fetchGalleries } from "../lib/sanity.server";
import { fetchLibraryAlbums, type LibraryAlbum } from "../lib/photo-library.server";
import { pageUrlForSite, resolveSiteUrl } from "../lib/seo";

type SitemapEntry = {
  loc: string;
  changefreq: "weekly" | "monthly";
  priority: string;
};

function entriesForLocale(
  siteUrl: string,
  locale: Locale,
  projects: Awaited<ReturnType<typeof getProjects>>,
  galleries: Awaited<ReturnType<typeof fetchGalleries>>,
  libraryAlbums: LibraryAlbum[],
): SitemapEntry[] {
  const list: SitemapEntry[] = [
    { loc: pageUrlForSite(siteUrl, locale, ""), changefreq: "weekly", priority: "1.0" },
    { loc: pageUrlForSite(siteUrl, locale, "/projects"), changefreq: "weekly", priority: "0.9" },
    { loc: pageUrlForSite(siteUrl, locale, "/photography"), changefreq: "weekly", priority: "0.9" },
    {
      loc: pageUrlForSite(siteUrl, locale, "/photography/photos"),
      changefreq: "weekly",
      priority: "0.85",
    },
  ];
  for (const project of projects) {
    list.push({
      loc: pageUrlForSite(siteUrl, locale, `/projects/${project.id}`),
      changefreq: "monthly",
      priority: "0.8",
    });
  }
  const gallerySlugs = new Set<string>();
  for (const gallery of galleries) {
    if (!gallery.slug) continue;
    gallerySlugs.add(gallery.slug);
    list.push({
      loc: pageUrlForSite(siteUrl, locale, `/photography/${gallery.slug}`),
      changefreq: "monthly",
      priority: "0.7",
    });
  }
  for (const album of libraryAlbums) {
    if (gallerySlugs.has(album.slug)) continue;
    list.push({
      loc: pageUrlForSite(siteUrl, locale, `/photography/${album.slug}`),
      changefreq: "monthly",
      priority: "0.7",
    });
  }
  return list;
}

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const siteUrl = resolveSiteUrl(request);
  const projects = await getProjects();
  const [galleries, libraryAlbums] = await Promise.all([fetchGalleries(), fetchLibraryAlbums()]);
  const locales = localesForSitemap(url.hostname);
  const all = locales.flatMap((locale) =>
    entriesForLocale(siteUrl, locale, projects, galleries, libraryAlbums),
  );

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${all
  .map(
    (e) => `  <url>
    <loc>${escapeXml(e.loc)}</loc>
    <changefreq>${e.changefreq}</changefreq>
    <priority>${e.priority}</priority>
  </url>`,
  )
  .join("\n")}
</urlset>`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
