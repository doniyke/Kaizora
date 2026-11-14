// The creator's prompt history (table remix_prompt_history; rules in promptHistoryRules.ts).
// Recording is best-effort: it never blocks or fails a request. Before the migration has run,
// nothing is recorded and the list is empty.

import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { ProjectError, assertUuid } from "@/lib/remix/projects";
import { PROMPT_HISTORY_LIMIT, cleanLabel, cleanPrompt, promptKey, promptLabel } from "@/lib/remix/promptHistoryRules";

const TABLE = "remix_prompt_history";

export type PromptHistoryItem = {
  id: string;
  label: string;
  prompt: string;
  source: "agent" | "manual";
  use_count: number;
  project_id: string | null;
  last_used_at: string;
};

const hashOf = (prompt: string) => createHash("sha256").update(promptKey(prompt)).digest("hex");

/** Keeps a prompt the creator used (or counts it again, in the project it was used in last). */
export async function recordPrompt(ownerId: string, projectId: string | null, text: unknown, source: "agent" | "manual"): Promise<void> {
  const prompt = cleanPrompt(text);
  if (!prompt) return;
  try {
    const hash = hashOf(prompt);
    const now = new Date().toISOString();
    const { data: existing, error } = await supabaseAdmin
      .from(TABLE)
      .select("id, use_count")
      .eq("owner_id", ownerId)
      .eq("prompt_hash", hash)
      .maybeSingle();
    if (error) return; // no table yet
    if (existing) {
      await supabaseAdmin
        .from(TABLE)
        .update({ use_count: (existing.use_count as number) + 1, last_used_at: now, project_id: projectId, prompt })
        .eq("id", existing.id);
      return;
    }
    const { error: insertError } = await supabaseAdmin
      .from(TABLE)
      .insert({ owner_id: ownerId, project_id: projectId, prompt, prompt_hash: hash, label: promptLabel(prompt), source });
    // The same prompt sent twice at once: the other request kept it.
    if (insertError && insertError.code !== "23505") console.warn("[remix/prompts] not recorded", insertError.message);
  } catch {
    // History is optional.
  }
}

/** The creator's prompts, most recently used first; `query` matches the label or the prompt. */
export async function listPrompts(ownerId: string, query?: string | null): Promise<{ available: boolean; prompts: PromptHistoryItem[] }> {
  let q = supabaseAdmin
    .from(TABLE)
    .select("id, label, prompt, source, use_count, project_id, last_used_at")
    .eq("owner_id", ownerId)
    .order("last_used_at", { ascending: false })
    .limit(PROMPT_HISTORY_LIMIT);
  const term = (query ?? "").replace(/[%_,()]/g, " ").trim().slice(0, 80);
  if (term) q = q.or(`label.ilike.%${term}%,prompt.ilike.%${term}%`);
  const { data, error } = await q;
  if (error) return { available: false, prompts: [] };
  return { available: true, prompts: (data ?? []) as PromptHistoryItem[] };
}

export async function renamePrompt(ownerId: string, id: string, label: unknown): Promise<PromptHistoryItem> {
  const clean = cleanLabel(label);
  if (!clean) throw new ProjectError(400, "Give the prompt a name.");
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update({ label: clean, label_edited: true })
    .eq("id", assertUuid(id, "prompt id"))
    .eq("owner_id", ownerId)
    .select("id, label, prompt, source, use_count, project_id, last_used_at")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ProjectError(404, "Prompt not found.");
  return data as PromptHistoryItem;
}

export async function deletePrompt(ownerId: string, id: string): Promise<void> {
  const { error } = await supabaseAdmin.from(TABLE).delete().eq("id", assertUuid(id, "prompt id")).eq("owner_id", ownerId);
  if (error) throw new Error(error.message);
}
