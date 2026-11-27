import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { AI_MODELS } from "@/lib/ai/modelTiers";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import type { Blueprint, KeepElement } from "@/lib/remix/blueprintRules";
import { KEEP_PHRASES, referenceLabel, sourceImageFor, type PromptReference } from "@/lib/remix/promptBuilder";
import {
  buildDirectorPrompt,
  buildMusicDirectorPrompt,
  directorEnabled,
  parseDirection,
  parseMusicDirection,
  type Direction,
  type MusicDirection,
} from "@/lib/remix/promptDirectorRules";

// The admin's Pro model (Superadmin → AI Models; Charles 2026-11-27: "Update to follow the admin settings"):
// reads images, video and audio, structured JSON. It was fixed on Gemini 4 Argon.
const DIRECTOR_MODEL = AI_MODELS.pro;
const DIRECTOR_TIMEOUT_MS = 40_000; // briefs take 13–18 s

// One brief per job and output kind: automatic retries reuse it (same scene,
// only the weak elements are stressed), and it is only paid for once.
const briefs = new WeakMap<Blueprint, Map<string, Promise<Direction | null>>>();

/**
 * The creative brief for a generation, or null when the director is off,
 * unavailable or returns something unusable. Never throws: generation then
 * uses the plain prompt, which still carries every rule.
 */
export function directPrompt(blueprint: Blueprint, references: PromptReference[], target: "image" | "video"): Promise<Direction | null> {
  if (!directorEnabled(process.env)) return Promise.resolve(null);
  let byTarget = briefs.get(blueprint);
  if (!byTarget) briefs.set(blueprint, (byTarget = new Map()));
  const cached = byTarget.get(target);
  if (cached) return cached;
  const pending = runDirector(blueprint, references, target);
  byTarget.set(target, pending);
  return pending;
}

async function runDirector(blueprint: Blueprint, references: PromptReference[], target: "image" | "video"): Promise<Direction | null> {
  const refs = [...references].sort((a, b) => a.position - b.position);
  const label = (i: number) => referenceLabel(refs, i, target);
  const prompt = buildDirectorPrompt({
    target,
    blueprint,
    references: refs.map((r, i) => ({ label: label(i), role: r.role, media: r.media ?? "image", dna: r.dna })),
    keepPhrases: (Object.keys(blueprint.preserve) as KeepElement[])
      .filter((e) => e in KEEP_PHRASES)
      .map((element) => ({ element, phrase: KEEP_PHRASES[element], from: label(sourceImageFor(element, refs) - 1) })),
  });
  return ask(prompt, parseDirection, "remix_prompt_director");
}

const musicBriefs = new WeakMap<Blueprint, Promise<MusicDirection | null>>();

/** The music brief (style tags, lyric sections) for an audio remix, or null. Never throws. */
export function directMusic(blueprint: Blueprint, sourceDna: unknown): Promise<MusicDirection | null> {
  if (!directorEnabled(process.env)) return Promise.resolve(null);
  const cached = musicBriefs.get(blueprint);
  if (cached) return cached;
  const pending = ask(buildMusicDirectorPrompt({ blueprint, sourceDna }), parseMusicDirection, "remix_music_director");
  musicBriefs.set(blueprint, pending);
  return pending;
}

async function ask<T>(prompt: string, parse: (raw: unknown) => T | null, feature: string): Promise<T | null> {
  try {
    const model = getGoogleAiClient().getGenerativeModel({ model: DIRECTOR_MODEL });
    const result = await Promise.race([
      model.generateContent({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        // The model thinks before answering and that counts toward this limit; 2,000 cut answers off.
        generationConfig: { temperature: 0.6, maxOutputTokens: 8192, responseMimeType: "application/json" },
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("director timed out")), DIRECTOR_TIMEOUT_MS)),
    ]);
    logGeminiUsage(result, { feature, model: DIRECTOR_MODEL });
    return parse(result.response.text());
  } catch (error) {
    console.warn("[remix/director] brief unavailable, using the plain prompt", { feature, message: (error as Error).message?.slice(0, 200) });
    return null;
  }
}
