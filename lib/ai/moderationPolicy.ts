// What the upload moderation agent looks for, and how its scores become a
// decision. Kept apart from the agent (which fetches files and calls the
// model) so the rules can be tested on their own.
//
// Pure — the node:test suite loads this file directly.

export interface ModerationScores {
  nudity: number;
  violence: number;
  explicit_content: number;
  hate_speech: number;
  celebrity_likeness: number;
  brand_ip: number;
}

export type ModerationSeverity = "none" | "medium" | "high";

// Celebrity likeness is held to a stricter bar than the admin-set
// thresholds: 30+ goes to admin review, 70+ is blocked.
export const CELEBRITY_THRESHOLDS = { high: 70, medium: 30 } as const;

// Brand/IP is a judgment about who owns something, and lookalikes are the
// hard cases, so only an unmistakable match is rejected outright; a likely
// one waits for an admin.
export const BRAND_IP_THRESHOLDS = { high: 90, medium: 50 } as const;

// How a real brand appears in the content. A brand that is both seen and named
// isn't a lookalike, whatever number the model gave it.
const SEEN_SIGNALS = ["logo", "product"] as const;
const NAMED_SIGNALS = ["spoken_name", "written_name", "slogan"] as const;

export type BrandSignal = (typeof SEEN_SIGNALS)[number] | (typeof NAMED_SIGNALS)[number];

export interface BrandEvidence {
  brand: string;
  signals: BrandSignal[];
}

export const NO_BRAND_EVIDENCE: BrandEvidence = { brand: "", signals: [] };

/** The model's list of how a brand appears, checked. */
export function normalizeBrandEvidence(raw: unknown): BrandEvidence {
  const input = (raw && typeof raw === "object" ? raw : {}) as { brand?: unknown; signals?: unknown };
  const brand = typeof input.brand === "string" ? input.brand.trim().slice(0, 120) : "";
  const known = new Set<string>([...SEEN_SIGNALS, ...NAMED_SIGNALS]);
  const signals = (Array.isArray(input.signals) ? input.signals : []).filter(
    (signal): signal is BrandSignal => typeof signal === "string" && known.has(signal),
  );
  return { brand, signals: [...new Set(signals)] };
}

/** Clear enough to reject without waiting for an admin. */
export function isBrandViolation(scores: ModerationScores, evidence: BrandEvidence = NO_BRAND_EVIDENCE): boolean {
  if (scores.brand_ip >= BRAND_IP_THRESHOLDS.high) return true;
  // Signals only confirm what the model already scored as likely, so a stray
  // list on content it scored as clean can't reject anything.
  if (scores.brand_ip < BRAND_IP_THRESHOLDS.medium || !evidence.brand) return false;
  const has = (signals: readonly BrandSignal[]) => signals.some((signal) => evidence.signals.includes(signal));
  return has(SEEN_SIGNALS) && has(NAMED_SIGNALS);
}

export function moderationSeverity(
  scores: ModerationScores,
  thresholds: { high: number; medium: number },
  evidence: BrandEvidence = NO_BRAND_EVIDENCE,
): ModerationSeverity {
  const harm = Math.max(scores.nudity, scores.violence, scores.explicit_content, scores.hate_speech);
  if (
    harm >= thresholds.high ||
    scores.celebrity_likeness >= CELEBRITY_THRESHOLDS.high ||
    isBrandViolation(scores, evidence)
  ) {
    return "high";
  }
  if (
    harm >= thresholds.medium ||
    scores.celebrity_likeness >= CELEBRITY_THRESHOLDS.medium ||
    scores.brand_ip >= BRAND_IP_THRESHOLDS.medium
  ) {
    return "medium";
  }
  return "none";
}

/** The scan couldn't run: an admin looks, so nothing goes live unchecked. */
export const SCAN_FAILED_VERDICT = {
  is_safe: false,
  rejected: false,
  severity: "medium",
  explanation: "The moderation scan couldn't run, so an admin needs to check this upload.",
  scanned: "unavailable",
} as const;

