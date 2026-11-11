import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const wf = await import(new URL("../lib/remix/workflowRules.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

const img = (role = "character") => ({ media_type: "image", role });
const vid = (role = "motion") => ({ media_type: "video", role });
const aud = (role = "music") => ({ media_type: "audio", role });

test("Charles's nine workflows are all named", () => {
  assert.deepEqual(Object.values(wf.REMIX_WORKFLOWS), [
    "Image Remix", "Video Remix", "Audio Remix", "Image → Video", "Video → Video",
    "Audio → Video", "Image + Audio → Video", "Video + Audio → Video", "Multimodal Remix",
  ]);
});

test("the output is suggested from what was uploaded", () => {
  assert.equal(wf.suggestOutputType([]), null, "nothing uploaded yet");
  assert.equal(wf.suggestOutputType([img()]), "image");
  assert.equal(wf.suggestOutputType([img(), img("style")]), "image");
  assert.equal(wf.suggestOutputType([aud()]), "audio", "a song alone is an audio remix");
  assert.equal(wf.suggestOutputType([vid()]), "video");
  assert.equal(wf.suggestOutputType([img(), aud()]), "video", "picture + sound becomes a video");
  assert.equal(wf.suggestOutputType([img(), vid(), aud()]), "video");
});

test("every upload combination maps to the right workflow", () => {
  const cases: Array<[unknown[], string, string]> = [
    [[img()], "image", "image_remix"],
    [[aud()], "audio", "audio_remix"],
    [[img()], "video", "image_to_video"],
    [[vid("motion")], "video", "video_to_video"],
    [[vid("character")], "video", "video_remix"],
    [[aud()], "video", "audio_to_video"],
    [[img(), aud()], "video", "image_audio_to_video"],
    [[vid(), aud()], "video", "video_audio_to_video"],
    [[img(), vid()], "video", "multimodal"],
    [[img(), vid(), aud("voice")], "video", "multimodal"],
  ];
  for (const [refs, output, expected] of cases) {
    assert.equal(wf.workflowFor(refs, output), expected, `${JSON.stringify(refs)} → ${output}`);
  }
  // Each of the nine is reachable.
  assert.equal(new Set(cases.map((c) => c[2])).size, 9);
});

test("the blueprint and metadata record the workflow", async () => {
  const refs = [
    { id: "i", role: "character", position: 0, media_type: "image", dna_status: "ready", dna: { identity: { face: "oval" } } },
    { id: "a", role: "music", position: 1, media_type: "audio", dna_status: "ready", duration_seconds: 5, dna: { kind: "music" } },
  ];
  const r = bp.buildBlueprint(bp.blueprintInputSchema.parse({ instruction: "dance", output: { type: "video" } }), refs);
  assert.ok(r.ok, JSON.stringify(r.conflicts));
  assert.equal(r.blueprint.workflow, "image_audio_to_video");
  assert.match(read("../lib/remix/metadataRules.ts"), /workflow: bp\.workflow \?\? null,/);
});

test("studio: output follows the references until the creator picks one, and the workflow is shown", () => {
  const panel = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(panel, /const \[outputChosen, setOutputChosen\] = useState\(Boolean\(seed\?\.input\.output\) \|\| Boolean\(saved\.type\)\);/);
  assert.match(panel, /const suggested = suggestOutputType\(references\);/);
  assert.match(panel, /setOutputChosen\(true\);\s+saveOutput\(projectId, \{ type: t \}\);\s+if \(input\.output\.type !== t\) edit\(retarget\(input, t\)\);/);
  assert.match(panel, /REMIX_WORKFLOWS\[workflowFor\(references, input\.output\.type\)\]/);
  assert.match(read("../app/remix/studio/[projectId]/page.tsx"), /references=\{references\}/);
});
