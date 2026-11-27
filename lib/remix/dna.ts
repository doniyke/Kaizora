import { supabaseAdmin } from "@/lib/supabaseServer";
import { THINKING_MODEL_MAX_OUTPUT_TOKENS } from "@/lib/ai/gemini";
import { AI_MODELS } from "@/lib/ai/modelTiers";
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import {
  AUDIO_DNA_PROMPT,
  IMAGE_DNA_PROMPT,
  VIDEO_DNA_PROMPT,
  parseAudioDna,
  parseImageDna,
  parseVideoDna,
  videoFramesDnaPrompt,
} from "@/lib/remix/dnaSchema";
import { decodeAudioPcm, extractVideoFrames } from "@/lib/remix/videoFrames";
import { MEASURE_MAX_SECONDS, MEASURE_SAMPLE_RATE, measureAudio } from "@/lib/remix/audioMeasure";
import { ProjectError, assertUuid } from "@/lib/remix/projects";
import { expectMedia } from "@/lib/remix/fileSniff";
import { autoRole } from "@/lib/remix/projectRules";

// The admin's Pro model (Superadmin → AI Models; Charles 2026-11-27: "Update to follow the admin settings"):
// reads images, video and audio, structured JSON. It was fixed on Gemini 4 Argon.
const DNA_MODEL = AI_MODELS.pro;
const MAX_REFERENCE_BYTES = 20 * 1024 * 1024;
// Gemini takes inline media up to ~20MB per request; larger clips are analysed from frames.
const MAX_INLINE_VIDEO_BYTES = 19 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const VIDEO_DNA_FRAMES = [0.06, 0.19, 0.31, 0.44, 0.56, 0.69, 0.81, 0.94];
// Gemini's names for the containers we accept.
const GEMINI_VIDEO_MIME: Record<string, string> = { "video/mp4": "video/mp4", "video/quicktime": "video/mov", "video/webm": "video/webm" };

/**
 * Analyses one image, audio or video reference into Reference DNA and stores it.
 * The file is read straight from Storage with the service role (no URL
 * fetching), so only files already attached to the project are analysed.
 */
export async function analyzeReference(userId: string, projectId: string, referenceId: string) {
  const { data: ref, error } = await supabaseAdmin
    .from("remix_references")
    .select("id, project_id, owner_id, storage_bucket, storage_path, media_type, duration_seconds, role")
    .eq("id", assertUuid(referenceId, "reference id"))
    .eq("project_id", assertUuid(projectId, "project id"))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!ref || ref.owner_id !== userId) throw new ProjectError(404, "Reference not found.");
  if (ref.media_type !== "image" && ref.media_type !== "audio" && ref.media_type !== "video") {
    throw new ProjectError(415, "This kind of reference can't be analysed.");
  }
  const isAudio = ref.media_type === "audio";

  await setStatus(ref.id, "analyzing", null);

  try {
    const { data: blob, error: downloadError } = await supabaseAdmin.storage
      .from(ref.storage_bucket)
      .download(ref.storage_path);
    if (downloadError || !blob) throw new Error("Reference file could not be read.");
    if (ref.media_type === "video") {
      const dna = await analyzeVideo(Buffer.from(await blob.arrayBuffer()), blob.size, ref.duration_seconds);
      return await storeDna(ref.id, dna);
    }
    if (blob.size > MAX_REFERENCE_BYTES) throw new Error("Reference is too large to analyse.");

    // The file's own bytes decide its type (a renamed or broken file is refused).
    const bytes = Buffer.from(await blob.arrayBuffer());
    const sniffed = expectMedia(bytes, isAudio ? "audio" : "image");
    if (!sniffed) throw new ProjectError(415, `Reference is not a valid ${isAudio ? "audio" : "image"} file.`);
    const mimeType = sniffed.mime;
    const data = bytes.toString("base64");

    const model = getGoogleAiClient().getGenerativeModel({ model: DNA_MODEL });
    const result = await model.generateContent({
      contents: [
        {
          role: "user",
          parts: [{ inlineData: { mimeType, data } }, { text: isAudio ? AUDIO_DNA_PROMPT : IMAGE_DNA_PROMPT }],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: THINKING_MODEL_MAX_OUTPUT_TOKENS,
        responseMimeType: "application/json",
      },
    });
    logGeminiUsage(result, { feature: "remix_reference_dna", model: DNA_MODEL });

    if (isAudio) {
      const parsed = parseAudioDna(result.response.text());
      if (!parsed.ok) throw new Error(parsed.error);
      // Music gets tempo and key measured from the sound (speech and effects don't have them).
      const measured = parsed.dna.kind === "music" || parsed.dna.kind === "mixed" ? await measureTempoAndKey(bytes) : undefined;
      return await storeDna(ref.id, { ...parsed.dna, ...(measured ? { measured } : {}) });
    }
    const parsed = parseImageDna(result.response.text());
    if (!parsed.ok) throw new Error(parsed.error);

    // An upload nobody gave a role ("other") takes the role the analysis saw.
    const role = autoRole(ref.role, parsed.dna.best_use);
    return await storeDna(ref.id, parsed.dna, role);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Analysis failed.";
    await setStatus(ref.id, "failed", message.slice(0, 300));
    // The reason is shown to the creator; it never contains secrets.
    // A bad file is the creator's to fix (4xx); anything else is a service problem (502).
    throw new ProjectError(err instanceof ProjectError ? err.status : 502, `Could not analyse this reference: ${message}`);
  }
}

