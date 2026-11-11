// What to keep, suggested from the references' roles and analysis, so the
// creator doesn't tick it by hand. Only what the analysis supports is
// suggested (a face only when a person was found, a logo only when one was
// seen), so a suggestion never creates a blocking conflict. The creator can
// untick any suggestion. Pure.

import type { KeepElement } from "./blueprintRules.ts";

type Ref = {
  role: string;
  media_type: string;
  dna_status: string;
  dna?: { identity?: { face?: string }; text_and_logos?: string[] } | null;
};

export function suggestedKeeps(refs: readonly Ref[], output: "image" | "video" | "audio"): KeepElement[] {
  const out = new Set<KeepElement>();
  for (const r of refs) {
    if (r.dna_status !== "ready") continue;
    if (output === "audio") {
      if (r.media_type !== "audio") continue;
      if (r.role === "music") for (const k of ["melody", "song_structure"] as const) out.add(k);
      if (r.role === "voice") out.add("vocals");
      continue;
    }
    if (r.media_type === "audio") continue;
    const hasFace = Boolean(r.dna?.identity?.face && r.dna.identity.face.trim());
    if (r.role === "character" && hasFace) for (const k of ["character_identity", "face"] as const) out.add(k);
    if (r.role === "product") {
      out.add("product");
      if ((r.dna?.text_and_logos ?? []).length > 0) out.add("logo");
    }
    if (r.role === "clothing") out.add("clothing");
    if (r.role === "style") out.add("style");
    if (r.role === "environment") out.add("background");
  }
  return [...out];
}
