// Enhance (promptEnhanceRules.ts): the agent rewrites the creator's idea into a
// production-ready prompt from its playbook, this ad's elements (pictures attached)
// and its memory of this creator. Charged like one agent message; refunded on failure.
// Built to answer in a few seconds: everything is read at the same time, the fast
// model writes, the light model backs it up, and every call has a time limit.
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import { getActionCost, refundCreditReservation, reserveCredits, settleCreditReservation } from "@/lib/credits";
import { ProjectError, loadProjectElements } from "@/lib/remix/projects";
import { brandBriefFor } from "@/lib/enterprise/brandForAgents";
import { recentMemory } from "@/lib/remix/agentMemory";
import { playbook, smallImage } from "@/lib/remix/agentContext";
import { AGENT_CHAT_ACTION_KEY, MAX_REFERENCE_IMAGES, buildProjectContext, type ContextReference } from "@/lib/remix/agentChatRules";
import { modelReferences } from "@/lib/remix/sheetRules";
import { listSubjectNames } from "@/lib/remix/savedSubjects";
import { elementName, enhanceLibraryLine } from "@/lib/remix/libraryMatchRules";
import {
  ENHANCE_BACKUP,
  ENHANCE_BACKUP_AFTER_MS,
  ENHANCE_WRITER,
  buildEnhanceInstruction,
  enhanceSchema,
  enhancedLooksRight,
  firstUsable,
  parseEnhanced,
} from "@/lib/remix/promptEnhanceRules";

type Part = { text: string } | { inlineData: { mimeType: string; data: string } };
type Row = { id: string; role: string; position: number; media_type: string; storage_bucket: string; storage_path: string; dna_status?: string | null; dna?: unknown };
type Writer = { model: string; config: Record<string, unknown>; limitMs: number };

/** One model writes the prompt, within its time limit; throws when it is late or unusable. */
async function write(writer: Writer, system: string, parts: Part[]) {
  const started = Date.now();
  const model = getGoogleAiClient().getGenerativeModel({ model: writer.model, systemInstruction: system });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      model.generateContent(
        { contents: [{ role: "user", parts }], generationConfig: { temperature: 0.6, responseMimeType: "application/json", ...writer.config } } as never,
        { timeout: writer.limitMs } as never,
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${writer.model} took over ${writer.limitMs / 1000} s`)), writer.limitMs + 500);
      }),
    ]);
    void logGeminiUsage(result, { feature: "remix_prompt_enhance", model: writer.model });
    const out = parseEnhanced(result.response.text());
    if (!out) throw new Error(`${writer.model} gave no usable prompt`);
    console.log(`[remix/enhance] ${writer.model} wrote it in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    return out;
  } catch (error) {
    console.warn(`[remix/enhance] ${writer.model} failed after ${((Date.now() - started) / 1000).toFixed(1)} s:`, error instanceof Error ? error.message : String(error));
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function enhancePrompt(userId: string, projectId: string, raw: unknown): Promise<{ kind: string; prompt: string; learnedFrom: number; charged: number }> {
  const parsed = enhanceSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ProjectError(400, "Write your idea (up to 4,000 characters).");
  const [{ project, references }, memory, cost, library] = await Promise.all([
    loadProjectElements(userId, projectId),
    recentMemory(userId),
    getActionCost(AGENT_CHAT_ACTION_KEY),
    // The saved names, kept word for word in the brief so the studio pulls them in (libraryMatchRules.ts).
    listSubjectNames(userId).catch(() => []),
  ]);

  // The elements as the model will get them (a sheet in place of its angles); their pictures
  // are fetched together, while the credits are reserved.
  const refs = modelReferences(references as Row[]);
  const pictured = refs.filter((r) => r.media_type === "image").slice(0, MAX_REFERENCE_IMAGES);
  const pictures = Promise.all(pictured.map((r) => smallImage(r.storage_bucket, r.storage_path).catch(() => null)));
  const reservation = await reserveCredits(userId, AGENT_CHAT_ACTION_KEY, cost, "Remix prompt enhance");
  if (!reservation.success) throw new ProjectError(402, reservation.error);
  try {
    const images = await pictures;
    const parts: Part[] = [];
    const contextRefs: ContextReference[] = [];
    for (const r of refs) {
      const img = r.media_type === "image" ? images[pictured.indexOf(r)] ?? null : null;
      if (img) {
        const dna = (r.dna ?? null) as { name?: string; sheet?: boolean } | null;
        const name = (dna?.name ?? "").trim().replace(/"/g, "'");
        parts.push(
          { text: `Image ${r.position + 1} (reference #${r.position + 1}, role ${r.role}${name ? `, named "${name}"` : ", unnamed"}${dna?.sheet ? ", its sheet: every view of it" : ""}):` },
          { inlineData: { mimeType: "image/jpeg", data: img.toString("base64") } },
        );
      }
      contextRefs.push({ position: r.position, role: r.role, media_type: r.media_type, dna_status: r.dna_status ?? null, dna: (r.dna ?? null) as never, attached: Boolean(img) });
    }
    const libraryLine = enhanceLibraryLine(library, contextRefs.map((r) => elementName(r.dna)).filter((n): n is string => n !== null));
    parts.push({ text: buildProjectContext(project.title ?? "Untitled", contextRefs, null, project.initial_plan ?? null, libraryLine) });
    if (memory) parts.push({ text: memory });
    const brand = await brandBriefFor(userId, (project as { client_name?: string | null }).client_name);
    if (brand) parts.push({ text: brand });
    parts.push({ text: buildEnhanceInstruction(parsed.data) });

    const system = `You are the Kaizora Agent's creative director. You write the prompts that the video and image models follow.${playbook() ? `\n\n# Playbook (agents/kaizora-agent.md)\n${playbook()}` : ""}`;
    // The light model's brief is used when it meets the standard; when it does not (or is slow,
    // or fails) the fast model writes it. A brief below the standard is kept as a last resort.
    let rough: { kind: string; prompt: string } | null = null;
    const out = await firstUsable(
      async () => {
        const written = await write(ENHANCE_WRITER, system, parts);
        if (enhancedLooksRight(written.prompt, parsed.data.output?.type)) return written;
        rough = written;
        console.warn(`[remix/enhance] ${ENHANCE_WRITER.model}'s brief is below the standard: written again by ${ENHANCE_BACKUP.model}`);
        throw new Error("brief below the standard");
      },
      () => write(ENHANCE_BACKUP, system, parts),
      ENHANCE_BACKUP_AFTER_MS,
    ).catch((error) => {
      if (rough) return rough;
      throw error;
    });
    await settleCreditReservation(reservation.reservationId);
    const learnedFrom = memory ? (memory.match(/^- /gm) ?? []).length : 0;
    return { ...out, learnedFrom, charged: reservation.reservationId ? cost : 0 };
  } catch (error) {
    await refundCreditReservation(reservation.reservationId, "remix prompt enhance failed");
    console.error("[remix/enhance] failed", error instanceof Error ? error.message : String(error));
    throw new ProjectError(502, `The prompt could not be written. Try again.${reservation.reservationId ? " Your credits were refunded." : ""}`);
  }
}