/** Never fails the analysis: a decoding problem just means "not measured". */
async function measureTempoAndKey(bytes: Buffer) {
  try {
    return measureAudio(await decodeAudioPcm(bytes, MEASURE_SAMPLE_RATE, MEASURE_MAX_SECONDS));
  } catch {
    return { tempo_bpm: null, tempo_alternative_bpm: null, key: null, method: "signal_analysis" as const, notes: ["Tempo and key could not be measured for this file."] };
  }
}

async function setStatus(referenceId: string, status: "analyzing" | "failed", dnaError: string | null) {
  await supabaseAdmin
    .from("remix_references")
    .update({ dna_status: status, dna_error: dnaError })
    .eq("id", referenceId);
}

async function storeDna(referenceId: string, dna: unknown, role?: string) {
  // A name the creator gave the picture while it was being analysed is kept (the analysis replaces dna).
  const { data: before } = await supabaseAdmin.from("remix_references").select("dna").eq("id", referenceId).maybeSingle();
  const name = (before?.dna as { name?: unknown } | null)?.name;
  const merged = typeof name === "string" && name.trim() && dna && typeof dna === "object" ? { ...(dna as Record<string, unknown>), name } : dna;
  const { data: updated, error: updateError } = await supabaseAdmin
    .from("remix_references")
    .update({ dna: merged, dna_status: "ready", dna_error: null, ...(role ? { role } : {}) })
    .eq("id", referenceId)
    .select("*")
    .single();
  if (updateError) throw new Error(updateError.message);
  return updated;
}

/**
 * Video DNA (§5): the whole clip (pictures and sound) when it fits inline,
 * otherwise 8 evenly spaced frames. The result records which basis was used.
 */
async function analyzeVideo(bytes: Buffer, size: number, durationSeconds: number | null) {
  if (size > MAX_VIDEO_BYTES) throw new Error("Reference is too large to analyse.");
  const sniffed = expectMedia(bytes, "video");
  if (!sniffed) throw new ProjectError(415, "Reference is not a valid video file.");

  const inlineMime = GEMINI_VIDEO_MIME[sniffed.mime];
  const basis: "video" | "frames" = inlineMime && size <= MAX_INLINE_VIDEO_BYTES ? "video" : "frames";
  const parts =
    basis === "video"
      ? [{ inlineData: { mimeType: inlineMime, data: bytes.toString("base64") } }, { text: VIDEO_DNA_PROMPT }]
      : [
          ...(await extractVideoFrames(bytes, VIDEO_DNA_FRAMES)).flatMap((frame, i) => [
            { text: `Frame ${i + 1} of ${VIDEO_DNA_FRAMES.length}:` },
            { inlineData: { mimeType: "image/png", data: frame.toString("base64") } },
          ]),
          { text: videoFramesDnaPrompt(VIDEO_DNA_FRAMES.length, durationSeconds) },
        ];

  const model = getGoogleAiClient().getGenerativeModel({ model: DNA_MODEL });
  const result = await model.generateContent({
    contents: [{ role: "user", parts }],
    generationConfig: { temperature: 0.2, maxOutputTokens: THINKING_MODEL_MAX_OUTPUT_TOKENS, responseMimeType: "application/json" },
  });
  logGeminiUsage(result, { feature: "remix_reference_dna", model: DNA_MODEL });
  const parsed = parseVideoDna(result.response.text());
  if (!parsed.ok) throw new Error(parsed.error);
  // From frames there is no sound to describe, whatever the model wrote.
  const audio = basis === "frames" ? { present: false, dialogue: "", music: "", sound_effects: [] } : parsed.dna.audio;
  return { ...parsed.dna, audio, analysis_basis: basis };
}
