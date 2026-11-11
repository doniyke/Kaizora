import { getRemixCreditActionKey } from "../creditPricing.ts";

/**
 * Seconds of video a generation actually delivers. Only Kling honours the
 * requested 10s; the other video models produce a fixed ~5–6s clip, so they
 * are priced at the 5s tier even when 10s was selected.
 */
export function deliveredVideoSeconds(
  mode: string,
  selectedModel: string | null | undefined,
  requestedSeconds: number | null | undefined,
): number {
  if (mode === "video" && selectedModel === "kling") {
    return requestedSeconds === 10 ? 10 : 5;
  }
  return 5;
}

/**
 * Credit action key for a project image remix. Each resolution has its own
 * row in credit_action_costs, so superadmin prices them independently
 * (4K costs the provider double).
 */
export function remixImageActionKey(resolution: string | null | undefined): string {
  if (resolution === "4K") return "remix_image_4k";
  if (resolution === "2K") return "remix_image_2k";
  return "remix_image";
}

/** The credit action key for a remix, priced on what is delivered. */
export function remixCreditActionKey(
  mode: string,
  selectedModel: string | null | undefined,
  requestedSeconds: number | null | undefined,
): string {
  const seconds = ["video", "vid2vid"].includes(mode)
    ? deliveredVideoSeconds(mode, selectedModel, requestedSeconds)
    : requestedSeconds ?? undefined;
  return getRemixCreditActionKey(mode, seconds ?? undefined);
}

/**
 * Credit action key for a project video remix: fixed tiers by duration
 * (5 / 10 / 15 / 20 / 25 / 30 s) for each resolution — 18 superadmin-editable
 * rows. A length outside the tiers is refused, never priced as a shorter one.
 */
export function remixVideoActionKey(resolution: string, duration: number): string {
  const res = ["480p", "720p", "1080p"].includes(resolution) ? resolution : "720p";
  if (![5, 10, 15, 20, 25, 30].includes(duration)) throw new Error(`No video price tier for ${duration} seconds.`);
  const secs = duration;
  return `remix_project_video_${res}_${secs}s`;
}

/**
 * Credit action key for any project remix output. Budget and Standard have
 * their own rows (key + "_budget" / "_standard"), so superadmin prices each
 * quality separately; Premium (unset) keeps the original rows.
 */
export function remixOutputActionKey(output: { type: string; resolution?: string; duration?: number; quality?: string }): string {
  if (output.type === "audio") return "remix_project_audio";
  const base = output.type === "video"
    ? remixVideoActionKey(output.resolution ?? "720p", output.duration ?? 5)
    : remixImageActionKey(output.resolution);
  return output.quality === "budget" || output.quality === "standard" ? `${base}_${output.quality}` : base;
}
