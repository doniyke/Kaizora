// Prompt history (Charles 2026-11-14: "some type of prompt history where the prompts get a short
// label and we can revisit them"). What is kept, how it is named and matched. Pure.

import { MAX_MESSAGE_CHARS } from "./agentChatRules.ts";
import { autoVersionLabel } from "./versionLabel.ts";

export const PROMPT_HISTORY_LIMIT = 50;
export const PROMPT_LABEL_MAX = 80;
/** Prompts the studio sends by itself are not the creator's: never kept. */
const NOT_THE_CREATORS = [/^Fix this following the Decision Layer plan\.?$/i];

/** The prompt as it is kept (trimmed, within the box's limit), or null when there is nothing to keep. */
export function cleanPrompt(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const prompt = text.trim().slice(0, MAX_MESSAGE_CHARS);
  if (prompt.length < 3 || NOT_THE_CREATORS.some((re) => re.test(prompt))) return null;
  return prompt;
}

/** What makes two prompts the same: spaces and letter case don't count. */
export function promptKey(prompt: string): string {
  return prompt.replace(/\s+/g, " ").trim().toLowerCase();
}

/** The short name shown in the list: the prompt's first sentence (the same rule that names versions). */
export function promptLabel(prompt: string): string {
  return (autoVersionLabel(prompt) ?? prompt.replace(/\s+/g, " ").trim().slice(0, 48)).slice(0, PROMPT_LABEL_MAX) || "Prompt";
}

/** A name the creator typed, or null when it can't be used. */
export function cleanLabel(label: unknown): string | null {
  if (typeof label !== "string") return null;
  const clean = label.replace(/\s+/g, " ").trim().slice(0, PROMPT_LABEL_MAX);
  return clean.length ? clean : null;
}
