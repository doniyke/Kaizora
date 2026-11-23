// The landing page's fire phoenix in HD (Charles 2026-11-21: "The fire phoenix in this thumbnail is what I was
// referring to as the icon animation. It would need to be high resolution and HD"). One clip of a phoenix made
// of fire on pure black from Seedance 2.5 at 1080p (fal's US-hosted text-to-video, the one with 1080p), then
// looped always forward (between two moments that look alike, lib/brandLoopRules.ts), saved to public/brand/,
// and PHOENIX_FIRE.ready set.
//
//   node --experimental-strip-types scripts/generate-phoenix.mts          # the plan and its cost, nothing made
//   node --experimental-strip-types scripts/generate-phoenix.mts --yes    # make it
//   node --experimental-strip-types scripts/generate-phoenix.mts --from ~/Downloads/phoenix.mp4
//        (a clip made another way, e.g. in the Remix Studio: only the loop, the encode and the switch)
//   … --pad 1.35   black room around the bird (1.35 = the frame 35% wider), for a clip whose wings reach its
//        edges: the landing page fades the clip's edges out in a circle (PhoenixFire.tsx), which would cut them
//
// Needs FAL_AI_KEY in .env.local to make one.

import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const ROOT = new URL("..", import.meta.url).pathname;
for (const line of existsSync(join(ROOT, ".env.local")) ? readFileSync(join(ROOT, ".env.local"), "utf8").split("\n") : []) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const ENDPOINT = "bytedance/seedance-2.5/us/text-to-video";
const PROMPT =
  "A majestic phoenix made entirely of living fire, seen from the front, wings spread wide and beating slowly, " +
  "feathers of glowing orange and gold flame with deep crimson edges, a bright fiery core, embers and sparks drifting upward, " +
  "the bird hovering in place in the center of the frame, the whole bird always in frame, on a pure black background, " +
  "no ground, no text, no other objects, cinematic, ultra detailed, high resolution, smooth natural motion.";
const SECONDS = 5;
/** The landing stage's background (STAGE_BG in app/remix/studio/[projectId]/StudioBackdrop.tsx). */
const STAGE_BLACK = "#08080a";
// fal's Seedance 2.5 price by tokens: width × height × seconds × 24 / 1024, about $0.0234 per 1,000 at 1080p.
const usd = ((1080 * 1080 * SECONDS * 24) / 1024 / 1000) * 0.0234;

const args = process.argv.slice(2);
const fromAt = args.indexOf("--from");
const from = fromAt >= 0 ? args[fromAt + 1] : null;
const padAt = args.indexOf("--pad");
const pad = padAt >= 0 ? Math.min(2, Math.max(1, Number(args[padAt + 1]) || 1)) : 1;
// Room on every side, in black, before the square is cut (even sizes for the encoder).
const padding = pad > 1 ? `pad='trunc(iw*${pad}/2)*2':'trunc(ih*${pad}/2)*2':(ow-iw)/2:(oh-ih)/2:color=black,` : "";
const FFMPEG = (await import("ffmpeg-static")).default as unknown as string;
const { LOOP_FADE_SECONDS, LOOP_FRAME_SIZE, LOOP_MAX_DIFFERENCE, bestLoop, forwardLoopFilter } = await import(new URL("../lib/brandLoopRules.ts", import.meta.url).href);
const work = mkdtempSync(join(tmpdir(), "kz-phoenix-"));

