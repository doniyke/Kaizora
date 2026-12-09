import type { MetadataRoute } from "next";
import { isStagingEnv } from "@/lib/appEnv";
import { PRIVATE_PATHS, SITE_URL } from "@/lib/seo";

// What search engines may read (lib/seo.ts). Staging: nothing at all.
export default function robots(): MetadataRoute.Robots {
  if (isStagingEnv) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: PRIVATE_PATHS },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
