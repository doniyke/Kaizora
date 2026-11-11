import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ffmpegStatic from "ffmpeg-static";

const { buildVisualCheckPrompt } = await import(new URL("../lib/remix/checkRules.ts", import.meta.url).href);
const { probeDurationSeconds, extractVideoFrames } = await import(new URL("../lib/remix/videoFrames.ts", import.meta.url).href);

test("the video check prompt treats frames as one generated video", () => {
  const p = buildVisualCheckPrompt([{ element: "face", referenceImage: 1 }], [2, 3, 4]);
  assert.match(p, /Images 2, 3, 4 are frames from ONE GENERATED video remix/);
  assert.match(p, /"face": do images 2, 3, 4 show the same face/);
  assert.match(p, /preserved wherever it appears in those frames/);
});

test("the image check prompt is unchanged", () => {
  const p = buildVisualCheckPrompt([{ element: "face", referenceImage: 1 }], 2);
  assert.match(p, /Image 2 is a GENERATED remix/);
  assert.match(p, /"face": does image 2 show the same face/);
});

const run = promisify(execFile);
const haveFfmpeg = !!ffmpegStatic && existsSync(ffmpegStatic);

async function makeVideo(seconds: number): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "kz-test-video-"));
  try {
    const out = join(dir, "clip.mp4");
    await run(ffmpegStatic as string, [
      "-y", "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", `testsrc=duration=${seconds}:size=320x240:rate=10`,
      "-pix_fmt", "yuv420p", out,
    ]);
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("measures a real video's length", { skip: !haveFfmpeg }, async () => {
  const seconds = await probeDurationSeconds(await makeVideo(3));
  assert.ok(seconds !== null && Math.abs(seconds - 3) < 0.2, `got ${seconds}`);
});

test("pulls 3 PNG frames from a real video", { skip: !haveFfmpeg }, async () => {
  const frames = await extractVideoFrames(await makeVideo(3));
  assert.equal(frames.length, 3);
  for (const f of frames) {
    assert.ok(f.length > 200);
    assert.deepEqual([...f.subarray(1, 4)], [0x50, 0x4e, 0x47], "PNG signature");
  }
});

test("a non-video file is rejected cleanly", { skip: !haveFfmpeg }, async () => {
  assert.equal(await probeDurationSeconds(Buffer.from("not a video")).catch(() => null), null);
  await assert.rejects(extractVideoFrames(Buffer.from("not a video")));
});
