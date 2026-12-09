// Charles 2026-11-16, testing a campaign on autopilot made by his own Remix Studio agent:
// - "I don't have access to all my elements when I'm trying to setup campaigns on auto"
// - "I have to refresh for it to render to the campaigns"
// - "It made it back to campaigns with watermark but this [is] something that Kaizora generated for
//   itself and not by a creator"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const intake = await import(new URL("../lib/remix/intakeRules.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

test("the studio intake takes saved elements, with or without files", () => {
  const ok = (v: unknown) => intake.intakeSchema.safeParse(v).success;
  assert.equal(ok({ origin: "campaign", subjectIds: [ID(1), ID(2)], instruction: "A 10 s reel" }), true, "elements only");
  assert.equal(ok({ origin: "campaign", assetIds: [ID(3)], subjectIds: [ID(1)], instruction: "A 10 s reel" }), true, "files and elements");
  assert.equal(ok({ origin: "campaign", subjectIds: [ID(1), ID(2), ID(3), ID(4), ID(5)], instruction: "x" }), false, "up to 4");
  assert.equal(ok({ origin: "campaign", subjectIds: [ID(1)] }), false, "an instruction is still needed");
  assert.equal(ok({ origin: "decision_layer", subjectIds: [ID(1)], decisionLayer: { uploadedAssets: [] }, rightsConfirmed: true }), false, "not with a Decision Layer hand-off");
  assert.equal(intake.intakeProjectSource({ origin: "campaign", subjectIds: [ID(1)], instruction: "x" }), "upload", "an empty project, then the elements");
  assert.equal(intake.intakeProjectSource({ origin: "campaign", assetIds: [ID(1)], instruction: "x" }), "library");
});

test("the elements are in the project before the agent plans", () => {
  const source = read("lib/remix/intake.ts");
  assert.match(source, /: await createProject\(userId, \{ source: "upload", title: input\.title \}\);/);
  const add = source.indexOf("await addSubjectToProject(userId, project.id, subjectId);");
  assert.ok(add > 0 && add < source.indexOf("await agentChatReply("), "added first");
  assert.match(source, /skipped\.push\(\{ assetId: null, reason:[^\n]*A saved element could not be added\./, "one that can't be added is reported, not fatal");
});

test("campaigns pick from the Elements library too", () => {
  const route = read("app/api/creator/campaign-assets/route.ts");
  assert.match(route, /const elements = await listSubjects\(caller\.userId\)\.catch\(\(\) => \[\]\);/);
  assert.match(route, /elements: elements\.map\(\(element\) => \(\{ id: element\.id, name: element\.name, kind: element\.kind/);
  const run = read("lib/campaigns/remix.ts");
  assert.match(run, /const subjectIds = subjectIdsFrom\(input\.subjectIds\);\s+const assetIds = await ownAssetIds\(userId, input\.assetIds, subjectIds\.length\);/);
  assert.match(run, /if \(ids\.length === 0 && elements > 0\) return ids;/, "elements alone are enough");
  assert.match(run, /\.\.\.\(subjectIds\.length \? \{ subjectIds \} : \{\}\),/);
  for (const path of ["app/api/campaigns/[id]/remix/route.ts", "app/api/creator/jobs/[id]/route.ts"]) {
    assert.match(read(path), /subjectIds: body\.subject_ids,/, path);
  }
  const ui = read("app/campaigns/RemixAgent.tsx");
  assert.match(ui, /Your elements \(\{pickedElements\.length\} of up to \{MAX_ELEMENTS\}\)/);
  assert.match(ui, /subject_ids: pickedElements/);
  assert.match(ui, /disabled=\{busy !== null \|\| \(picked\.length === 0 && pickedElements\.length === 0\) \|\| !instruction\.trim\(\)\}/);
  assert.equal(Number(ui.match(/const MAX_ELEMENTS = (\d+);/)?.[1]), intake.INTAKE_MAX_SUBJECTS);
});

test("a result that arrives while the page looks is shown at once, so the page keeps following it", () => {
  const remix = read("lib/campaigns/remix.ts");
  assert.match(remix, /if \(synced\.status !== run\.status\) moved = true;/);
  assert.match(remix, /available: true,\s+moved,/);
  const views = read("lib/campaigns/views.ts");
  assert.equal(views.match(/const \[deliverables, events\] = remix\?\.moved/g)?.length, 2, "brand and creator pages");
  assert.ok(views.indexOf("await remixWorkView(campaign, campaign.owner_id, brand, deliverablesBefore)") < views.indexOf("const [deliverables, events] = remix?.moved"));
});

test("no watermark on what the brand's own agent made from the brand's own files", () => {
  const deliveries = read("lib/campaigns/deliveries.ts");
  // The brand's own agent or team (brandMade): nobody's work to protect (campaignInHouse.test.ts).
  assert.match(deliveries, /const watermark = !brandMade\(campaign\);/);
  assert.match(deliveries, /renderImagePreview\(submission\.storage_path, imageBuffer, watermark\)/);
  assert.match(deliveries, /\}, watermark\);/, "video");
  assert.match(deliveries, /renderAudioPreview\(submission\.storage_path, probe\.durationSeconds, watermark\)/);
  const media = read("lib/campaigns/previewMedia.ts");
  assert.match(media, /const preview = watermark\s+\? await sharp\(resized\)\s+\.composite/);
  assert.match(media, /: \["-filter_complex", `\[0:v\]scale=\$\{size\.width\}:\$\{size\.height\},setsar=1\[v\]`\]\)/);
  assert.match(media, /if \(!watermark\) \{\s+await ffmpegToFile\(\["-v", "error", "-y", "-i", url, "-vn", "-c:a", "aac", "-b:a", "160k"/);
  const page = read("app/campaigns/[id]/page.tsx");
  assert.match(page, /"Your agent's work from your own files" : "Your team's work"\} isn't watermarked/);
});
