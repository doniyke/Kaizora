import { supabaseAdmin } from "@/lib/supabaseServer";
import { THINKING_MODEL_MAX_OUTPUT_TOKENS } from "@/lib/ai/gemini";
import { AI_MODELS } from "@/lib/ai/modelTiers";
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import type { Blueprint, KeepElement } from "@/lib/remix/blueprintRules";
import type { ValidationOutcome } from "@/lib/remix/pipeline";
import { sourceImageFor, type PromptReference } from "@/lib/remix/promptBuilder";
import {
  DEFAULT_CONSISTENCY_THRESHOLD,
  MOTION_ELEMENT,
  VIDEO_CHECK_FRACTIONS,
  SCENE_ELEMENT,
  LISTENING_ELEMENTS,
  SPEECH_LABEL,
  SYNC_ELEMENT,
  lipSyncFromAnswer,
  syncCheckFps,
  buildLipSyncCheckPrompt,
  buildSpeechCheckPrompt,
  needsSceneCheck,
  buildListeningCheckPrompt,
  buildVisualCheckPrompt,
  buildEditCheckPrompt,
  clipKeeps,
  SUBJECT_ELEMENTS,
  faceMatchVerdict,
  notEvaluated,
  parseVisualAnswer,
  toValidationOutcome,
  type ElementCheck,
} from "@/lib/remix/checkRules";
import { getFaceMatcher } from "@/lib/remix/faceMatch";
import { faceCloseUp } from "@/lib/remix/faceCrop";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { decodeAudioPcm, extractFramesAt, extractVideoFrames, probeDurationSeconds, soundCheckCopy, videoSoundtrack } from "@/lib/remix/videoFrames";
import {
  PROBE_MAX_SECONDS,
  PROBE_STEP,
  buildMouthProbePrompt,
  loudnessDb,
  parseMouthAnswer,
  probeFinding,
  probePlan,
  voiceMask,
  type ProbeFinding,
} from "@/lib/remix/syncProbeRules";

// The admin's Pro model (Superadmin → AI Models; Charles 2026-11-27: "Update to follow the admin settings"):
// reads images, video and audio, structured JSON. It was fixed on Gemini 4 Argon.
const CHECK_MODEL = AI_MODELS.pro;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

export type CheckReference = PromptReference & {
  storage_bucket: string;
  storage_path: string;
};