try {
  let source: string;
  if (from) {
    source = from;
  } else {
    console.log(`${SECONDS} s, 1:1, 1080p on ${ENDPOINT}: about $${usd.toFixed(2)} (fal's published rate).\n${PROMPT}`);
    if (!args.includes("--yes")) {
      console.log("\nNothing made. Run again with --yes to make it.");
      process.exit(0);
    }
    if (!process.env.FAL_AI_KEY) {
      console.error("FAL_AI_KEY is not set (add it to .env.local).");
      process.exit(1);
    }
    const { fal } = await import("@fal-ai/client");
    fal.config({ credentials: process.env.FAL_AI_KEY });
    const res = await fal.subscribe(ENDPOINT, {
      input: { prompt: PROMPT, resolution: "1080p", duration: String(SECONDS) as "5", aspect_ratio: "1:1", generate_audio: false },
      logs: false,
    });
    const url = (res.data as { video?: { url?: string } })?.video?.url;
    if (!url) throw new Error(`No video came back: ${JSON.stringify(res.data).slice(0, 300)}`);
    source = join(work, "source.mp4");
    writeFileSync(source, Buffer.from(await (await fetch(url)).arrayBuffer()));
  }

  const out = join(ROOT, "public/brand");
  // Square, 1080 at most, 30 fps, no sound, small enough for a landing page.
  // Its black lifted to the stage's own (STAGE_BG in StudioBackdrop.tsx): the page sits on its own layer over
  // the dots, so a blend can't take the black away, and pure black showed as a darker disc around the bird.
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(STAGE_BLACK.slice(i, i + 2), 16) / 255);
  const lift = `colorlevels=romin=${r.toFixed(4)}:gomin=${g.toFixed(4)}:bomin=${b.toFixed(4)},`;
  const prep = `${padding}crop='min(iw,ih)':'min(iw,ih)',scale='min(1080,iw)':-2,fps=30,${lift}format=yuv420p,`;
  // Always forward (Charles 2026-11-23: "The current phoenix doesn't move naturally"): cut between two
  // moments a wing beat apart that look alike, the seam cross-faded (lib/brandLoopRules.ts). Played
  // forward then back only when no two moments match (or with --boomerang).
  const FPS = 30;
  const grey = execFileSync(
    FFMPEG,
    ["-hide_banner", "-loglevel", "error", "-i", source, "-vf", `fps=${FPS},scale=${LOOP_FRAME_SIZE}:${LOOP_FRAME_SIZE},format=gray`, "-f", "rawvideo", "-"],
    { maxBuffer: 256 * 1024 * 1024 },
  );
  const size = LOOP_FRAME_SIZE * LOOP_FRAME_SIZE;
  const frames = Array.from({ length: Math.floor(grey.length / size) }, (_, i) => new Uint8Array(grey.subarray(i * size, (i + 1) * size)));
  const loop = args.includes("--boomerang") ? null : bestLoop(frames, FPS);
  const forward = loop && loop.difference <= LOOP_MAX_DIFFERENCE;
  const filter = forward
    ? forwardLoopFilter(prep, loop.start / FPS, loop.end / FPS)
    : `[0:v]${prep}split[a][b];[b]reverse[r];[a][r]concat=n=2:v=1:a=0[v]`;
  console.log(
    forward
      ? `Forward loop: ${(loop.start / FPS).toFixed(2)} s to ${(loop.end / FPS).toFixed(2)} s (difference ${loop.difference.toFixed(1)}), ${((loop.end - loop.start) / FPS - LOOP_FADE_SECONDS).toFixed(2)} s long.`
      : `No two moments match${loop ? ` (best difference ${loop.difference.toFixed(1)})` : ""}: played forward then back.`,
  );
  execFileSync(FFMPEG, [
    "-y", "-hide_banner", "-loglevel", "error", "-i", source,
    "-filter_complex", filter,
    "-map", "[v]", "-an", "-c:v", "libx264", "-preset", "slow", "-crf", "22", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
    join(out, "phoenix-fire.mp4"),
  ]);
  execFileSync(FFMPEG, ["-y", "-hide_banner", "-loglevel", "error", "-ss", "1", "-i", join(out, "phoenix-fire.mp4"), "-frames:v", "1", "-q:v", "2", join(out, "phoenix-fire.jpg")]);

  const brand = join(ROOT, "lib/brandAssets.ts");
  writeFileSync(brand, readFileSync(brand, "utf8").replace("ready: false,", "ready: true,"));
  console.log(`Saved ${join(out, "phoenix-fire.mp4")} and its still; the landing page now shows it.`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
