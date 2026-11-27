// View counts on the landing page (Charles 2026-11-27: "Will the videos have a view count?" … "Yes add
// counting"). A listing already counts a view when its page opens (/api/assets/[id]/view, never the owner's
// own). A video played on the landing page counts too, once per browser session, so tapping the same video
// again doesn't inflate it. Pure.

/** "1.2K", "3.4M": short, for a chip on a card. */
export function shortCount(n: number): string {
  const v = Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));
  if (v < 1000) return String(v);
  const [unit, size] = v < 1_000_000 ? ["K", 1000] : ["M", 1_000_000];
  const scaled = v / size;
  // One decimal below 10 ("1.2K"), none above ("12K"); rounded down, so 999,999 is "999K", never "1000K".
  const text = scaled < 10 ? (Math.floor(scaled * 10) / 10).toFixed(1).replace(/\.0$/, "") : String(Math.floor(scaled));
  return `${text}${unit}`;
}

/** "1 view", "12 views", "1.2K views". */
export function viewsLabel(n: number): string {
  const v = Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));
  return `${shortCount(v)} ${v === 1 ? "view" : "views"}`;
}

/** This browser session's note that a video was already counted from the landing page. */
export const viewedKey = (assetId: string) => `kz_viewed_${assetId}`;

/** Count this play only if this session hasn't counted the video yet (storage unavailable: count it). */
export function shouldCountView(storage: Pick<Storage, "getItem" | "setItem"> | null, assetId: string): boolean {
  if (!storage) return true;
  try {
    if (storage.getItem(viewedKey(assetId))) return false;
    storage.setItem(viewedKey(assetId), "1");
  } catch {
    // Private mode and the like: counted, like the listing page.
  }
  return true;
}
