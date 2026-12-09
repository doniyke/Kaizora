import { fal } from "@fal-ai/client";
import { FalLostContactError, falRun } from "@/lib/remix/falRun";
import { logFalUsage } from "@/lib/ai/genUsage";
import { PermanentRemixError } from "@/lib/remix/pipeline";
import { buildRemixPrompt, type PromptStrategy } from "@/lib/remix/promptBuilder";
import { directPrompt } from "@/lib/remix/promptDirector";
import { estimateVideoCostUsd, routeTextVideoModels, routeVideoModels, type VideoModel } from "@/lib/remix/modelCatalog";
import { runWithFallback } from "@/lib/remix/orchestrationRules";
import { classifyProviderError } from "@/lib/remix/providerErrors";
import { describeRejection } from "@/lib/remix/failureRules";
import type { GenerationRequest, GenerationResult } from "@/lib/remix/generation";
import { withLastFrame } from "@/lib/remix/continueRules";
import { VIDEO_REFERENCE_LIMITS } from "@/lib/remix/blueprintRules";
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { extractVideoFrames, joinFitted, joinVideos, lastVideoFrame, prepareEditClip, probeDurationSeconds, trimMedia, videoSize } from "@/lib/remix/videoFrames";
import { CONTINUE_FROM_END_UNAVAILABLE, continuationCall, newPartStart, tailWindow, type ContinueMode } from "@/lib/remix/continuationRules";
import { referenceNeedsCut, sentVideoSeconds } from "@/lib/remix/referenceVideoPricing";
import { faceCloseUp } from "@/lib/remix/faceCrop";
import {
  KLING_AVATAR_ENDPOINT,
  KLING_AVATAR_USD_PER_SECOND,
  KLING_LIKENESS_FALLBACK,
  KLING_REFERENCE_ENDPOINT,
  LIKENESS_REFUSAL,
  buildAvatarInput,
  buildKlingReferenceInput,
  klingReferenceCostUsd,
  talkingAvatarSource,
} from "@/lib/remix/klingRules";
import { TALKING_AVATAR_UNAVAILABLE, VIDEO_EDIT_UNAVAILABLE } from "@/lib/remix/fallbackNotes";
import { SPEECH_LABEL } from "@/lib/remix/checkRules";
import { shouldUseStudioVoice, wantsSpeech } from "@/lib/remix/voiceRules";
import { makeStudioVoice } from "@/lib/remix/studioVoice";
import { CONTINUATION_NOTE, DRESS_MODEL, VIDEO_EDIT_ENDPOINT, WAN_EDIT_ENDPOINT, asksForNewClothes, budgetEditNote, editModelsFor, wanEditCostUsd, wanEditPrompt, wanEditSeconds, aspectOf, buildEditPlan, keepClipClothesPrompt, dressCast, dressPrompt, dressSource, editCostUsd, editSource, extendPlan, hasSpokenLines, withDressedPerson } from "@/lib/remix/videoEditRules";

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

/**
 * Paid fal calls for one generation, each submitted once under a stable name so a
 * re-run after a lost connection or a restart picks up the same request (falRun.ts).
 */
function falCaller(request: GenerationRequest, prefix = "") {
  let n = 0;
  return <T>(endpoint: string, input: Record<string, unknown>, name?: string): Promise<T> =>
    falRun<T>(endpoint, input, `${request.attempt}:${prefix}${name ?? `call-${n++}`}:${endpoint}`, request.fal);
}

/** Lost contact, or a refusal: the caller must not make the video another way (it may already be paid for). */
const isFinal = (error: unknown) => error instanceof PermanentRemixError || error instanceof FalLostContactError;

/** Stable per job + attempt (for models with a seed input), so a correction is a new take. */
function seedFor(request: GenerationRequest): number {
  const base = `${request.userId}:${request.blueprint.instruction}:video:${request.attempt}`;
  let hash = 0;
  for (let i = 0; i < base.length; i++) hash = (hash * 31 + base.charCodeAt(i)) | 0;
  return Math.abs(hash) % 2_147_483_647;
}

/**
 * Reference-driven video on fal: image references keep identity/product/style,
 * video references drive motion, audio references drive sound and timing.
 * Seedance 2.5 first; Seedance 2.0 takes over when 2.5 is down or refuses an
 * input for its own limits (never after a content refusal).
 */
