// The landing page's fire phoenix in HD (Charles 2026-11-21: "The fire phoenix in this thumbnail is what I was
// referring to as the icon animation. It would need to be high resolution and HD"). One clip of a phoenix made
// of fire on pure black from Seedance 2.5 at 1080p (fal's US-hosted text-to-video, the one with 1080p), then
// played forward and back so it loops with no jump, saved to public/brand/, and PHOENIX_FIRE.ready set.
//
//   node --experimental-strip-types scripts/generate-phoenix.mts          # the plan and its cost, nothing made
//   node --experimental-strip-types scripts/generate-phoenix.mts --yes    # make it
//   node --experimental-strip-types scripts/generate-phoenix.mts --from ~/Downloads/phoenix.mp4
//        (a clip made another way, e.g. in the Remix Studio: only the loop, the encode and the switch)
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
// fal's Seedance 2.5 price by tokens: width × height × seconds × 24 / 1024, about $0.0234 per 1,000 at 1080p.
const usd = ((1080 * 1080 * SECONDS * 24) / 1024 / 1000) * 0.0234;

const args = process.argv.slice(2);
const fromAt = args.indexOf("--from");
const from = fromAt >= 0 ? args[fromAt + 1] : null;
const FFMPEG = (await import("ffmpeg-static")).default as unknown as string;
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
  // Forward then back: a loop with no jump. Square, 1080 at most, no sound, small enough for a landing page.
  execFileSync(FFMPEG, [
    "-y", "-hide_banner", "-loglevel", "error", "-i", source,
    "-filter_complex", "[0:v]crop='min(iw,ih)':'min(iw,ih)',scale='min(1080,iw)':-2,fps=30,split[a][b];[b]reverse[r];[a][r]concat=n=2:v=1:a=0[v]",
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
