// The Remix Studio canvas (/remix/studio/<project id> and /remix/studio/new) is a
// full-screen workspace: no site footer. The classic studio pages
// under /remix/studio/regenerate, /transform and /hybrid keep it. Pure.

const CLASSIC = new Set(["regenerate", "transform", "hybrid"]);

export function isStudioCanvas(pathname: string | null | undefined): boolean {
  const m = /^\/remix\/studio\/([^/]+)\/?$/.exec(pathname ?? "");
  return Boolean(m && !CLASSIC.has(m[1]));
}

/**
 * The pages where the site navbar becomes the left side panel (Charles 2026-11-21: "The current navbar
 * will be converted to cards on the left panel"): the landing page, which is the studio's start screen,
 * and the studio itself. Every other page keeps the navbar on top.
 */
export function hasSidePanel(pathname: string | null | undefined): boolean {
  return pathname === "/" || isStudioCanvas(pathname);
}

/**
 * Where "Remix Studio" opens, wherever it is named (the side panel and the pages that link to it): the
 * creator's last empty project, else a new one. "/remix" is Projects (Charles 2026-11-23: "The pricing page
 * and alot other pager point to the remix studio").
 */
export const REMIX_STUDIO_HREF = "/remix/studio/new?resume=1";
