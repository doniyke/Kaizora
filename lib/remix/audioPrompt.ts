// Turns an audio blueprint + the source track's DNA into ACE-Step
// audio-to-audio inputs. Pure, so exactly what is sent is testable.

import type { Blueprint } from "./blueprintRules.ts";
import { aceStepEditMode } from "./modelCatalog.ts";
import { sameLyricWords, type MusicDirection } from "./promptDirectorRules.ts";

export type AudioSourceDna = {
  measured?: { tempo_bpm?: number | null; key?: string | null } | null;
  genre?: string;
  mood?: string;
  instruments?: string[];
  style_tags?: string[];
  lyrics?: string;
  vocals?: { present?: boolean; description?: string };
  production?: string;
} | null;

/** Production-quality tags: the model follows descriptive tags, so the bar is asked for explicitly. */
export const QUALITY_TAGS = "high quality, professional studio mix, clear and balanced, rich detail";

export type AceStepInput = {
  edit_mode: "remix" | "lyrics";
  original_tags: string;
  original_lyrics: string;
  tags: string;
  lyrics: string;
};

const MAX_TAGS = 400;

function joinTags(parts: Array<string | undefined | null>): string {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of parts) {
    for (const raw of (part || "").split(",")) {
      const tag = raw.trim().toLowerCase();
      if (tag && !seen.has(tag)) {
        seen.add(tag);
        tags.push(tag);
      }
    }
  }
  return tags.join(", ").slice(0, MAX_TAGS);
}

/** Measured tempo and key as tags, e.g. "92 bpm, a minor" (first of a relative pair). */
export function measuredTags(dna: AudioSourceDna): string[] {
  const m = dna?.measured;
  return [m?.tempo_bpm ? `${m.tempo_bpm} bpm` : "", m?.key ? m.key.split(" / ")[0] : ""].filter(Boolean);
}

/** Tags describing the source track (ACE-Step requires them). */
export function originalTagsFor(dna: AudioSourceDna): string {
  return (
    joinTags([...(dna?.style_tags ?? []), dna?.genre, dna?.mood, ...(dna?.instruments ?? []), ...measuredTags(dna)]) || "music"
  );
}

/**
 * `direction` is the music director's brief (promptDirector.ts). Its tags lead;
 * the creator's requested changes, a kept voice, the measured tempo/key and
 * the quality tags are always added by this function, never left to it.
 */
export function buildAceStepInput(blueprint: Blueprint, sourceDna: AudioSourceDna, direction: MusicDirection | null = null): AceStepInput {
  const change = blueprint.modify as Record<string, string | undefined>;
  const originalTags = originalTagsFor(sourceDna);
  const originalLyrics = sourceDna?.lyrics ?? "";

  // New style: what the creator asked to change or add, plus their direction.
  const styleChanges = joinTags([change.genre, change.instruments, change.mood, change.tempo, ...blueprint.create]);
  // A kept voice is described in the tags too, so a new style doesn't swap the singer's character.
  const keptVoice =
    "vocals" in (blueprint.preserve || {}) && sourceDna?.vocals?.present && sourceDna.vocals.description
      ? sourceDna.vocals.description
      : "";
  // Keep the measured key, and the tempo unless the creator asked for a new one.
  const [tempoTag, keyTag] = [sourceDna?.measured?.tempo_bpm ? measuredTags(sourceDna)[0] : "", measuredTags(sourceDna).find((t) => !t.endsWith(" bpm"))];
  const required = joinTags([
    styleChanges || (direction ? "" : originalTags),
    keptVoice,
    change.tempo ? "" : tempoTag,
    keyTag,
    blueprint.instruction ? blueprint.instruction.slice(0, 120) : "",
    QUALITY_TAGS,
  ]);
  // The brief's tags lead, in the room the required tags leave (never cutting them).
  const room = MAX_TAGS - required.length - 2;
  const briefTags: string[] = [];
  for (const tag of direction?.tags ?? []) {
    if ([...briefTags, tag].join(", ").length > room) break;
    briefTags.push(tag);
  }
  const tags = joinTags([...briefTags, required]);

  // Lyrics: new ones when changed; otherwise the source's (instrumental stays instrumental).
  // The director may only add section markers to the creator's own new lyrics.
  const newLyrics = change.lyrics?.trim();
  const marked = newLyrics && direction?.lyrics_markup && sameLyricWords(direction.lyrics_markup, newLyrics) ? direction.lyrics_markup : null;
  const lyrics = marked || newLyrics || originalLyrics || "[inst]";

  return {
    edit_mode: aceStepEditMode(change),
    original_tags: originalTags,
    original_lyrics: originalLyrics,
    tags: tags || originalTags,
    lyrics,
  };
}
