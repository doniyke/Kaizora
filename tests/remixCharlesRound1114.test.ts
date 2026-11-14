// Charles 2026-11-13/14: "Prompt Enhance should only take a few seconds. It's taking to long.
// It got stuck as well." / "See how things are stacking in the canvas."
// And the studio screen shows less at once: the bar rests as one row, the strip under the
// player is two lines.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const e = await import(new URL("../lib/remix/promptEnhanceRules.ts", import.meta.url).href);
const label = await import(new URL("../lib/remix/versionLabel.ts", import.meta.url).href);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BRIEF = [
  "FORMAT: 10s, 9:16 vertical, UGC ad, handheld phone selfie.",
  "SOURCES OF TRUTH: Gym Coach: face, hair, body. The VOLTA can: shape, label, logo.",
  "SHOTS: 0-2s close on the coach, raises the can. 2-6s medium, cracks it open. 6-10s close on the label.",
  'PERFORMANCE: upbeat, to camera: "This is what gets me through leg day."',
  "LOOK: natural gym light, 26mm phone lens.",
  "SOUND: clear voice, no music.",
  "AVOID: extra people, on-screen text, warped hands, changed logos.",
].join("\n");

test("Enhance answers in seconds: the light model writes, with limits on every step", () => {
  assert.match(e.ENHANCE_WRITER.model, /lite/, "the light model writes it");
  assert.match(e.ENHANCE_BACKUP.model, /flash/, "the fast model backs it up");
  assert.ok(e.ENHANCE_WRITER.limitMs <= 8_000 && e.ENHANCE_BACKUP.limitMs <= 16_000, "each call has a time limit");
  assert.ok(e.ENHANCE_BACKUP_AFTER_MS <= 5_000, "the backup starts early");
  // The server always answers (or fails and refunds) before the button gives up.
  assert.ok(e.ENHANCE_CLIENT_LIMIT_MS > e.ENHANCE_BACKUP_AFTER_MS + e.ENHANCE_BACKUP.limitMs + 5_000);
  assert.ok(e.ENHANCE_CLIENT_LIMIT_MS > e.ENHANCE_WRITER.limitMs + e.ENHANCE_BACKUP.limitMs + 5_000);
});

test("firstUsable: the first good answer wins; the backup starts when the first is slow or failed", async () => {
  let backups = 0;
  const backup = async () => { backups += 1; return "backup"; };
  assert.equal(await e.firstUsable(async () => "writer", backup, 50), "writer");
  await wait(80);
  assert.equal(backups, 0, "a fast writer never starts the backup");

  const started = Date.now();
  assert.equal(await e.firstUsable(async () => { throw new Error("no"); }, backup, 5_000), "backup");
  assert.ok(Date.now() - started < 1_000, "a failed writer starts the backup at once, not after the wait");
  assert.equal(backups, 1);

  assert.equal(await e.firstUsable(async () => { await wait(300); return "late"; }, backup, 30), "backup", "a slow writer is overtaken");
  assert.equal(await e.firstUsable(async () => { await wait(60); return "writer"; }, async () => { await wait(300); return "backup"; }, 20), "writer", "whoever is first");
  await assert.rejects(e.firstUsable(async () => { throw new Error("a"); }, async () => { throw new Error("b"); }, 20), /b/, "fails only when both did");
});

test("the light model's brief is used only when it meets the standard", () => {
  assert.equal(e.enhancedLooksRight(BRIEF, "video"), true);
  assert.equal(e.enhancedLooksRight(BRIEF), true, "type not set");
  assert.equal(e.enhancedLooksRight(BRIEF.replace(/\nSOUND:.*$/m, ""), "video"), false, "a missing section");
  assert.equal(e.enhancedLooksRight(BRIEF.replace("Gym Coach:", "Reference #4:"), "video"), false, "an element called by number");
  assert.equal(e.enhancedLooksRight(BRIEF.replace("The VOLTA can:", "Image 2:"), "video"), false);
  const noTimeline = BRIEF.replace(/^SHOTS:.*$/m, "SHOTS: close on the coach, then the can.");
  assert.equal(e.enhancedLooksRight(noTimeline, "video"), false, "a video needs timed beats");
  assert.equal(e.enhancedLooksRight(noTimeline, "image"), true, "a picture does not");
});

