import type { MetadataRoute } from "next";
import { SITE_URL, sitemapPaths } from "@/lib/seo";

// The public pages, for search engines (lib/seo.ts).
export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapPaths().map((path) => ({
    url: path === "/" ? SITE_URL : `${SITE_URL}${path}`,
    changeFrequency: path === "/" || path === "/marketplace" || path === "/community" ? "daily" : "weekly",
    priority: path === "/" ? 1 : path === "/pricing" || path === "/enterprise" ? 0.9 : 0.6,
  }));
}
