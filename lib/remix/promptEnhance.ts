// Enhance (promptEnhanceRules.ts): the agent rewrites the creator's idea into a
// production-ready prompt from its playbook, this ad's elements (pictures attached)
// and its memory of this creator. Charged like one agent message; refunded on failure.
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import { getActionCost, refundCreditReservation, reserveCredits, settleCreditReservation } from "@/lib/credits";
import { ProjectError, loadProject } from "@/lib/remix/projects";
import { recentMemory } from "@/lib/remix/agentMemory";
import { playbook, smallImage } from "@/lib/remix/agentContext";
import { AGENT_CHAT_ACTION_KEY, MAX_REFERENCE_IMAGES, buildProjectContext, type ContextReference } from "@/lib/remix/agentChatRules";
import { STUDIO_AGENT_MODEL } from "@/lib/remix/studioAgentRules";
import { modelReferences } from "@/lib/remix/sheetRules";
import { buildEnhanceInstruction, enhanceSchema, parseEnhanced } from "@/lib/remix/promptEnhanceRules";

type Part = { text: string } | { inlineData: { mimeType: string; data: string } };
type Row = { id: string; role: string; position: number; media_type: string; storage_bucket: string; storage_path: string; dna_status?: string | null; dna?: unknown };

export async function enhancePrompt(userId: string, projectId: string, raw: unknown): Promise<{ kind: string; prompt: string; learnedFrom: number; charged: number }> {
  const parsed = enhanceSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ProjectError(400, "Write your idea (up to 4,000 characters).");
  const { project, references } = await loadProject(userId, projectId);

  // The elements as the model will get them (a sheet in place of its angles), pictures attached.
  const parts: Part[] = [];
  const contextRefs: ContextReference[] = [];
  let attached = 0;
  for (const r of modelReferences(references as Row[])) {
    let seen = false;
    if (r.media_type === "image" && attached < MAX_REFERENCE_IMAGES) {
      const img = await smallImage(r.storage_bucket, r.storage_path);
      if (img) {
        const dna = (r.dna ?? null) as { name?: string; sheet?: boolean } | null;
        const name = (dna?.name ?? "").trim().replace(/"/g, "'");
        parts.push(
          { text: `Image ${r.position + 1} (reference #${r.position + 1}, role ${r.role}${name ? `, named "${name}"` : ", unnamed"}${dna?.sheet ? ", its sheet: every view of it" : ""}):` },
          { inlineData: { mimeType: "image/jpeg", data: img.toString("base64") } },
        );
        attached += 1;
        seen = true;
      }
    }
    contextRefs.push({ position: r.position, role: r.role, media_type: r.media_type, dna_status: r.dna_status ?? null, dna: (r.dna ?? null) as never, attached: seen });
  }
  parts.push({ text: buildProjectContext(project.title ?? "Untitled", contextRefs, null, project.initial_plan ?? null) });
  const memory = await recentMemory(userId);
  if (memory) parts.push({ text: memory });
  parts.push({ text: buildEnhanceInstruction(parsed.data) });

  const cost = await getActionCost(AGENT_CHAT_ACTION_KEY);
  const reservation = await reserveCredits(userId, AGENT_CHAT_ACTION_KEY, cost, "Remix prompt enhance");
  if (!reservation.success) throw new ProjectError(402, reservation.error);
  try {
    const model = getGoogleAiClient().getGenerativeModel({
      model: STUDIO_AGENT_MODEL,
      systemInstruction: `You are the Kaizora Agent's creative director. You write the prompts that the video and image models follow.${playbook() ? `\n\n# Playbook (agents/kaizora-agent.md)\n${playbook()}` : ""}`,
    });
    const result = await model.generateContent({ contents: [{ role: "user", parts }], generationConfig: { temperature: 0.6, responseMimeType: "application/json" } } as never);
    void logGeminiUsage(result, { feature: "remix_prompt_enhance", model: STUDIO_AGENT_MODEL });
    const out = parseEnhanced(result.response.text());
    if (!out) throw new Error("no usable prompt");
    await settleCreditReservation(reservation.reservationId);
    const learnedFrom = memory ? (memory.match(/^- /gm) ?? []).length : 0;
    return { ...out, learnedFrom, charged: reservation.reservationId ? cost : 0 };
  } catch (error) {
    await refundCreditReservation(reservation.reservationId, "remix prompt enhance failed");
    console.error("[remix/enhance] failed", error instanceof Error ? error.message : String(error));
    throw new ProjectError(502, `The prompt could not be written. Try again.${reservation.reservationId ? " Your credits were refunded." : ""}`);
  }
}
