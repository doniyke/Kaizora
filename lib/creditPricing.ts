export const CREDIT_COST_FALLBACKS: Record<string, number> = {
  decision_layer_image: 10,
  decision_layer_video: 16,
  decision_layer_text: 6,
  decision_layer_audio: 10,
  remix_image: 20,
  // Project remixes by output resolution; superadmin edits these rows.
  remix_image_2k: 20,
  remix_image_4k: 40,
  // Project video remixes: fixed tiers by duration, per resolution (superadmin edits these).
  remix_project_video_480p_5s: 20,
  remix_project_video_480p_10s: 35,
  remix_project_video_480p_15s: 50,
  remix_project_video_720p_5s: 30,
  remix_project_video_720p_10s: 50,
  remix_project_video_720p_15s: 70,
  remix_project_video_1080p_5s: 60,
  remix_project_video_1080p_10s: 100,
  remix_project_video_1080p_15s: 140,
  // A second of reference video sent with a new video (fal bills it as well as the video made;
  // lib/remix/referenceVideoPricing.ts). About 2× fal's input price at the cheapest credits:
  // Wan and Kling $0.094–0.10 per second, Seedance 2.5 $0.28. Superadmin edits these rows.
  remix_reference_video_second: 6,
  remix_reference_video_second_standard: 2,
  remix_reference_video_second_budget: 2,
  // Project audio remixes: one flat price (superadmin edits it).
  remix_project_audio: 10,
  // Stems and upscaling have NO built-in price: they are free until the superadmin
  // sets one in Credits & Usage (rows remix_project_stems, remix_project_upscale_*,
  // remix_project_captions, remix_project_voice_cleanup, remix_project_sfx_separation,
  // remix_project_dubbing, remix_project_narration, remix_project_agent_chat).
  remix_audio: 24,
  remix_video_5s: 30,
  remix_video_10s: 50,
};

export function getFallbackCreditCost(
  action: string | null | undefined,
): number | null {
  if (!action) return null;
  return CREDIT_COST_FALLBACKS[action] ?? null;
}

export function getRemixCreditActionKey(
  mode: string,
  durationSeconds?: number,
): string {
  if (["video", "vid2vid"].includes(mode)) {
    return durationSeconds === 10 ? "remix_video_10s" : "remix_video_5s";
  }
  if (["audio", "aud2aud"].includes(mode)) return "remix_audio";
  return "remix_image";
}
