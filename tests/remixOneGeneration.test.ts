// Charles 2026-11-16: "I think the Standard and the Premium are set to make multiple generations",
// "There's an issue with Budget as well. It reverted back to creating multiple videos." A 15 s video
// was cut into two shots made one after another (two paid requests, twice the wait), and on Premium
// the second shot's last-frame picture was refused by Seedance as a real person, so the whole video
// was made again on Kling. Now a video is one request, whatever its length; and since 2026-11-13 no
// automatic retries (the creator pays for another try).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const catalog = await import(new URL("../lib/remix/modelCatalog.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("every tier makes 5–15 s in one request, with pictures and a voice track (Premium up to 30 s)", () => {
  const lengths: Record<string, number[]> = { budget: [5, 10, 15], standard: [5, 10, 15], premium: [5, 10, 15, 20, 25, 30] };
  for (const [quality, durations] of Object.entries(lengths)) {
    for (const duration of durations) {
      for (const audioCount of [0, 1]) {
        const route = catalog.routeVideoModels({ imageCount: 3, videoCount: 0, audioCount, audioSeconds: audioCount ? duration : 0, aspectRatio: "9:16", resolution: "720p", duration, quality });
        assert.ok(route.ok, `${quality} ${duration} s${audioCount ? " + voice" : ""}`);
        for (const model of route.models) assert.ok(model.durations.includes(duration), `${quality} ${duration} s: ${model.endpoint} makes the whole length`);
      }
    }
  }
});

test("the generator sends one request for the whole length: no shots, no last-frame pictures", () => {
  const g = read("lib/remix/falVideoGenerator.ts");
  assert.doesNotMatch(g, /generateInShots|SHOT_MAX_SECONDS|planShots|shot-\$\{shot\.index\}-last/);
  assert.match(g, /return await runWithFallback\(route\.models, callModel\);/, "the backup model only when the first can't take it");
  assert.match(g, /const run = await generateShot\(\{ prompt, imageUrls: images\.map\(\(r\) => r\.url\), videoUrls: await fittedVideoUrls\(videos, output\.duration\), audioUrls: sounds\.map\(\(r\) => r\.url\), seconds: output\.duration \}\);/);
  assert.equal(existsSync(new URL("../lib/remix/longVideoRules.ts", import.meta.url)), false);
});

test("still one paid generation per request: no automatic retries, one video per request", () => {
  assert.match(read("lib/remix/blueprints.ts"), /const settings = \{ \.\.\.\(await loadRetryBilling\(\)\), maxRetries: 0 \};/);
  assert.match(read("lib/remix/candidateRules.ts"), /return output\.type === "image" \? IMAGE_CANDIDATES : 1;/);
});
