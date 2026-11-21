// The landing page's ad-type examples in 1080p (Charles 2026-11-21: "the image/video cards aren't high
// resolution enough for a landing page"; Davis approved spending on it the same day). Each ad type's clip is
// made from the very example its card writes into the prompt box (lib/landingIdeas.ts), so what a visitor
// sees and what they start from match. Seedance 2.5 (the studio's Premium model), fal's US-hosted text-to-video
// endpoint, which is the one that offers 1080p.
//
//   node --experimental-strip-types scripts/generate-showcase.mts            # the plan and its cost, nothing made
//   node --experimental-strip-types scripts/generate-showcase.mts --yes      # make all six
//   node --experimental-strip-types scripts/generate-showcase.mts --yes ugc  # one type
//
// Needs FAL_AI_KEY in .env.local. Writes public/remix/showcase/<type>.mp4 and <type>.jpg (the poster, from the
// first second). The files the clips replace are in git history.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
for (const line of existsSync(join(ROOT, ".env.local")) ? readFileSync(join(ROOT, ".env.local"), "utf8").split("\n") : []) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const { AD_FORMATS } = await import(join(ROOT, "lib/remix/adFormatRules.ts"));
const { landingIdea } = await import(join(ROOT, "lib/landingIdeas.ts"));

const ENDPOINT = "bytedance/seedance-2.5/us/text-to-video";
const RESOLUTION = "1080p";
// fal's price for Seedance 2.5 by tokens: width × height × seconds × 24 / 1024, about $0.0234 per 1,000 at 1080p.
const USD_PER_1K_TOKENS_1080P = 0.0234;
const cost = (seconds: number) => ((1080 * 1920 * seconds * 24) / 1024 / 1000) * USD_PER_1K_TOKENS_1080P;

const args = process.argv.slice(2);
const go = args.includes("--yes");
const only = args.filter((a) => !a.startsWith("--"));
const formats: string[] = (only.length ? only : [...AD_FORMATS]).filter((f) => (AD_FORMATS as readonly string[]).includes(f));
const plan = formats.map((f) => landingIdea(f));
const total = plan.reduce((sum: number, p: { duration: number }) => sum + cost(p.duration), 0);

for (const p of plan) console.log(`${p.format.padEnd(17)} ${p.duration}s ${p.aspectRatio} ≈ $${cost(p.duration).toFixed(2)}  ${p.prompt.slice(0, 90)}…`);
console.log(`\n${plan.length} clip(s) at ${RESOLUTION} on ${ENDPOINT}: about $${total.toFixed(2)} in all (fal's published rate; check the fal dashboard).`);
if (!go) {
  console.log("Nothing made. Run again with --yes to make them.");
  process.exit(0);
}
if (!process.env.FAL_AI_KEY) {
  console.error("FAL_AI_KEY is not set (add it to .env.local).");
  process.exit(1);
}

const { fal } = await import("@fal-ai/client");
fal.config({ credentials: process.env.FAL_AI_KEY });
const FFMPEG = (await import("ffmpeg-static")).default as unknown as string;
const out = join(ROOT, "public/remix/showcase");

for (const p of plan) {
  console.log(`\n→ ${p.format}: making…`);
  const res = await fal.subscribe(ENDPOINT, {
    // fal's own types list this endpoint's inputs; the length is one of "4"…"30" (the ad types use 10 and 15).
    input: { prompt: p.prompt, resolution: RESOLUTION, duration: String(p.duration) as "10" | "15", aspect_ratio: p.aspectRatio, generate_audio: true },
    logs: false,
  });
  const url = (res.data as { video?: { url?: string } })?.video?.url;
  if (!url) {
    console.error(`  no video came back for ${p.format}:`, JSON.stringify(res.data).slice(0, 300));
    continue;
  }
  const bytes = Buffer.from(await (await fetch(url)).arrayBuffer());
  const mp4 = join(out, `${p.format}.mp4`);
  writeFileSync(mp4, bytes);
  execFileSync(FFMPEG, ["-y", "-hide_banner", "-loglevel", "error", "-ss", "1", "-i", mp4, "-frames:v", "1", "-q:v", "3", join(out, `${p.format}.jpg`)]);
  console.log(`  saved ${mp4} (${(bytes.length / 1e6).toFixed(1)} MB) and its poster`);
}