export async function falVideoGenerator(request: GenerationRequest): Promise<GenerationResult> {
  const output = request.blueprint.output;
  if (output.type !== "video") throw new PermanentRemixError("This blueprint is not a video remix.");
  const videoOutput: VideoOutput = output;
  if (request.continueFromUrl) return continueClip(request, request.continueFromUrl);

  let references = [...request.references].sort((a, b) => a.position - b.position);
  let images = references.filter((r) => r.media === "image");
  const videos = references.filter((r) => r.media === "video");
  const audios = references.filter((r) => r.media === "audio");

  // A source video is EDITED, not regenerated: only the requested changes, the rest stays the original.
  // If the edit can't run, a new video is made instead: that is recorded (never silent, §8).
  const fallbacks: string[] = [];
  const continuing = request.continuation ?? null;
  const source = continuing ? null : editSource(references, videoOutput.duration, hasSpokenLines(request.blueprint.texts), videoOutput.sound);
  if (continuing) {
    // The next clip of a video: made from the earlier clip's end (continueClip), never an edit of a clip.
  } else if (source) {
    try {
      return await editVideo(request, references, source);
    } catch (error) {
      // A refusal of the content is final, and so is lost contact (the edit may still be billed);
      // anything else (an outage, the source's format) falls back to generating.
      if (isFinal(error)) throw error;
      console.warn("[remix/video] edit unavailable, generating instead:", error instanceof Error ? error.message : error);
      fallbacks.push(VIDEO_EDIT_UNAVAILABLE);
    }
  } else {
    // The clip is shorter than asked: the clip edited for its length, then the rest from the elements.
    const speaks = hasSpokenLines(request.blueprint.texts) || wantsSpeech(request.blueprint.instruction);
    const extend = extendPlan(references, videoOutput.duration, speaks, videoOutput.sound);
    if (extend) {
      try {
        return await editThenContinue(request, references, extend);
      } catch (error) {
        if (isFinal(error)) throw error;
        console.warn("[remix/video] clip + continuation unavailable, generating instead:", error instanceof Error ? error.message : error);
        fallbacks.push(VIDEO_EDIT_UNAVAILABLE);
      }
    }
  }
  // A new video with outfit photos: the person wearing them is made first, as one picture.
  const call = falCaller(request);
  references = await dressForNewVideo(request.userId, references, call);
  images = references.filter((r) => r.media === "image");

  const disclosed = (r: GenerationResult): GenerationResult =>
    fallbacks.length ? { ...r, fallbackFrom: [...fallbacks, ...(r.fallbackFrom ?? [])] } : r;

  // The prompt Seedance was given, reused by the Kling fallback.
  let lastPrompt = "";
  // A person's photo plus their (consented) voice, no video: a talking video with lip-sync (klingRules.ts).
  const talking = continuing ? null : talkingAvatarSource(references);
  if (talking) {
    try {
      return await makeTalkingAvatar(request, talking.image.url, talking.voice.url, call);
    } catch (error) {
      if (isFinal(error)) throw error;
      console.warn("[remix/video] avatar unavailable, generating instead:", error instanceof Error ? error.message : error);
      fallbacks.push(TALKING_AVATAR_UNAVAILABLE);
    }
  }

  try {
    return disclosed(await generateWithSeedance());
  } catch (error) {
    // Seedance refuses realistic people (even AI-made ones): Kling makes it from the same references.
    if (!(error instanceof PermanentRemixError) || !LIKENESS_REFUSAL.test(error.message) || !images.length) throw error;
    console.warn("[remix/video] likeness refused, making it with Kling");
    return disclosed(await makeWithKlingReference(request, references, lastPrompt, call));
  }

  async function generateWithSeedance(): Promise<GenerationResult> {
  const output = videoOutput;
  // No elements at all (Charles 2026-11-23): made from the words, on the same models' text-to-video endpoints.
  // Those take no sound file, so the model voices any speech itself (no studio voice to lay over the lips).
  // A continuation is never from words alone: the earlier clip carries the look.
  const fromWords = references.length === 0 && !continuing;
  // A studio voice, made first (voiceRules.ts): the model animates the mouth to it and it is the sound.
  const lines = request.blueprint.texts?.find((t) => t.label === SPEECH_LABEL)?.content ?? null;
  const studio = !fromWords && shouldUseStudioVoice({ audio: output.audio, sound: output.sound, voice: output.voice, lines, brief: request.blueprint.instruction, audioRefs: audios.length })
    ? await makeStudioVoice({
        userId: request.userId,
        lines,
        brief: request.blueprint.instruction ?? "",
        personPhotoUrl: images.find((r) => r.role === "character")?.url ?? null,
        seconds: output.duration,
      })
    : null;
  const voiceRef = studio ? { id: "studio-voice", role: "voice", position: references.length + 100, media: "audio", durationSeconds: output.duration, url: studio.url, dna: null } : null;
  const sounds = voiceRef ? [voiceRef] : audios;
  const sources = voiceRef ? [...references, voiceRef] : references;
  const withVoiceCost = (r: GenerationResult): GenerationResult =>
    studio && r.costUsd != null ? { ...r, costUsd: Math.round((r.costUsd + studio.costUsd) * 10000) / 10000 } : r;
  const route = fromWords
    ? routeTextVideoModels({ aspectRatio: output.aspectRatio, resolution: output.resolution, duration: output.duration, quality: output.quality })
    : routeVideoModels({
    imageCount: images.length,
    videoCount: videos.length,
    audioCount: sounds.length,
    aspectRatio: output.aspectRatio,
    resolution: output.resolution,
    duration: output.duration,
    // Each reference video is cut to the video's length before it is sent (fittedVideoUrls).
    videoSeconds: videos.reduce((sum, r) => sum + sentVideoSeconds(r.durationSeconds, output.duration), 0),
    audioSeconds: sounds.reduce((sum, r) => sum + (r.durationSeconds ?? 0), 0),
    quality: output.quality,
  });
  if (!route.ok) throw new PermanentRemixError(route.reason);

  // Labels (@Image1/@Video1/@Audio1) follow the per-kind order the URLs are sent
  // in, the same for every Seedance version, so one prompt serves the whole route.
  const promptRefs = sources.map((r) => ({ role: r.role, position: r.position, media: r.media, durationSeconds: r.durationSeconds, dna: r.dna as never }));
  // Timed shots with camera moves lead the prompt; the rules are always appended whole.
  const direction = await directPrompt(request.blueprint, promptRefs, "video");
  const prompt = buildRemixPrompt(request.blueprint, promptRefs, request.strategy as PromptStrategy, "video", direction);
  lastPrompt = prompt;
  // A continuation also needs the prompt without picture labels, for models given only the frame or the clip.
  const plainPrompt = continuing ? buildRemixPrompt(request.blueprint, [], request.strategy as PromptStrategy, "video", direction) : prompt;
  // How the clip that was made carried on, and how much of the earlier clip was sent (for its cost and trim).
  let continued: { mode: ContinueMode; inputSeconds: number; endpoint: string } | null = null;

  ensureConfigured();
  type ShotInput = { prompt: string; imageUrls: string[]; videoUrls: string[]; audioUrls: string[]; seconds: number };
  const generateShot = async (shot: ShotInput): Promise<Awaited<ReturnType<typeof generateShotOnce>> & { droppedAudio?: boolean }> => {
    try {
      return await generateShotOnce(shot);
    } catch (error) {
      // The model flags its own output as a copy of the uploaded song (it happens with the creator's own,
      // even AI-made, tracks). One more take without sending the song; the song is laid over afterwards.
      if (!(error instanceof PermanentRemixError) || !shot.audioUrls.length || !COPYRIGHT_REFUSAL.test(error.message)) throw error;
      console.warn("[remix/video] song refused as a copy, retrying without sending it");
      const run = await generateShotOnce({ ...shot, audioUrls: [], prompt: shot.prompt.replace(/@Audio\d+/g, "the music") });
      return { ...run, droppedAudio: true };
    }
  };
  const generateShotOnce = async (shot: ShotInput) => {
    const callModel = async (model: VideoModel): Promise<string> => {
      const seed = model.supportsSeed ? seedFor(request) : undefined;
      const next = continuing
        ? continuationCall(model, { promptWithElements: shot.prompt, plainPrompt, imageUrls: shot.imageUrls, audioUrls: shot.audioUrls, seconds: shot.seconds }, output, seed, continuing)
        : null;
      const data = await call<{ video?: { url?: string } }>(next?.endpoint ?? model.endpoint, next?.input ?? videoModelInput(model, shot, output, seed));
      continued = next ? { mode: next.mode, inputSeconds: next.inputSeconds, endpoint: next.endpoint } : null;
      const url = data?.video?.url;
      // An empty answer is the provider's fault, so the next model may try.
      if (!url) throw Object.assign(new Error(`${model.endpoint} returned no video.`), { status: 502 });
      return url;
    };
    try {
      return await runWithFallback(route.models, callModel);
    } catch (error) {
      if (error instanceof FalLostContactError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      if (classifyProviderError(error) === "permanent") {
        throw new PermanentRemixError(describeRejection(error, request.references, "video model").message);
      }
      throw new Error(`Video model temporarily unavailable: ${message}`);
    }
  };
  // One request for the whole video, whatever its length (Charles 2026-11-16: "the Standard and the
  // Premium are set to make multiple generations", "Budget ... reverted back to creating multiple
  // videos"). The route only offers models that make the full length in one go; videos over 10 s
  // used to be cut into shots made one after another (twice the wait, a request per shot, and a
  // later shot's last-frame picture refused by Seedance as a real person's likeness).
  const run = await generateShot({ prompt, imageUrls: images.map((r) => r.url), videoUrls: await fittedVideoUrls(videos, output.duration), audioUrls: sounds.map((r) => r.url), seconds: output.duration });
  const made = continued as { mode: ContinueMode; inputSeconds: number; endpoint: string } | null;
  // A continued clip went to its own endpoint, and the clip sent is billed with the new seconds.
  void logFalUsage(made?.endpoint ?? run.model.endpoint, { user_id: request.userId, feature: "remix_project_video", duration_seconds: output.duration + (made?.inputSeconds ?? 0) });
  // The song was not sent: it is laid over the finished video, so the creator still gets their exact track.
  // A studio voice is always laid over too: the clean track, never the model's copy of it.
  // Continued from the clip itself: only what comes after the part sent is the new clip.
  const newClip = made?.mode === "clip" ? await onlyTheNewPart(request.userId, run.result, output.duration, made.inputSeconds) : run.result;
  const outputUrl = studio
    ? await layTrack(request.userId, newClip, studio.mixUrl, output.duration)
    : run.droppedAudio ? await layTrack(request.userId, newClip, sounds[0].url, output.duration) : newClip;
  return withVoiceCost({
    outputUrl,
    provider: run.model.provider,
    model: run.model.endpoint,
    // A clip sent to continue from is billed with the new seconds by the models that take one.
    costUsd: estimateVideoCostUsd(run.model, output.resolution, output.duration + (made?.inputSeconds ?? 0), videos.length > 0 || made?.mode === "clip") ?? undefined,
    ...(run.fallbackFrom.length ? { fallbackFrom: run.fallbackFrom } : {}),
  });
  }
}

/** What the next clip is told about its first picture. */
const LAST_FRAME_DNA = { subject: "the last frame of the previous clip: the video continues from exactly this moment, the same person, clothes, place and light" };

async function uploadLastFrame(video: Buffer): Promise<string> {
  ensureConfigured();
  return fal.storage.upload(new Blob([new Uint8Array(await lastVideoFrame(video))], { type: "image/png" }));
}

/**
 * The next clip of a video already made here (Charles 2026-11-30: "pull in the previous video version to
 * use for reference in order to maintain complete consistency across video clip development"), started
 * from the earlier clip's actual end on every tier (continuationRules.ts): the clip's last seconds, or its
 * last frame as the first frame, depending on the model. When that can't run, the last frame leads the
 * pictures as before, and the version says so.
 */
async function continueClip(request: GenerationRequest, clipUrl: string): Promise<GenerationResult> {
  const clip = await fetchBuffer(clipUrl);
  const [frameUrl, clipSeconds] = await Promise.all([uploadLastFrame(clip), probeDurationSeconds(clip).catch(() => null)]);
  const window = tailWindow(clipSeconds);
  const tailUrl = window
    ? await trimMedia(clip, window.start, window.seconds, "video")
        .then((tail) => fal.storage.upload(new Blob([new Uint8Array(tail)], { type: "video/mp4" })))
        .catch((error) => {
          console.warn("[remix/video] could not cut the clip's end, continuing from its last frame:", error instanceof Error ? error.message : error);
          return null;
        })
    : null;
  // The project's own clips would be edited, not continued: only the elements go with it.
  const elements = request.references.filter((r) => r.media !== "video");
  try {
    return await falVideoGenerator({
      ...request,
      continueFromUrl: null,
      continuation: { frameUrl, tailUrl, tailSeconds: tailUrl && window ? window.seconds : null },
      references: elements,
    });
  } catch (error) {
    // Lost contact (or stopped, or out of time) may already be billed: never a second request.
    if (error instanceof FalLostContactError) throw error;
    console.warn("[remix/video] continuing from the end unavailable, the last frame leads instead:", error instanceof Error ? error.message : error);
  }
  const frame = { id: "last-frame", role: "other", position: -1, media: "image", durationSeconds: null, url: frameUrl, dna: LAST_FRAME_DNA };
  const result = await falVideoGenerator({
    ...request,
    // Its own names, so a re-run never picks up the request that just failed.
    ...(request.fal ? { fal: { ...request.fal, resume: (key: string) => request.fal?.resume?.(`frame/${key}`) ?? null, submitted: (key: string, endpoint: string, id: string) => request.fal?.submitted?.(`frame/${key}`, endpoint, id) } } : {}),
    continueFromUrl: null,
    continuation: null,
    references: withLastFrame(request.references, frame, VIDEO_REFERENCE_LIMITS.images),
    // First, so a long brief never pushes it out of the part sent word for word.
    blueprint: { ...request.blueprint, instruction: `${CONTINUATION_NOTE}\n\n${request.blueprint.instruction ?? ""}`.trim() },
  });
  return { ...result, fallbackFrom: [CONTINUE_FROM_END_UNAVAILABLE, ...(result.fallbackFrom ?? [])] };
}

/** An extension answered with the earlier part too: the new part only, stored as its own file. */
async function onlyTheNewPart(userId: string, videoUrl: string, askedSeconds: number, sentSeconds: number): Promise<string> {
  try {
    const bytes = await fetchBuffer(videoUrl);
    const start = newPartStart(await probeDurationSeconds(bytes), askedSeconds, sentSeconds);
    if (start <= 0) return videoUrl;
    const cut = await trimMedia(bytes, start, askedSeconds, "video");
    const path = `${userId}/edits/${randomUUID()}.mp4`;
    const { error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).upload(path, cut, { contentType: "video/mp4" });
    if (error) throw new Error(error.message);
    return (await storageFileUrl(REMIX_OUTPUTS_BUCKET, path, 60 * 60)) ?? videoUrl;
  } catch (error) {
    console.warn("[remix/video] could not check the continuation's length:", error instanceof Error ? error.message : error);
    return videoUrl;
  }
}

/**
 * The creator's clip edited for its own length (exact likeness), then the rest made
 * from the elements starting at the edit's last frame, joined and cut to the length asked for.
 */
async function editThenContinue(
  request: GenerationRequest,
  references: GenerationRequest["references"],
  plan: { clip: GenerationRequest["references"][number]; rest: number },
): Promise<GenerationResult> {
  const output = request.blueprint.output as VideoOutput;
  const first = await editVideo(request, references, plan.clip);
  const firstBytes = await fetchBuffer(first.outputUrl);
  const size = await videoSize(firstBytes);
  const lastFrame = {
    id: "last-frame", role: "other", position: -1, media: "image", durationSeconds: null, url: await uploadLastFrame(firstBytes), dna: LAST_FRAME_DNA,
  };
  const second = await falVideoGenerator({
    ...request,
    // Its own names, so a re-run picks up the continuation's requests and not the edit's.
    ...(request.fal ? { fal: { resume: (key: string) => request.fal?.resume?.(`cont/${key}`), submitted: (key: string, endpoint: string, id: string) => request.fal?.submitted?.(`cont/${key}`, endpoint, id) } } : {}),
    references: [lastFrame, ...references.filter((r) => r.media !== "video")],
    blueprint: {
      ...request.blueprint,
      instruction: `${request.blueprint.instruction ?? ""}\n\n${CONTINUATION_NOTE}`.trim(),
      output: { ...output, duration: plan.rest, ...(size ? { aspectRatio: aspectOf(size.width, size.height) } : {}) },
    } as GenerationRequest["blueprint"],
  });
  const joined = await joinFitted(firstBytes, await fetchBuffer(second.outputUrl), output.duration);
  const path = `${request.userId}/edits/${randomUUID()}.mp4`;
  const { error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).upload(path, joined, { contentType: "video/mp4" });
  if (error) throw new Error(`Joined video upload failed: ${error.message}`);
  const outputUrl = await storageFileUrl(REMIX_OUTPUTS_BUCKET, path, 60 * 60);
  if (!outputUrl) throw new Error("Joined video link failed.");
  return {
    outputUrl,
    provider: "fal",
    model: `${first.model} + ${second.model}`,
    costUsd: first.costUsd != null && second.costUsd != null ? Math.round((first.costUsd + second.costUsd) * 10000) / 10000 : first.costUsd,
    ...(second.fallbackFrom?.length ? { fallbackFrom: second.fallbackFrom } : {}),
  };
}

/** The person dressed in the outfit photos, as one picture in their place (unchanged when it can't be made). */
async function dressForNewVideo(userId: string, references: GenerationRequest["references"], call: ReturnType<typeof falCaller>): Promise<GenerationRequest["references"]> {
  const cast = dressCast(references);
  if (!cast) return references;
  try {
    ensureConfigured();
    let personUrl = cast.person?.url ?? null;
    if (!personUrl && cast.clip) {
      const [frame] = await extractVideoFrames(await fetchBuffer(cast.clip.url), [0.3]);
      personUrl = await fal.storage.upload(new Blob([new Uint8Array(frame)], { type: "image/png" }));
    }
    if (!personUrl) return references;
    const data = await call<{ images?: Array<{ url?: string }> }>(
      DRESS_MODEL,
      { prompt: dressPrompt(cast.outfits.length, !cast.person), image_urls: [personUrl, ...cast.outfits.map((o) => o.url)], aspect_ratio: "9:16", num_images: 1 },
      "dress-new",
    );
    const dressedUrl = data?.images?.[0]?.url;
    if (!dressedUrl) throw new Error("no picture");
    void logFalUsage(DRESS_MODEL, { user_id: userId, feature: "remix_project_video", units: 1 });
    return withDressedPerson(references, cast, dressedUrl);
  } catch (error) {
    if (error instanceof FalLostContactError) throw error;
    console.warn("[remix/video] the person could not be dressed first:", error instanceof Error ? error.message : error);
    return references;
  }
}

type VideoOutput = Extract<GenerationRequest["blueprint"]["output"], { type: "video" }>;

/** Kling AI Avatar: the person in the photo speaks the recording, lip-synced. The video is as long as the recording. */
async function makeTalkingAvatar(request: GenerationRequest, imageUrl: string, audioUrl: string, call: ReturnType<typeof falCaller>): Promise<GenerationResult> {
  ensureConfigured();
  try {
    const data = await call<{ video?: { url?: string }; duration?: number }>(KLING_AVATAR_ENDPOINT, buildAvatarInput(imageUrl, audioUrl, request.blueprint.instruction ?? ""), "avatar");
    if (!data?.video?.url) throw new Error(`${KLING_AVATAR_ENDPOINT} returned no video.`);
    const seconds = data.duration ?? (request.blueprint.output as VideoOutput).duration;
    void logFalUsage(KLING_AVATAR_ENDPOINT, { user_id: request.userId, feature: "remix_project_video", duration_seconds: seconds });
    return { outputUrl: data.video.url, provider: "fal", model: KLING_AVATAR_ENDPOINT, costUsd: Math.round(seconds * KLING_AVATAR_USD_PER_SECOND * 10000) / 10000 };
  } catch (error) {
    if (error instanceof FalLostContactError) throw error;
    if (error instanceof Error && error.message.endsWith("returned no video.")) throw error;
    if (classifyProviderError(error) === "permanent") throw new PermanentRemixError(describeRejection(error, request.references, "video model").message);
    throw error;
  }
}

/** Kling 4.0 reference-to-video from the prompt Seedance was given; a song is laid over afterwards. */
async function makeWithKlingReference(request: GenerationRequest, references: GenerationRequest["references"], prompt: string, call: ReturnType<typeof falCaller>): Promise<GenerationResult> {
  ensureConfigured();
  const output = request.blueprint.output as VideoOutput;
  const images = references.filter((r) => r.media === "image");
  const videos = references.filter((r) => r.media === "video");
  const audios = references.filter((r) => r.media === "audio");
  const input = buildKlingReferenceInput({
    prompt: prompt || request.blueprint.instruction || "",
    imageUrls: images.map((r) => r.url),
    videoUrls: await fittedVideoUrls(videos, output.duration),
    duration: output.duration,
    aspectRatio: output.aspectRatio,
    resolution: output.resolution,
  });
  let url: string;
  try {
    const data = await call<{ video?: { url?: string } }>(KLING_REFERENCE_ENDPOINT, input, "kling-likeness");
    const out = data?.video?.url;
    if (!out) throw Object.assign(new Error(`${KLING_REFERENCE_ENDPOINT} returned no video.`), { status: 502 });
    url = out;
  } catch (error) {
    if (error instanceof FalLostContactError) throw error;
    if (classifyProviderError(error) === "permanent") throw new PermanentRemixError(describeRejection(error, request.references, "video model").message);
    throw new Error(`Video model temporarily unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
  const videoSeconds = videos.reduce((sum, r) => sum + sentVideoSeconds(r.durationSeconds, output.duration), 0);
  void logFalUsage(KLING_REFERENCE_ENDPOINT, { user_id: request.userId, feature: "remix_project_video", duration_seconds: input.duration });
  const outputUrl = audios[0] ? await layTrack(request.userId, url, audios[0].url, input.duration) : url;
  return { outputUrl, provider: "fal", model: KLING_REFERENCE_ENDPOINT, costUsd: klingReferenceCostUsd(input.duration, input.resolution, videoSeconds), fallbackFrom: [KLING_LIKENESS_FALLBACK] };
}

/**
 * Reference videos for a new video, each cut to the video's length first: fal bills every second
 * it is sent on top of the video it makes, and the model only uses as much as it makes
 * (referenceVideoPricing.ts). One that can't be cut is sent whole rather than failing the video.
 */
async function fittedVideoUrls(videos: GenerationRequest["references"], seconds: number): Promise<string[]> {
  const urls: string[] = [];
  for (const ref of videos) {
    if (!referenceNeedsCut(ref.durationSeconds, seconds)) {
      urls.push(ref.url);
      continue;
    }
    try {
      const piece = await trimMedia(await fetchBuffer(ref.url), 0, seconds, "video");
      urls.push(await fal.storage.upload(new Blob([new Uint8Array(piece)], { type: "video/mp4" })));
    } catch (error) {
      console.warn("[remix/video] could not cut a reference video, sending it whole:", error instanceof Error ? error.message : error);
      urls.push(ref.url);
    }
  }
  return urls;
}

const fetchBuffer = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not read a file for the next shot (${res.status}).`);
  return Buffer.from(await res.arrayBuffer());
};

/** Refusals where the model thinks its output copies the uploaded song. */
const COPYRIGHT_REFUSAL = /copyright/i;

/** A finished video with the creator's track laid over it (stored privately); the video as it came if that fails. */
async function layTrack(userId: string, videoUrl: string, trackUrl: string, seconds: number): Promise<string> {
  try {
    const track = await trimMedia(await fetchBuffer(trackUrl), 0, seconds, "audio");
    const joined = await joinVideos([await fetchBuffer(videoUrl)], track);
    const path = `${userId}/edits/${randomUUID()}.mp4`;
    const { error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).upload(path, joined, { contentType: "video/mp4" });
    if (error) return videoUrl;
    return (await storageFileUrl(REMIX_OUTPUTS_BUCKET, path, 60 * 60)) ?? videoUrl;
  } catch {
    return videoUrl;
  }
}

/**
 * The source video edited (videoEditRules.ts): the requested changes only, with
 * the people and products from the photos as elements. The source's own sound
 * is put back, so the remix sounds identical too.
 */
async function editVideo(
  request: GenerationRequest,
  references: GenerationRequest["references"],
  source: GenerationRequest["references"][number],
): Promise<GenerationResult> {
  const bp = request.blueprint as unknown as { instruction: string; modify?: Record<string, string>; preserve?: Record<string, string>; output: { duration: number; resolution: string; quality?: string } };
  ensureConfigured();
  const call = falCaller(request, "edit/");
  // A character plus an outfit: one picture of the character wearing it, used as a single element.
  // If that picture can't be made, both photos go in as before.
  let planRefs = references;
  const faceOf = new Map<string, string>();
  // Pictures of the character in the clip's own clothes: their photo (other clothes) is never sent with them.
  const inClipClothes = new Set<string>();
  const dress = dressSource(references);
  if (dress) {
    try {
      const data = await call<{ images?: Array<{ url?: string }> }>(
        DRESS_MODEL,
        { prompt: dressPrompt(dress.outfits.length), image_urls: [dress.character.url, ...dress.outfits.map((o) => o.url)], aspect_ratio: "9:16", num_images: 1 },
        "dress-outfit",
      );
      const dressedUrl = data?.images?.[0]?.url;
      if (!dressedUrl) throw new Error("no picture");
      void logFalUsage(DRESS_MODEL, { user_id: request.userId, feature: "remix_project_video", units: 1 });
      faceOf.set(dressedUrl, dress.character.url);
      planRefs = references
        .filter((r) => !dress.outfits.includes(r))
        .map((r) => (r === dress.character ? { ...r, url: dressedUrl } : r));
    } catch (error) {
      if (error instanceof FalLostContactError) throw error;
      console.warn("[remix/video] character could not be dressed first:", error instanceof Error ? error.message : error);
    }
  } else {
    // Only the person changes (Charles 2026-11-12: "it changed the character and clothing"): the
    // character is first put in the clothes of the clip's person, then that picture goes in.
    const character = references.filter((r) => r.media === "image" && r.role === "character").sort((a, b) => a.position - b.position)[0];
    if (character && !asksForNewClothes(bp.instruction ?? "", bp.modify ?? {})) {
      try {
        const [frame] = await extractVideoFrames(await fetchBuffer(source.url), [0.3]);
        const frameUrl = await fal.storage.upload(new Blob([new Uint8Array(frame)], { type: "image/png" }));
        const data = await call<{ images?: Array<{ url?: string }> }>(
          DRESS_MODEL,
          { prompt: keepClipClothesPrompt(), image_urls: [character.url, frameUrl], aspect_ratio: "9:16", num_images: 1 },
          "dress-clip-clothes",
        );
        const dressedUrl = data?.images?.[0]?.url;
        if (!dressedUrl) throw new Error("no picture");
        void logFalUsage(DRESS_MODEL, { user_id: request.userId, feature: "remix_project_video", units: 1 });
        faceOf.set(dressedUrl, character.url);
        inClipClothes.add(dressedUrl);
        planRefs = references.map((r) => (r === character ? { ...r, url: dressedUrl } : r));
      } catch (error) {
        if (error instanceof FalLostContactError) throw error;
        console.warn("[remix/video] character could not be put in the clip's clothes first:", error instanceof Error ? error.message : error);
      }
    }
  }
  const plan = buildEditPlan(
    { instruction: bp.instruction ?? "", change: bp.modify ?? {}, keep: Object.keys(bp.preserve ?? {}), output: bp.output },
    planRefs,
    source,
    faceOf.size > 0,
  );
  // Always a prepared clip: cut to length, ≤1080p-class size, 30 fps (4K phone files make the model fail).
  const clip = await prepareEditClip(await fetchBuffer(source.url), plan.seconds);
  const videoUrl = await fal.storage.upload(new Blob([new Uint8Array(clip)], { type: "video/mp4" }));
  // A person is given as a face close-up (front) plus the whole photo: the likeness is copied better.
  const elements = await Promise.all(
    plan.elements.map(async (url) => {
      if (!plan.people.includes(url)) return { frontal_image_url: url, reference_image_urls: [url] };
      // The face comes from the creator's own photo, not from the dressed picture (in the clip's clothes:
      // from that picture, since a close-up of the photo can carry its clothes, e.g. a hood).
      const face = await fetchBuffer(inClipClothes.has(url) ? url : faceOf.get(url) ?? url).then((b) => faceCloseUp(b, "remix_project_video")).catch(() => null);
      if (!face) return { frontal_image_url: url, reference_image_urls: [url] };
      const faceUrl = await fal.storage.upload(new Blob([new Uint8Array(face)], { type: "image/png" }));
      // Only the person changes: their face alone, so their photo's clothes aren't copied in.
      if (plan.faceOnly) return { frontal_image_url: faceUrl, reference_image_urls: [faceUrl] };
      if (inClipClothes.has(url)) return { frontal_image_url: faceUrl, reference_image_urls: [url, faceUrl] };
      return { frontal_image_url: faceUrl, reference_image_urls: faceOf.has(url) ? [url, faceOf.get(url)!, faceUrl] : [url, faceUrl] };
    }),
  );
  // The tier's edit model first (editModelsFor): Wan 2.7 on Budget, Kling on Standard and Premium.
  // One submission per model (per part), followed by its id: a lost connection never pays for a
  // second edit, and Kling only runs after Wan has failed (a failed request isn't billed).
  let resultUrl = "";
  let usedModel = VIDEO_EDIT_ENDPOINT;
  let costUsd = editCostUsd(plan.seconds, plan.resolution);
  const tried: string[] = [];
  let lastError: unknown = null;
  let wanFailed = false;
  for (const editor of editModelsFor(bp.output.quality, plan)) {
    const endpoint = editor === "wan" ? WAN_EDIT_ENDPOINT : VIDEO_EDIT_ENDPOINT;
    const input =
      editor === "wan"
        ? {
            prompt: wanEditPrompt(plan),
            video_url: videoUrl,
            // The one picture: the lead person's photo (already dressed for the clip when that was made), never their sheet.
            ...(plan.leadImage ? { reference_image_url: plan.leadImage } : {}),
            resolution: "720p",
            audio_setting: "origin",
          }
        : {
            prompt: plan.prompt,
            video_url: videoUrl,
            ...(elements.length ? { elements } : {}),
            ...(plan.imageUrls.length ? { image_urls: plan.imageUrls } : {}),
            resolution: plan.resolution,
          };
    try {
      if (editor === "wan") {
        // One request: the clip cut to Wan's length (at most 10 s) and that length sent as the duration.
        const seconds = wanEditSeconds(plan.seconds);
        const piece = seconds < plan.seconds - 0.05 ? await trimMedia(clip, 0, seconds, "video") : clip;
        const pieceUrl = piece === clip ? videoUrl : await fal.storage.upload(new Blob([new Uint8Array(piece)], { type: "video/mp4" }));
        const data = await call<{ video?: { url?: string } }>(endpoint, { ...input, video_url: pieceUrl, duration: seconds }, "clip");
        const url = data?.video?.url;
        if (!url) throw Object.assign(new Error(`${endpoint} returned no video.`), { status: 502 });
        resultUrl = url;
      } else {
        const data = await call<{ video?: { url?: string } }>(endpoint, input, "clip");
        const url = data?.video?.url;
        if (!url) throw Object.assign(new Error(`${endpoint} returned no video.`), { status: 502 });
        resultUrl = url;
      }
      usedModel = endpoint;
      costUsd = editor === "wan" ? wanEditCostUsd(wanEditSeconds(plan.seconds)) : editCostUsd(plan.seconds, plan.resolution);
      break;
    } catch (error) {
      lastError = error;
      if (error instanceof FalLostContactError) throw error;
      if (classifyProviderError(error) === "permanent" && editor === "kling") {
        throw new PermanentRemixError(describeRejection(error, request.references, "video model").message);
      }
      if (editor === "wan") wanFailed = true;
      tried.push(endpoint);
      console.warn(`[remix/video] ${endpoint} couldn't edit the clip:`, error instanceof Error ? error.message : error);
    }
  }
  if (!resultUrl) {
    if (classifyProviderError(lastError) === "permanent") {
      throw new PermanentRemixError(describeRejection(lastError, request.references, "video model").message);
    }
    throw lastError instanceof Error ? lastError : new Error("The clip couldn't be edited.");
  }
  void logFalUsage(usedModel, {
    user_id: request.userId,
    feature: "remix_project_video",
    // Kling bills the clip in and out; Wan bills only what comes out. Logged at this run's own rate.
    duration_seconds: usedModel === WAN_EDIT_ENDPOINT ? wanEditSeconds(plan.seconds) : plan.seconds * 2,
    cost_usd: costUsd,
  });

  // The sound: the creator's track if given, else the original sound (best-effort: no sound keeps the result as is).
  let outputUrl = resultUrl;
  try {
    // The creator's own track when one was given ("remix my video to my song"), else the original sound.
    const music = references.find((r) => r.media === "audio");
    const track = music ? await trimMedia(await fetchBuffer(music.url), 0, plan.seconds, "audio") : clip;
    const withSound = await joinVideos([await fetchBuffer(resultUrl)], track);
    const path = `${request.userId}/edits/${randomUUID()}.mp4`;
    const { error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).upload(path, withSound, { contentType: "video/mp4" });
    if (!error) outputUrl = (await storageFileUrl(REMIX_OUTPUTS_BUCKET, path, 60 * 60)) ?? resultUrl;
  } catch {
    // No sound in the source: the edited video is used as it came.
  }
  const usedWan = usedModel === WAN_EDIT_ENDPOINT;
  return {
    outputUrl,
    provider: "fal",
    model: usedModel,
    costUsd,
    ...(tried.length ? { fallbackFrom: tried } : {}),
    // Which pictures it was given, and why Budget used another model or left a photo out (shown on the result).
    made: {
      model: usedModel,
      pictureIds: usedWan ? (plan.leadId ? [plan.leadId] : []) : [...(plan.elementIds ?? []), ...(plan.imageIds ?? [])],
      note: budgetEditNote(bp.output.quality, plan, { usedWan, wanFailed }),
    },
  };
}

/** The fal input for one shot, in each model family's own field names (same references, same prompt). */
export function videoModelInput(
  model: VideoModel,
  shot: { prompt: string; imageUrls: string[]; videoUrls: string[]; audioUrls: string[]; seconds: number },
  output: { resolution: string; aspectRatio: string; audio: boolean },
  seed: number | undefined,
): Record<string, unknown> {
  const refs = (kind: string, urls: string[]) => (urls.length ? { [kind]: urls } : {});
  const seeded = seed === undefined ? {} : { seed };
  if (model.input === "wan27") {
    // Wan 2.7: the length always sent (it makes 5 s without it), 720p at least (it has no 480p).
    return {
      prompt: shot.prompt.slice(0, 5000),
      ...refs("reference_image_urls", shot.imageUrls),
      ...refs("reference_video_urls", shot.videoUrls),
      aspect_ratio: output.aspectRatio,
      resolution: output.resolution === "1080p" ? "1080p" : "720p",
      duration: shot.seconds,
      ...seeded,
    };
  }
  if (model.input === "kling") {
    // Standard's model: the same prompt and references as Seedance, in Kling's fields.
    return {
      ...buildKlingReferenceInput({ prompt: shot.prompt, imageUrls: shot.imageUrls, videoUrls: shot.videoUrls, duration: shot.seconds, aspectRatio: output.aspectRatio, resolution: output.resolution }),
      generate_audio: output.audio,
    };
  }
  if (model.input === "wan" || model.input === "minimax") {
    return {
      prompt: shot.prompt,
      ...refs("reference_image_urls", shot.imageUrls),
      ...refs("reference_video_urls", shot.videoUrls),
      ...refs("reference_audio_urls", shot.audioUrls),
      aspect_ratio: output.aspectRatio,
      ...(model.input === "wan"
        ? { resolution: output.resolution, duration: shot.seconds, audio: output.audio }
        : { resolution: output.resolution.toUpperCase(), duration: shot.seconds, prompt_expansion_mode: "balanced" }),
      ...seeded,
    };
  }
  return {
    prompt: shot.prompt,
    ...refs("image_urls", shot.imageUrls),
    ...refs("video_urls", shot.videoUrls),
    ...refs("audio_urls", shot.audioUrls),
    resolution: output.resolution,
    duration: String(shot.seconds),
    aspect_ratio: output.aspectRatio,
    generate_audio: output.audio,
    ...seeded,
  };
}
