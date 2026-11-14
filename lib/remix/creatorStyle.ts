// What the Kaizora Agent has learned about each creator (table remix_creator_style; rules in
// creatorStyleRules.ts). Learning runs after the request it comes from and never blocks or fails
// it. Before the migration has run, nothing is learned and nothing is read.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import { AI_MODELS } from "@/lib/ai/modelTiers";
import { overallFidelity } from "@/lib/remix/checkRules";
import {
  addFeedback,
  buildStyleUpdatePrompt,
  cleanProfile,
  formatStyle,
  profileLines,
  removeCorrection,
  removeProfileLine,
  type FeedbackItem,
  type StyleEvidence,
} from "@/lib/remix/creatorStyleRules";

const TABLE = "remix_creator_style";
const LEARN_TIME_LIMIT_MS = 25_000;
const STYLE_MODEL = AI_MODELS.lite;

/** The creator's style profile and recent corrections, as the agent and Enhance read them ("" when none). */
export async function styleForAgent(ownerId: string): Promise<string> {
  try {
    const { data, error } = await supabaseAdmin.from(TABLE).select("profile, recent_feedback").eq("owner_id", ownerId).maybeSingle();
    if (error || !data) return "";
    return formatStyle(data.profile as string, data.recent_feedback);
  } catch {
    return "";
  }
}

async function rewriteProfile(ownerId: string, previous: string, evidence: StyleEvidence): Promise<string | null> {
  const model = getGoogleAiClient().getGenerativeModel({ model: STYLE_MODEL });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      model.generateContent({
        contents: [{ role: "user", parts: [{ text: buildStyleUpdatePrompt(previous, evidence) }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 900 },
      } as never),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("style update took too long")), LEARN_TIME_LIMIT_MS);
      }),
    ]);
    void logGeminiUsage(result, { feature: "remix_style_learning", model: STYLE_MODEL, userId: ownerId });
    return cleanProfile(result.response.text());
  } finally {
    clearTimeout(timer);
  }
}

async function learn(ownerId: string, evidence: StyleEvidence, feedback: FeedbackItem | null): Promise<void> {
  try {
    const { data, error } = await supabaseAdmin.from(TABLE).select("profile, recent_feedback, evidence_count").eq("owner_id", ownerId).maybeSingle();
    if (error) return; // no table yet
    const previous = (data?.profile as string | undefined) ?? "";
    const recent = feedback ? addFeedback(data?.recent_feedback, feedback) : ((data?.recent_feedback as unknown[]) ?? []);
    const count = (data?.evidence_count as number | undefined) ?? 0;
    // A correction counts at once: the agent sees it on the next message, even if the rewrite is slow or fails.
    if (feedback) {
      await supabaseAdmin
        .from(TABLE)
        .upsert({ owner_id: ownerId, profile: previous, recent_feedback: recent, evidence_count: count, updated_at: new Date().toISOString() }, { onConflict: "owner_id" });
    }
    const profile = await rewriteProfile(ownerId, previous, evidence).catch((e) => {
      console.warn("[remix/style] profile not rewritten:", e instanceof Error ? e.message : e);
      return null;
    });
    await supabaseAdmin
      .from(TABLE)
      .upsert(
        { owner_id: ownerId, profile: profile ?? previous, recent_feedback: recent, evidence_count: count + 1, updated_at: new Date().toISOString() },
        { onConflict: "owner_id" },
      );
  } catch (error) {
    console.warn("[remix/style] learning skipped:", error instanceof Error ? error.message : error);
  }
}

/** The brief and setup behind a version (only the creator's own). */
async function versionPlan(versionId: string, ownerId?: string) {
  const { data: version } = await supabaseAdmin
    .from("remix_versions")
    .select("owner_id, blueprint_id, validation")
    .eq("id", versionId)
    .maybeSingle();
  if (!version || (ownerId && version.owner_id !== ownerId)) return null;
  const { data: bp } = version.blueprint_id
    ? await supabaseAdmin.from("remix_blueprints").select("blueprint").eq("id", version.blueprint_id).maybeSingle()
    : { data: null };
  const plan = (bp?.blueprint ?? {}) as { instruction?: string; output?: { type?: string; aspectRatio?: string; duration?: number } };
  return { ownerId: version.owner_id as string, plan, validation: version.validation as Record<string, { score?: number; verdict?: string }> | null };
}

/** The creator selected a result and asked for a change: their words teach the agent what they meant. */
export async function learnFromCorrection(ownerId: string, versionId: string, said: string): Promise<void> {
  try {
    const found = await versionPlan(versionId, ownerId);
    const brief = found?.plan.instruction ?? "";
    const at = new Date().toISOString();
    await learn(ownerId, { kind: "correction", brief, said, at }, { brief, said, at });
  } catch {
    // Learning is optional.
  }
}

/** The creator kept a result: it matches their taste. */
export async function learnFromKept(versionId: string): Promise<void> {
  try {
    const found = await versionPlan(versionId);
    if (!found?.plan.instruction) return;
    const o = found.plan.output ?? {};
    const shape = [o.type, o.aspectRatio, o.type === "video" && o.duration ? `${o.duration}s` : null].filter(Boolean).join(" ");
    await learn(found.ownerId, { kind: "kept", brief: found.plan.instruction, shape, fidelity: overallFidelity(found.validation), at: new Date().toISOString() }, null);
  } catch {
    // Learning is optional.
  }
}

// ── The creator's own view: see it, remove a line or a correction, or forget everything ──

export type CreatorStyleView = {
  /** False before the migration has run (the panel says learning isn't switched on yet). */
  available: boolean;
  lines: string[];
  corrections: FeedbackItem[];
  evidence: number;
  updated_at: string | null;
};

export async function getStyle(ownerId: string): Promise<CreatorStyleView> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("profile, recent_feedback, evidence_count, updated_at")
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (error) return { available: false, lines: [], corrections: [], evidence: 0, updated_at: null };
  return {
    available: true,
    lines: profileLines(data?.profile as string | undefined),
    corrections: (Array.isArray(data?.recent_feedback) ? data.recent_feedback : []) as FeedbackItem[],
    evidence: (data?.evidence_count as number | undefined) ?? 0,
    updated_at: (data?.updated_at as string | undefined) ?? null,
  };
}

/** Removes one learned line or one correction; returns what is left. */
export async function editStyle(ownerId: string, edit: { removeLine?: unknown; removeCorrection?: unknown }): Promise<CreatorStyleView> {
  const { data, error } = await supabaseAdmin.from(TABLE).select("profile, recent_feedback").eq("owner_id", ownerId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return getStyle(ownerId);
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof edit.removeLine === "string") patch.profile = removeProfileLine(data.profile as string, edit.removeLine);
  const c = edit.removeCorrection as { at?: unknown; said?: unknown } | undefined;
  if (c && typeof c.at === "string" && typeof c.said === "string") patch.recent_feedback = removeCorrection(data.recent_feedback, { at: c.at, said: c.said });
  const { error: updateError } = await supabaseAdmin.from(TABLE).update(patch).eq("owner_id", ownerId);
  if (updateError) throw new Error(updateError.message);
  return getStyle(ownerId);
}

/** Forgets everything the agent learned about the creator (it starts again from their next correction or keep). */
export async function forgetStyle(ownerId: string): Promise<void> {
  const { error } = await supabaseAdmin.from(TABLE).delete().eq("owner_id", ownerId);
  if (error && !/does not exist|schema cache/i.test(error.message)) throw new Error(error.message);
}
