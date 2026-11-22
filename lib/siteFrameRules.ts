// The site's frame, on every page (Charles 2026-11-21: "You have the blueprint for the remainder of the site
// in the landing page. Apply it site wide"; "a lot of the pages don't have a back button and what is your
// plan for the old navbar?"; "I like the new side panel look but it doesn't seem to work for dashboard").
// The landing page's side panel, dots and footer frame every page (the old top navbar is gone, the admin
// pages included); and a page that isn't one of the panel's own places gets a Back button. Pure (no React,
// no server imports).

import { isStudioCanvas } from "./remix/studioPaths.ts";

const AUTH_PAGES = ["/login", "/signup", "/callback", "/complete-profile", "/reset-password"];

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

/** The landing page and the studio draw the side panel themselves (with their own create items). */
export function ownsPanel(path: string): boolean {
  return path === "/" || isStudioCanvas(path);
}

/** Outside the frame: the sign-in pages (full screen of their own). The admin pages are in it, their links an "Admin" group. */
export function outsideFrame(path: string): boolean {
  return AUTH_PAGES.some((p) => under(path, p));
}

/** The pages the site frame draws the side panel around. */
export function inSiteFrame(path: string): boolean {
  return !ownsPanel(path) && !outsideFrame(path);
}

/** The admin pages: their links are the panel's "Admin" group (app/components/adminNav.ts). */
export function inAdmin(path: string): boolean {
  return under(path, "/superadmin");
}

/** The creator dashboard's own pages, a group in the panel there (they were a second sidebar). */
export const CREATOR_PLACES = [
  "/creator",
  "/creator/assets",
  "/creator/commerce",
  "/creator/briefs",
  "/creator/jobs",
  "/creator/earnings",
  "/creator/reports",
  "/creator/creatorSettings",
] as const;

/** The panel's own places: the Back button isn't shown there (the panel is the way around). */
const PANEL_PLACES = new Set<string>([
  "/",
  "/remix",
  "/campaigns",
  "/decision-layer",
  "/marketplace",
  "/community",
  "/my-assets",
  "/agency",
  "/enterprise",
  "/pricing",
  ...CREATOR_PLACES,
  "/superadmin",
  // Opened from the panel itself: Pulse's feed, the credits card (Top up, Usage) and the avatar menu (Profile).
  "/community/feed",
  "/credits",
  "/usage",
  "/profile",
]);

/** Pages that already have their own back link at the top. */
const OWN_BACK = ["/cart", "/assets", "/marketplace/bundles", "/decision-layer/history", "/purchase/checkout", "/remix/studio/transform", "/remix/studio/regenerate"];

/** Where "up" goes from under a path that has no page of its own (the longest match wins). */
const PARENT: Record<string, string> = {
  "/assets": "/marketplace",
  "/checkout": "/pricing",
  "/purchase": "/cart",
  "/subscription": "/pricing",
  "/community/profile": "/community",
  "/share": "/marketplace",
  "/marketplace/bundles": "/marketplace",
  "/remix/review": "/remix",
  "/remix/select-mode": "/remix",
  "/remix/studio": "/remix",
};

/**
 * Where the Back button goes when there is no page of this site to go back to (opened from a link), or
 * null when the page shows none: the panel's own places, pages with their own back link, and pages outside
 * the frame. Up one level, or to the nearest page above when that level has none.
 */
export function backTarget(path: string): string | null {
  const clean = path.replace(/[?#].*$/, "").replace(/\/+$/, "") || "/";
  if (!inSiteFrame(clean) || PANEL_PLACES.has(clean) || OWN_BACK.some((p) => under(clean, p))) return null;
  // Every admin page is a link in the panel's Admin group; only what is under one (a user's page) gets Back.
  if (inAdmin(clean) && clean.split("/").filter(Boolean).length <= 2) return null;
  const parts = clean.split("/").filter(Boolean);
  if (parts.length < 2) return "/";
  const up = `/${parts.slice(0, -1).join("/")}`;
  const mapped = Object.keys(PARENT)
    .filter((k) => under(up, k))
    .sort((a, b) => b.length - a.length)[0];
  return mapped ? PARENT[mapped] : up;
}

/**
 * The page a panel item stands for, from all the panel's links: the longest one this path is in (so on
 * /creator/jobs it is "Jobs", not "Dashboard"). Queries are ignored.
 */
export function activeHref(path: string, hrefs: Array<string | undefined>): string | null {
  let best: string | null = null;
  for (const raw of hrefs) {
    if (!raw) continue;
    const href = raw.replace(/[?#].*$/, "");
    const on = href === "/" ? path === "/" : under(path, href);
    if (on && (!best || href.length > best.length)) best = href;
  }
  return best;
}

/**
 * App pages sit on one dark card over the stage (Charles 2026-11-22: "several pages are just laid over the new
 * background not the cards of the page over the new background"); the landing-style pages (About, Pricing, the
 * Marketplace, the legal pages …) keep their content on the stage, as the landing page does. The dashboard's
 * pages get theirs from its own layout (it scrolls inside), so it isn't listed here.
 */
const SURFACE = ["/campaigns", "/agency", "/credits", "/usage", "/profile", "/my-assets", "/library", "/cart", "/checkout", "/purchase", "/remix", "/superadmin", "/community"];

export function onSurface(path: string): boolean {
  return inSiteFrame(path) && SURFACE.some((p) => under(path, p));
}
