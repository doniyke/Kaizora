// The Remix Studio canvas (/remix/studio/<project id> and /remix/studio/new) is a
// full-screen workspace: no site navbar or footer. The classic studio pages
// under /remix/studio/regenerate, /transform and /hybrid keep them. Pure.

const CLASSIC = new Set(["regenerate", "transform", "hybrid"]);

export function isStudioCanvas(pathname: string | null | undefined): boolean {
  const m = /^\/remix\/studio\/([^/]+)\/?$/.exec(pathname ?? "");
  return Boolean(m && !CLASSIC.has(m[1]));
}