const DOWNLOAD_TRIES = 3;
/** A dropped connection is retried (up to 3 tries); a file that is too large is final. */
async function download(bucket: string, path: string, maxBytes = MAX_IMAGE_BYTES): Promise<{ data: Buffer; mime: string }> {
  for (let attempt = 1; ; attempt++) {
    try {
      const { data, error } = await supabaseAdmin.storage.from(bucket).download(path);
      if (error || !data) throw new Error("File could not be read for checking.");
      if (data.size > maxBytes) throw new TooLargeToCheck();
      const mime = (data.type || "image/png").split(";")[0];
      return { data: Buffer.from(await data.arrayBuffer()), mime };
    } catch (error) {
      if (error instanceof TooLargeToCheck || attempt >= DOWNLOAD_TRIES) throw error;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}
class TooLargeToCheck extends Error {
  constructor() {
    super("File is too large to check.");
  }
}

/**
 * Listens to a generated video's sound: the speech, the voice's consistency and the volume. Nothing to
 * rate (nobody speaks, no sound) = no rating for it; a checker failure = "not_evaluated" (never a
 * made-up result, never a paid retry).
 */
async function checkSpeech(video: Buffer, blueprint: Blueprint, threshold: number): Promise<Record<string, ElementCheck>> {
  try {
    const sound = await videoSoundtrack(video);
    if (!sound) return {};
    const lines = blueprint.texts?.find((t) => t.label === SPEECH_LABEL)?.content ?? null;
    const model = getGoogleAiClient().getGenerativeModel({ model: CHECK_MODEL });
    const result = await model.generateContent({
      contents: [{ role: "user", parts: [
        { text: "Sound of the generated video:" },
        { inlineData: { mimeType: "audio/mpeg", data: sound.toString("base64") } },
        { text: buildSpeechCheckPrompt(lines) },
      ] }],
      generationConfig: { temperature: 0, maxOutputTokens: THINKING_MODEL_MAX_OUTPUT_TOKENS, responseMimeType: "application/json" },
    });
    logGeminiUsage(result, { feature: "remix_consistency_check", model: CHECK_MODEL });
    const rated = parseVisualAnswer(result.response.text(), [...LISTENING_ELEMENTS], "ai_listening_check", threshold);
    // Nothing to rate (nobody speaks, no sound): left out, not shown as unchecked.
    return Object.fromEntries(Object.entries(rated).filter(([, r]) => r.verdict !== "not_evaluated"));
  } catch (error) {
    console.error("[remix/consistency] speech check failed", { message: (error as Error).message });
    return notEvaluated([...LISTENING_ELEMENTS], "The listening check was unavailable for this result.", "ai_listening_check");
  }
}

/**
 * Watches a video with its sound for lips that don't match the words (SYNC_ELEMENT). Nobody speaking
 * on screen, or no sound = no rating; a checker failure = "not_evaluated" (never a paid retry).
 * Shown up to 10 frames a second so closing lips can be seen (syncCheckFps); if the model takes no
 * frame rate, it is asked again at its default. The rating comes from what it saw (lipSyncFromAnswer).
 */
async function checkLipSync(video: Buffer, threshold: number): Promise<Record<string, ElementCheck>> {
  try {
    const copy = await soundCheckCopy(video);
    if (!copy) return {};
    // The timing probe runs at the same time; it never fails the check (null = it saw nothing to go on).
    const probe = probeLipTiming(video);
    const fps = syncCheckFps(await probeDurationSeconds(copy).catch(() => null));
    const model = getGoogleAiClient().getGenerativeModel({ model: CHECK_MODEL });
    const ask = (setFps: boolean) =>
      model.generateContent({
        contents: [{ role: "user", parts: [
          { text: "The video, with its sound:" },
          { inlineData: { mimeType: "video/mp4", data: copy.toString("base64") }, ...(setFps ? { videoMetadata: { fps } } : {}) },
          { text: buildLipSyncCheckPrompt() },
        ] }],
        // Room for the words and gaps it lists (a thinking model spends part of this thinking).
        generationConfig: { temperature: 0, maxOutputTokens: THINKING_MODEL_MAX_OUTPUT_TOKENS, responseMimeType: "application/json" },
      } as never);
    const result = await ask(true).catch((error) => {
      console.warn("[remix/consistency] sync check at a set frame rate failed, asking at the default:", (error as Error).message);
      return ask(false);
    });
    logGeminiUsage(result, { feature: "remix_consistency_check", model: CHECK_MODEL });
    const answer = result.response.text();
    const rated = lipSyncFromAnswer(answer, threshold, await probe);
    // The whole-clip answer and the rating, in the server log too, for the same reason as the probe's.
    console.log("[remix/consistency] lip sync", JSON.stringify({ rated: rated[SYNC_ELEMENT] ?? null, answer: answer.slice(0, 1500) }));
    return rated;
  } catch (error) {
    console.error("[remix/consistency] sync check failed", { message: (error as Error).message });
    return notEvaluated([SYNC_ELEMENT], "The lip sync check was unavailable for this result.", "ai_listening_check");
  }
}

/**
 * Where the voice stops, measured from the sound; the frames there shown one by one, and the checker
 * asked only how open the mouth is in each (syncProbeRules.ts). Null when the sound has no clear
 * pauses, the mouth can't be seen, or anything fails.
 */
async function probeLipTiming(video: Buffer): Promise<ProbeFinding | null> {
  try {
    const samples = await decodeAudioPcm(video, 16000, PROBE_MAX_SECONDS);
    const plan = probePlan(voiceMask(loudnessDb(samples, 16000)));
    if (!plan.frames.length) return null;
    // The middle of each tenth of a second, where it was measured.
    const frames = await extractFramesAt(video, plan.frames.map((f) => f.t + PROBE_STEP / 2));
    const parts: Array<Record<string, unknown>> = [];
    frames.forEach((jpg, i) => {
      parts.push({ text: `Frame ${i + 1} (${plan.frames[i].t.toFixed(1)} s):` });
      parts.push({ inlineData: { mimeType: "image/jpeg", data: jpg.toString("base64") } });
    });
    parts.push({ text: buildMouthProbePrompt(frames.length) });
    const model = getGoogleAiClient().getGenerativeModel({ model: CHECK_MODEL });
    const result = await model.generateContent({
      contents: [{ role: "user", parts }],
      generationConfig: { temperature: 0, maxOutputTokens: THINKING_MODEL_MAX_OUTPUT_TOKENS, responseMimeType: "application/json" },
    } as never);
    logGeminiUsage(result, { feature: "remix_consistency_check", model: CHECK_MODEL });
    const mouths = parseMouthAnswer(result.response.text(), frames.length);
    const finding = probeFinding(plan, mouths);
    // Always written to the server log: what the checker saw at each moment, and what it came to. A miss on
    // staging can then be read back (there are no model keys on a laptop to try it there).
    console.log(
      "[remix/consistency] lip timing probe",
      JSON.stringify({
        stops: plan.stops,
        mouths: plan.frames.map((f, i) => `${f.t.toFixed(1)}${f.voice ? "v" : ""}=${mouths[i]}`).join(" "),
        finding,
      }),
    );
    return finding;
  } catch (error) {
    console.warn("[remix/consistency] lip timing probe skipped:", (error as Error).message);
    return null;
  }
}

/**
 * The lip sync of a creator's own clip, with the studio's check (the Decision Layer, Charles 2026-11-19:
 * "I sent the same video with the bad lip sync … I think the decision layer didn't catch it"). Null when
 * nobody speaks on screen, there is no sound, or the check couldn't run. Never throws.
 */
export async function rateLipSync(video: Buffer, threshold = DEFAULT_CONSISTENCY_THRESHOLD): Promise<{ score: number; weak: boolean; reason: string } | null> {
  const rated = (await checkLipSync(video, threshold))[SYNC_ELEMENT];
  if (!rated || rated.verdict === "not_evaluated" || typeof rated.score !== "number") return null;
  return { score: rated.score, weak: rated.verdict === "weak", reason: "reason" in rated ? rated.reason : "" };
}

/**
 * Checks a generated image against the references for every kept element in
 * the blueprint. Failures of the checker itself never fail the job: affected
 * elements are reported "not_evaluated" (and do not trigger paid retries).
 */
export async function validateRemixOutput(input: {
  blueprint: Blueprint;
  references: CheckReference[];
  outputPath: string;
}): Promise<ValidationOutcome> {
  const plan = input.blueprint.validationPlan || {};
  const elements = Object.keys(plan) as KeepElement[];
  const threshold = input.blueprint.threshold ?? DEFAULT_CONSISTENCY_THRESHOLD;
  // Videos are always rated for motion stability, even with nothing kept.
  if (elements.length === 0 && input.blueprint.output.type !== "video") return { passed: true, weak: [], results: {} };

  const refs = [...input.references].sort((a, b) => a.position - b.position);
  if (input.blueprint.output.type === "audio") return validateAudioOutput(elements, refs, input.outputPath, threshold);
  // Which reference (0-based) each element must match.
  const sourceIndex = new Map(elements.map((e) => [e, sourceImageFor(e, refs) - 1]));
  const isVideo = input.blueprint.output.type === "video";
  const scene = needsSceneCheck(input.blueprint.output.type, elements, Object.keys(input.blueprint.modify || {}));
  // Extra elements rated on the result itself (not against a reference).
  const extra = [...(isVideo ? [MOTION_ELEMENT] : []), ...(scene ? [SCENE_ELEMENT] : [])];

  // An edited video (videoEditRules.ts): its scene is checked against the ORIGINAL clip,
  // frame for frame; only people and products are checked against their photos.
  const editRef = isVideo ? (refs.find((r) => r.media === "video") ?? null) : null;
  // People and products no photo gives (they come from the clip itself) are checked against the clip too.
  const editScene = editRef ? elements.filter((e) => !SUBJECT_ELEMENTS.includes(e) || refs[sourceIndex.get(e)!]?.media === "video") : [];
  // Elements whose source is a video reference cannot be compared yet (outside an edit).
  const videoSourced = elements.filter((e) => !editScene.includes(e) && refs[sourceIndex.get(e)!]?.media === "video");
  const checkable = elements.filter((e) => !videoSourced.includes(e) && !editScene.includes(e));
  // What the clip shows and the plan didn't name (a clip handed over on its own keeps nothing): rated
  // against the original as well, and shown only where the checker could see it.
  const clipExtra = editRef ? clipKeeps(editRef.dna, elements, Object.keys(input.blueprint.modify || {}), checkable) : [];
  const preResults = notEvaluated(videoSourced, "Comparing against a video reference is not supported yet.");
  if (checkable.length === 0 && !isVideo) return toValidationOutcome(preResults);

  let generatedImages: Array<{ data: Buffer; mime: string }>;
  let outputVideo: Buffer | null = null;
  const refImages = new Map<number, { data: Buffer; mime: string }>();
  try {
    const output = await download(REMIX_OUTPUTS_BUCKET, input.outputPath, isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES);
    if (isVideo) outputVideo = output.data;
    generatedImages = isVideo
      ? (await extractVideoFrames(output.data, VIDEO_CHECK_FRACTIONS)).map((data) => ({ data, mime: "image/png" }))
      : [output];
    for (const index of new Set(checkable.map((e) => sourceIndex.get(e)!))) {
      const ref = refs[index];
      if (ref) refImages.set(index, await download(ref.storage_bucket, ref.storage_path));
    }
  } catch (error) {
    return toValidationOutcome({
      ...preResults,
      ...notEvaluated(checkable, `Files could not be loaded for checking: ${(error as Error).message}`),
    });
  }

  // The video's own speech is listened to at the same time (not a laid track or the original clip's sound).
  const ownSound = isVideo && outputVideo && (input.blueprint.output as { audio?: boolean }).audio !== false && !editRef && !refs.some((r) => r.media === "audio");
  const speechCheck = ownSound ? checkSpeech(outputVideo!, input.blueprint, threshold) : null;
  // Lips against the sound, on every video with sound: edits and laid voice tracks too (their mouths
  // are redrawn, their sound is not), which the listening check above leaves out.
  const syncCheck = isVideo && outputVideo && (input.blueprint.output as { audio?: boolean }).audio !== false ? checkLipSync(outputVideo, threshold) : null;

  // The scene of an edit (original vs edit) is checked at the same time as the rest: faster, same result.
  const editCheck =
    editRef && (editScene.length || clipExtra.length) && outputVideo
      ? checkEditedScene(editScene, clipExtra, editRef, outputVideo, generatedImages, input.blueprint.instruction ?? "", threshold)
      : null;

  // ── AI visual check (Gemini) for every kept element ──
  const attached = [...refImages.keys()].sort((a, b) => a - b);
  const imageNumber = new Map(attached.map((refIndex, i) => [refIndex, i + 1]));
  const generatedNumbers = generatedImages.map((_, i) => attached.length + 1 + i);
  // A person kept: face close-ups (result checkpoints + the photo), compared at the same scale.
  const faceRef = checkable.find((e) => FACE_ELEMENTS.includes(e));
  const faceCrops = faceRef ? await faceCloseUps(refImages.get(sourceIndex.get(faceRef)!), isVideo ? generatedImages.filter((_, i) => i % 2 === 0) : generatedImages) : null;

  let results: Record<string, ElementCheck>;
  try {
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    attached.forEach((refIndex, i) => {
      const img = refImages.get(refIndex)!;
      parts.push({ text: `Image ${i + 1} (reference):` });
      parts.push({ inlineData: { mimeType: img.mime, data: img.data.toString("base64") } });
    });
    generatedImages.forEach((img, i) => {
      parts.push({ text: `Image ${generatedNumbers[i]} (${isVideo ? "generated video frame" : "generated"}):` });
      parts.push({ inlineData: { mimeType: img.mime, data: img.data.toString("base64") } });
    });
    let next = attached.length + generatedImages.length + 1;
    const faces = faceCrops?.generated.length ? { reference: null as number | null, generated: [] as number[] } : undefined;
    if (faces && faceCrops) {
      if (faceCrops.reference) {
        faces.reference = next;
        parts.push({ text: `Image ${next++} (reference face close-up):` }, { inlineData: { mimeType: "image/png", data: faceCrops.reference.toString("base64") } });
      }
      for (const crop of faceCrops.generated) {
        faces.generated.push(next);
        parts.push({ text: `Image ${next++} (generated face close-up):` }, { inlineData: { mimeType: "image/png", data: crop.toString("base64") } });
      }
    }
    parts.push({
      text: buildVisualCheckPrompt(
        checkable.map((element) => ({
          element,
          referenceImage: imageNumber.get(sourceIndex.get(element)!) ?? 1,
        })),
        isVideo ? generatedNumbers : generatedNumbers[0],
        { scene, faces },
      ),
    });

    const model = getGoogleAiClient().getGenerativeModel({ model: CHECK_MODEL });
    const result = await model.generateContent({
      contents: [{ role: "user", parts }],
      generationConfig: { temperature: 0, maxOutputTokens: THINKING_MODEL_MAX_OUTPUT_TOKENS, responseMimeType: "application/json" },
    });
    logGeminiUsage(result, { feature: "remix_consistency_check", model: CHECK_MODEL });
    const expected = [...checkable, ...extra];
    results = { ...preResults, ...parseVisualAnswer(result.response.text(), expected, "ai_visual_check", threshold) };
  } catch (error) {
    console.error("[remix/consistency] visual check failed", { message: (error as Error).message });
    results = { ...preResults, ...notEvaluated([...checkable, ...extra], "The AI visual check was unavailable for this result.") };
  }

  // ── Face match where planned ──
  const faceElements = checkable.filter((e) => plan[e] === "face_match");
  const matcher = getFaceMatcher();
  for (const element of faceElements) {
    const refImage = refImages.get(sourceIndex.get(element)!);
    if (!matcher || !refImage) {
      const visual = results[element];
      if (visual?.method === "ai_visual_check" && visual.verdict !== "not_evaluated") {
        results[element] = { ...visual, faceMatch: "not_configured" };
      }
      continue;
    }
    try {
      const { score, threshold } = await matcher({ referenceImage: refImage.data, generatedImage: generatedImages[0].data });
      results[element] = faceMatchVerdict(score, threshold);
    } catch {
      // Keep the visual check result when face matching fails.
    }
  }

  if (editCheck) results = { ...results, ...(await editCheck) };
  if (speechCheck) results = { ...results, ...(await speechCheck) };
  if (syncCheck) results = { ...results, ...(await syncCheck) };
  return toValidationOutcome(results);
}

/** Elements judged on the face close-ups. */
const FACE_ELEMENTS: readonly string[] = ["face", "character_identity", "hair"];

/** Face close-ups of the photo and of each result checkpoint; none when no face is found. Never throws. */
async function faceCloseUps(reference: { data: Buffer } | undefined, results: Array<{ data: Buffer }>) {
  const [ref, ...generated] = await Promise.all([reference ? faceCloseUp(reference.data, "remix_consistency_check") : null, ...results.map((r) => faceCloseUp(r.data, "remix_consistency_check"))]);
  return { reference: ref, generated: generated.filter((g): g is Buffer => !!g) };
}

/**
 * The scene of an edited video, original frame vs the same moment of the edit. Never throws. `extra`
 * (not kept, rated anyway: clipKeeps) is shown only where the checker could see it.
 */
async function checkEditedScene(
  kept: KeepElement[],
  extra: KeepElement[],
  source: CheckReference,
  outputVideo: Buffer,
  editedFrames: Array<{ data: Buffer; mime: string }>,
  request: string,
  threshold: number,
): Promise<Record<string, ElementCheck>> {
  const elements = [...kept, ...extra];
  try {
    const original = await download(source.storage_bucket, source.storage_path, MAX_VIDEO_BYTES);
    const [outSeconds, srcSeconds] = await Promise.all([probeDurationSeconds(outputVideo), probeDurationSeconds(original.data)]);
    if (!outSeconds || !srcSeconds) throw new Error("The video lengths could not be read.");
    // The edit covers the start of the clip, so each check point maps to the same second of the original.
    const fractions = VIDEO_CHECK_FRACTIONS.map((f) => Math.min(0.99, (f * outSeconds) / srcSeconds));
    const originalFrames = await extractVideoFrames(original.data, fractions);
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    const originalNumbers = originalFrames.map((_, i) => i + 1);
    const editedNumbers = editedFrames.map((_, i) => originalFrames.length + i + 1);
    originalFrames.forEach((data, i) => parts.push({ text: `Image ${i + 1} (original video):` }, { inlineData: { mimeType: "image/png", data: data.toString("base64") } }));
    editedFrames.forEach((img, i) => parts.push({ text: `Image ${editedNumbers[i]} (edited video):` }, { inlineData: { mimeType: img.mime, data: img.data.toString("base64") } }));
    parts.push({ text: buildEditCheckPrompt(elements, originalNumbers, editedNumbers, request) });
    const model = getGoogleAiClient().getGenerativeModel({ model: CHECK_MODEL });
    const result = await model.generateContent({
      contents: [{ role: "user", parts }],
      generationConfig: { temperature: 0, maxOutputTokens: THINKING_MODEL_MAX_OUTPUT_TOKENS, responseMimeType: "application/json" },
    });
    logGeminiUsage(result, { feature: "remix_consistency_check", model: CHECK_MODEL });
    const rated = parseVisualAnswer(result.response.text(), elements, "ai_visual_check", threshold);
    return Object.fromEntries(Object.entries(rated).filter(([e, r]) => r.verdict !== "not_evaluated" || !extra.includes(e as KeepElement)));
  } catch (error) {
    console.error("[remix/consistency] edit check failed", { message: (error as Error).message });
    return notEvaluated(kept, "The original/edit comparison was unavailable for this result.");
  }
}

// Gemini takes inline media up to ~20MB per request, so both tracks together must fit.
const MAX_LISTENING_BYTES = 19 * 1024 * 1024;

/** AI listening check: the source track vs the remix, per kept audio element. */
async function validateAudioOutput(
  elements: KeepElement[],
  refs: CheckReference[],
  outputPath: string,
  threshold: number,
): Promise<ValidationOutcome> {
  const source = refs.find((r) => r.media === "audio");
  if (!source) return toValidationOutcome(notEvaluated(elements, "No source track to compare with.", "ai_listening_check"));

  let original: { data: Buffer; mime: string };
  let remix: { data: Buffer; mime: string };
  try {
    original = await download(source.storage_bucket, source.storage_path);
    remix = await download(REMIX_OUTPUTS_BUCKET, outputPath);
  } catch (error) {
    return toValidationOutcome(
      notEvaluated(elements, `Audio could not be loaded for checking: ${(error as Error).message}`, "ai_listening_check"),
    );
  }
  if (original.data.length + remix.data.length > MAX_LISTENING_BYTES) {
    return toValidationOutcome(notEvaluated(elements, "These tracks are too long to check by listening.", "ai_listening_check"));
  }

  try {
    const model = getGoogleAiClient().getGenerativeModel({ model: CHECK_MODEL });
    const result = await model.generateContent({
      contents: [
        {
          role: "user",
          parts: [
            { text: "Audio 1 (original):" },
            { inlineData: { mimeType: original.mime, data: original.data.toString("base64") } },
            { text: "Audio 2 (generated remix):" },
            { inlineData: { mimeType: remix.mime, data: remix.data.toString("base64") } },
            { text: buildListeningCheckPrompt(elements) },
          ],
        },
      ],
      generationConfig: { temperature: 0, maxOutputTokens: THINKING_MODEL_MAX_OUTPUT_TOKENS, responseMimeType: "application/json" },
    });
    logGeminiUsage(result, { feature: "remix_consistency_check", model: CHECK_MODEL });
    return toValidationOutcome(parseVisualAnswer(result.response.text(), elements, "ai_listening_check", threshold));
  } catch (error) {
    console.error("[remix/consistency] listening check failed", { message: (error as Error).message });
    return toValidationOutcome(notEvaluated(elements, "The AI listening check was unavailable for this result.", "ai_listening_check"));
  }
}
