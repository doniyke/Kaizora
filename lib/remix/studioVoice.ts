// The studio voice (voiceRules.ts): cast a voice for the person on screen (and
// write the lines when the brief only asks for talking), have ElevenLabs v3 read
// them. The dry voice goes to the video model, so
// the mouth follows clean speech; the final mix becomes the video's sound.
// Never throws: null means the video model speaks, as before.
import { AI_MODELS } from "@/lib/ai/modelTiers";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fal } from "@fal-ai/client";
import { logFalUsage } from "@/lib/ai/genUsage";
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import { resolveFfmpegPath } from "@/lib/remix/ffmpeg";
import { probeDurationSeconds } from "@/lib/remix/videoFrames";
import { expectMedia } from "@/lib/remix/fileSniff";
import {
  STUDIO_VOICE_MODEL,
  buildVoiceCastPrompt,
  finalMixArgs,
  fitTempo,
  parseVoiceCast,
  studioVoiceCostUsd,
  voiceTrackArgs,
  type StockVoice,
} from "@/lib/remix/voiceRules";

// The admin's Pro model (Superadmin → AI Models; Charles 2026-11-27); it was fixed on Gemini 4 Argon.
const CAST_MODEL = AI_MODELS.pro;

function ffmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(resolveFfmpegPath(), args, { timeout: 60_000, windowsHide: true }, (error, _out, stderr) =>
      error ? reject(new Error(`ffmpeg failed: ${String(stderr || error.message).slice(0, 300)}`)) : resolve(),
    );
  });
}

async function download(url: string, max = 30 * 1024 * 1024): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > max) throw new Error("file too large");
  return buf;
}

const audioUrlOf = (data: unknown) => {
  const url = (data as { audio?: { url?: unknown } } | undefined)?.audio?.url;
  return typeof url === "string" && /^https:\/\//.test(url) ? url : null;
};

export type StudioVoice = {
  /** The dry voice, sent to the video model as the voice to lip-sync. */
  url: string;
  /** The finished sound (voice with room tone), laid over the video. */
  mixUrl: string;
  voice: StockVoice;
  lines: string;
  costUsd: number;
};

/** The voice tracks for a new speaking video, or null (the model speaks instead). */
export async function makeStudioVoice(o: { userId: string; lines: string | null; brief: string; personPhotoUrl: string | null; seconds: number }): Promise<StudioVoice | null> {
  const dir = await mkdtemp(join(tmpdir(), "kz-remix-voice-"));
  try {
    // Cast: who speaks (their photo), how the ad wants them to sound, what they say, where they are.
    const parts: unknown[] = [];
    if (o.personPhotoUrl) {
      const photo = await download(o.personPhotoUrl, 20 * 1024 * 1024).catch(() => null);
      const kind = photo ? expectMedia(photo, "image") : null;
      if (photo && kind) parts.push({ inlineData: { mimeType: kind.mime, data: photo.toString("base64") } });
    }
    parts.push({ text: buildVoiceCastPrompt(o.brief, o.lines, parts.length > 0, o.seconds) });
    const model = getGoogleAiClient().getGenerativeModel({ model: CAST_MODEL });
    const result = await model.generateContent({ contents: [{ role: "user", parts }], generationConfig: { temperature: 0.2, responseMimeType: "application/json" } } as never);
    void logGeminiUsage(result, { feature: "remix_voice_cast", model: CAST_MODEL });
    const cast = parseVoiceCast(result.response.text(), o.lines, o.seconds);
    if (!cast) throw new Error("no voice could be cast");

    // The read, in the most natural speech model.
    const tts = await fal.subscribe(STUDIO_VOICE_MODEL, { input: { text: cast.performance, voice: cast.voice, stability: 0.5, output_format: "mp3_44100_192" } as never, logs: false });
    const readUrl = audioUrlOf(tts.data);
    if (!readUrl) throw new Error("the voice model returned no audio");
    const read = await download(readUrl);
    const readSeconds = await probeDurationSeconds(read);
    if (!readSeconds) throw new Error("the read could not be measured");
    const tempo = fitTempo(readSeconds, o.seconds);
    if (tempo === null) throw new Error(`the lines take ${readSeconds.toFixed(1)} s, longer than the ${o.seconds} s video`);

    const readPath = join(dir, "read.mp3");
    const dryPath = join(dir, "voice.mp3");
    await writeFile(readPath, read);
    await ffmpeg(voiceTrackArgs(readPath, tempo, o.seconds, dryPath));

    const mixPath = join(dir, "mix.mp3");
    await ffmpeg(finalMixArgs(dryPath, o.seconds, mixPath));

    const upload = async (path: string) => fal.storage.upload(new Blob([new Uint8Array(await readFile(path))], { type: "audio/mpeg" }));
    const [url, mixUrl] = await Promise.all([upload(dryPath), upload(mixPath)]);
    // The price is per 1,000 characters: logging the character count as the units made each voice
    // 1,000 times too dear on AI Costs (41 voices showed $610.50 instead of about $0.61, 2026-11-18).
    const costUsd = studioVoiceCostUsd(cast.performance.length);
    void logFalUsage(STUDIO_VOICE_MODEL, { user_id: o.userId, feature: "remix_studio_voice", cost_usd: costUsd });
    return { url, mixUrl, voice: cast.voice, lines: cast.lines, costUsd };
  } catch (error) {
    console.warn("[remix/voice] the video model speaks instead:", error instanceof Error ? error.message : error);
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