test("labels run together by the model are put back on their own lines", () => {
  const out = e.parseEnhanced(JSON.stringify({ kind: "UGC ad", prompt: BRIEF.replace(/\n/g, " ") }));
  assert.ok(out);
  for (const l of ["FORMAT:", "SOURCES OF TRUTH:", "SHOTS:", "PERFORMANCE:", "LOOK:", "SOUND:", "AVOID:"]) {
    assert.match(out.prompt, new RegExp(`(^|\n)${l}`), `${l} starts a line`);
  }
  assert.equal(e.enhancedLooksRight(out.prompt, "video"), true);
  assert.match(e.buildEnhanceInstruction({ text: "x" }), /NEVER a number/);
});

test("Enhance reads everything together, and the button cannot stay stuck", () => {
  const server = read("../lib/remix/promptEnhance.ts");
  assert.match(server, /Promise\.all\(\[\s*loadProjectElements\(userId, projectId\),\s*recentMemory\(userId\),\s*getActionCost\(/, "one round of reads");
  assert.match(server, /firstUsable\(/);
  assert.match(server, /enhancedLooksRight\(written\.prompt/);
  assert.match(server, /\{ timeout: writer\.limitMs \}/, "the model call is cut off at its limit");
  assert.match(server, /refundCreditReservation\(reservation\.reservationId, "remix prompt enhance failed"\)/);
  assert.match(read("../lib/remix/projects.ts"), /export async function loadProjectElements\(/);
  assert.match(read("../lib/remix/agentContext.ts"), /smallImages\.get\(key\)/, "a picture is shrunk once, then kept");
  const ui = read("../app/remix/studio/[projectId]/AgentPrompt.tsx");
  assert.match(ui, /setTimeout\(\(\) => limit\.abort\(\), ENHANCE_CLIENT_LIMIT_MS\)/);
  assert.match(read("../lib/remix/clientApi.ts"), /signal: init\.signal/);
});

test("nothing sits behind the bar: the canvas and the versions end above it, whatever its height", () => {
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(page, /new ResizeObserver\(measure\)/, "the dock is measured");
  assert.match(page, /"--dock-room": `\$\{dockRoom\}px`/);
  assert.match(page, /"--versions-max": `calc\(100% - \$\{dockRoom\}px - 4\.5rem\)`/);
  assert.match(page, /lg:mb-\[var\(--dock-room\)\]/);
  assert.match(page, /data-dock/);
  assert.match(read("../app/remix/studio/[projectId]/VersionList.tsx"), /lg:max-h-\[var\(--versions-max,calc\(100%-14rem\)\)\]/);
});

test("a calmer screen: the bar rests as one row, the strip under the player is short", () => {
  const ui = read("../app/remix/studio/[projectId]/AgentPrompt.tsx");
  assert.match(ui, /const open = !hasResult \|\| active;/, "always open on the first screen");
  assert.match(ui, /data-bar=\{hasResult \? \(open \? "open" : "rest"\) : "home"\}/);
  assert.match(ui, /aria-label=\{`Settings: \$\{settingsNow\}`\}/, "at rest the settings are one chip");
  assert.match(ui, /\{open && <AdChips onPick=\{pickAd\} compact=\{hasResult\} \/>\}/);
  assert.match(ui, /SHOWN_ELEMENTS_AT_REST = 3/);
  const canvas = read("../app/remix/studio/[projectId]/CanvasView.tsx");
  assert.match(canvas, /const checksOpen = showChecks;/, "the ratings open when asked");
  assert.match(canvas, /aria-expanded=\{toolsOpen\}/);
  assert.match(canvas, /\{toolsOpen && \(/);
});

test("a version made from a full brief is not named 'FORMAT: …'", () => {
  const name = label.autoVersionLabel(BRIEF);
  assert.ok(name && !/^FORMAT/i.test(name), name);
  assert.equal(label.autoVersionLabel("make it night time"), label.autoVersionLabel("FORMAT: make it night time"));
});
