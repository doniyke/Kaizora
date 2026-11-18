// The public pricing page lists what credits cost. The Remix Studio has a price
// row for every quality × resolution × length, so the page shows them as a few
// plain lines (per second, per picture) instead of every row. Pure.

export interface PricingRow {
  id: string;
  /** Small grey line under the title. */
  action: string;
  credits: number | string;
  /** Title. */
  note: string;
  icon: string;
}

type CostRow = { id?: string; action: string; credits: number; note: string; icon: string };

const RESOLUTIONS = ["480p", "720p", "1080p"] as const;
const TIERS = [
  { label: "Premium", suffix: "" },
  { label: "Standard", suffix: "_standard" },
  { label: "Budget", suffix: "_budget" },
] as const;

/**
 * What Budget can make (Wan, Charles 2026-11-13/15). Its price rows are keyed 480p from when
 * Budget was Seedance at 480p, but Wan makes 720p, so the page states its limits instead.
 */
export const BUDGET_VIDEO_LIMITS = "up to 720p and 15 s · clip edits up to 10 s, one person or product";

const tidy = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Decision Layer and other rows as they are; every Remix row folded into a short Remix Studio list. */
export function pricingPageRows(costs: CostRow[]): PricingRow[] {
  const byAction = new Map(costs.map((c) => [c.action, Number(c.credits)]));
  const priced = (action: string) => {
    const credits = byAction.get(action);
    return typeof credits === "number" && credits > 0 ? credits : null;
  };

  const rows: PricingRow[] = costs
    .filter((c) => !c.action.startsWith("remix_"))
    .map((c, i) => ({ id: c.id || `cost-${i}`, action: c.action, credits: c.credits, note: c.note, icon: c.icon }));

  for (const tier of TIERS) {
    const perSecond = RESOLUTIONS.map((res) => {
      const five = priced(`remix_project_video_${res}_5s${tier.suffix}`);
      return five === null ? null : { res, credits: five / 5 };
    }).filter((v): v is { res: (typeof RESOLUTIONS)[number]; credits: number } => v !== null);
    if (perSecond.length) {
      rows.push({
        id: `remix-video-${tier.label}`,
        note: `Remix Studio — Video, ${tier.label}`,
        action: tier.label === "Budget" ? `per second · ${BUDGET_VIDEO_LIMITS}` : `per second · ${perSecond.map((p) => p.res).join(" / ")}`,
        credits: perSecond.map((p) => tidy(p.credits)).join(" / "),
        icon: "Video",
      });
    }
  }

  // Reference videos sent with a new video are billed by the model too (referenceVideoPricing.ts).
  const perReferenceSecond = TIERS.map((tier) => ({ label: tier.label, credits: priced(`remix_reference_video_second${tier.suffix}`) }))
    .filter((t): t is { label: (typeof TIERS)[number]["label"]; credits: number } => t.credits !== null);
  if (perReferenceSecond.length) {
    rows.push({
      id: "remix-reference-video",
      note: "Remix Studio — Reference videos (new videos)",
      action: `per second of reference video sent · ${perReferenceSecond.map((t) => t.label).join(" / ")}`,
      credits: perReferenceSecond.map((t) => tidy(t.credits)).join(" / "),
      icon: "Video",
    });
  }

  for (const tier of TIERS) {
    const base = priced(`remix_image_2k${tier.suffix}`) ?? priced(`remix_image${tier.suffix}`);
    if (base === null) continue;
    const fourK = priced(`remix_image_4k${tier.suffix}`);
    rows.push({
      id: `remix-image-${tier.label}`,
      note: `Remix Studio — Image, ${tier.label}`,
      action: `per picture${fourK !== null && fourK !== base ? ` · 4K: ${tidy(fourK)}` : ""}`,
      credits: tidy(base),
      icon: "Image",
    });
  }

  const audio = priced("remix_project_audio");
  if (audio !== null) {
    rows.push({ id: "remix-audio", note: "Remix Studio — Audio", action: "per track", credits: tidy(audio), icon: "Music" });
  }

  // The studio's tools, each once it has a price (they were free until 2026-11-15; marginRules.ts).
  for (const [action, note, unit, icon] of TOOL_ROWS) {
    const credits = priced(action);
    if (credits !== null) rows.push({ id: `remix-tool-${action}`, note: `Remix Studio — ${note}`, action: unit, credits: tidy(credits), icon });
  }
  return rows;
}

const TOOL_ROWS: ReadonlyArray<readonly [action: string, note: string, unit: string, icon: string]> = [
  ["remix_project_stems", "Stems", "per split", "Music"],
  ["remix_project_captions", "Captions", "per video", "Video"],
  ["remix_project_voice_cleanup", "Voice cleanup", "per file, up to 6 min", "Music"],
  ["remix_project_sfx_separation", "Sound separation", "per file, up to 6 min", "Music"],
  ["remix_project_dubbing", "Dubbing", "per started minute", "Music"],
  ["remix_project_lipsync", "Lip sync fix", "per second of video", "Video"],
  ["remix_project_narration", "Narration", "per script, up to 5,000 characters", "Music"],
  ["remix_project_upscale_video_standard", "Upscale video, Standard", "per 5 s of video", "Video"],
  ["remix_project_upscale_video_premium", "Upscale video, Premium", "per 5 s of video", "Video"],
  ["remix_project_upscale_image", "Upscale picture", "per picture", "Image"],
  ["remix_project_agent_chat", "Agent message", "per message", "Zap"],
];