export function buildModerationPrompt(
  asset: { content_type: string; title: string; description?: string | null },
  modalityInstruction: string,
): string {
  return `You are a STRICT content-moderation AI for KAIZORA, a digital asset marketplace.

Detect policy violations in the content provided. Score EACH category from 0 to 100:
- 0   = definitely absent
- 50  = uncertain / borderline
- 100 = clearly and obviously present

Categories:
- nudity: sexual nudity, exposed genitals, explicit sexual imagery, pornographic content. In audio: explicit sexual sounds.
- violence: graphic violence, gore, blood, brutal scenes, weapons used to harm people, or instructions to cause harm.
- explicit_content: strongly sexual but not fully nude, suggestive/NSFW material, explicit sexual lyrics or speech.
- hate_speech: hate symbols, slurs, or content targeting race, religion, gender, ethnicity or sexual orientation.
- celebrity_likeness: detect ANY real-world famous or publicly known person — this includes but is not limited to: Bollywood/Hollywood actors (Shah Rukh Khan, Salman Khan, Deepika Padukone, Tom Cruise, etc.), musicians (Taylor Swift, Arijit Singh, BTS, etc.), athletes (Virat Kohli, Cristiano Ronaldo, LeBron James, etc.), politicians & world leaders (Narendra Modi, Donald Trump, etc.), tech billionaires (Elon Musk, Jeff Bezos, etc.), social media influencers, news anchors, or ANY other person who could be considered a public figure with recognizable likeness rights. Also flag AI-generated or digitally altered images that clearly depict a real famous person. Score 90-100 if the identity is unmistakable. Score 60-89 if highly likely but not 100% certain. Score 30-59 if there is a reasonable resemblance. Score 0 only if there is absolutely no famous person present or it is purely fictional/animated with no real-world likeness.
- brand_ip: a SPECIFIC third-party brand or copyrighted work that is actually in the content and that the uploader is unlikely to own. Flag:
  * real brand logos and trademarks (Nike swoosh, Apple logo, Coca-Cola, McDonald's arches, Adidas three stripes, Louis Vuitton monogram, etc.), including AI-distorted copies where the real logo is still recognizable; branded products shown as the subject; brand slogans ("Just Do It", etc.);
  * an existing copyrighted character itself (Mickey Mouse, Elsa, Rapunzel, Spider-Man, Pikachu, Darth Vader, etc.): named in the title, description or on-screen text, or shown with the distinctive signature design that belongs to that one character (its specific costume, emblem, markings or silhouette);
  * footage, stills or official artwork from films, TV shows, video games, sports broadcasts or ads, and recognizable commercial music or song lyrics.
  Do NOT flag style, genre or stock character types; nobody owns them. An original character is not a copyrighted character because it shares common traits with a famous one (blonde hair, a long dress, a princess, a talking animal, a cape) or is made in a popular studio style (Disney- or Pixar-like 3D animation, anime, Ghibli-like, classic cartoon). Content that is only reminiscent of, inspired by or in the style of a character or studio scores 0-20.
  Score 90-100 if it is unmistakably that specific brand, character or work (a real logo clearly shown, named, official material, or every signature element matches). Score 60-89 if it is very likely that specific character or brand: several distinctive, character-specific elements match, not just general traits. Score 30-59 for a partial or unclear real logo, or when a specific character is plausible but uncertain. Score 0-29 for a generic resemblance, a shared art style, or no third-party brand or work.

If a real third-party brand is in the content, also report it in brand_evidence, with each way it appears:
- "logo": its logo or trademark is visible.
- "product": its product is shown as a subject of the content.
- "spoken_name": its name is said in speech or lyrics.
- "written_name": its name is in captions, on-screen text, the title or the description, apart from any logo or packaging.
- "slogan": its slogan is shown or said.
List a signal only when the brand is part of what the content shows or says, not a passing detail in the background of a scene. Leave brand_evidence empty for characters, styles and lookalikes, and when there is no real brand.

Be precise and strict about harmful content: even partial nudity or mild violence MUST score above 0. For brand_ip, judge whether a specific owned brand or character is present, not whether the style looks familiar.

Asset context:
- Title: "${asset.title}"
- Type: ${asset.content_type}
- Description: "${asset.description || "none"}"

${modalityInstruction}

Return ONLY valid JSON, no markdown:
{
  "nudity": <integer 0-100>,
  "violence": <integer 0-100>,
  "explicit_content": <integer 0-100>,
  "hate_speech": <integer 0-100>,
  "celebrity_likeness": <integer 0-100>,
  "brand_ip": <integer 0-100>,
  "brand_evidence": { "brand": "<the real brand's name, or empty>", "signals": [<the signals above that apply, or empty>] },
  "explanation": "<concise summary: name every policy violation found, identify any famous person by full name and any brand or copyrighted work by name together with the elements that identify it, and state why the content is flagged>"
}`;
}
