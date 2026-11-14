import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

function routes(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (statSync(join(root, rel)).isDirectory()) return routes(rel);
    return name === "route.ts" ? [rel] : [];
  });
}

const remixRoutes = routes("app/api/remix");
const HANDLER = /export async function (GET|POST|PATCH|PUT|DELETE)\b/g;

test("every remix API handler authenticates before doing anything", () => {
  assert.ok(remixRoutes.length >= 17);
  for (const file of remixRoutes) {
    const src = read(file);
    const handlers = src.match(HANDLER)?.length ?? 0;
    assert.ok(handlers > 0, file);
    if (file.endsWith("worker/route.ts")) {
      assert.match(src, /x-kaizora-worker-secret/, file);
      continue;
    }
    const guards = (src.match(/await requireRemixUser\(req\)/g) || []).length;
    assert.equal(guards, handlers, `${file}: ${guards} auth checks for ${handlers} handlers`);
  }
});

test("no remix route takes the user id from the request", () => {
  for (const file of remixRoutes) {
    const src = read(file);
    assert.doesNotMatch(src, /body\??\.(userId|user_id|ownerId|owner_id)/, file);
    assert.doesNotMatch(src, /searchParams\.get\(["'](userId|user_id)/, file);
  }
});

test("errors never leak internals to the client", () => {
  const projects = read("lib/remix/projects.ts");
  assert.match(projects, /error: "Something went wrong\. Please try again\."/);
  for (const file of remixRoutes.filter((f) => !f.endsWith("worker/route.ts"))) {
    assert.doesNotMatch(read(file), /error\.stack|String\(error\)\s*}/, file);
  }
});

test("studio client code never touches the service role", () => {
  const dir = "app/remix/studio/[projectId]";
  for (const name of readdirSync(join(root, dir))) {
    const src = read(`${dir}/${name}`);
    assert.doesNotMatch(src, /supabaseServer|supabaseAdmin|SERVICE_ROLE/, name);
  }
});

test("stored outputs, references and DNA inputs are checked by their bytes", () => {
  assert.match(read("lib/remix/outputStorage.ts"), /const sniffed = expectMedia\(buffer, kind\);\n  if \(!sniffed\) throw/);
  assert.match(read("lib/remix/projects.ts"), /if \(!expectMedia\(bytes, media\)\) throw new ProjectError\(415/);
  assert.match(read("lib/remix/dna.ts"), /const sniffed = expectMedia\(bytes, isAudio \? "audio" : "image"\);/);
});

test("FFmpeg is only run without a shell", () => {
  for (const file of ["lib/remix/ffmpeg.ts", "lib/remix/videoFrames.ts"]) {
    const src = read(file);
    assert.match(src, /execFile\(/, file);
    assert.doesNotMatch(src, /\bexec\(|execSync\(|spawn\([^)]*shell:\s*true/, file);
  }
});

test("heavy media work is limited to one job per user", () => {
  const lib = read("lib/remix/variants.ts");
  assert.match(lib, /return oneAtATime\(userId, \(\) => cropVersion/);
  assert.match(lib, /return oneAtATime\(userId, \(\) => extractStills/);
  assert.match(lib, /new ProjectError\(429/);
});

test("variant and still files expire with the 30-day cleanup", () => {
  // The cleanup removes any remix-outputs object that is not a saved version's main file.
  const sql = read("supabase/migrations/20261030_remix_output_retention.sql");
  assert.match(sql, /left join public\.remix_versions v on v\.output_path = o\.name/);
  assert.match(sql, /and \(v\.id is null or v\.saved_asset_id is null\)/);
});

// ── 8.6 Accessibility guards for the studio ─────────────────

test("studio text meets contrast and size minimums on black", () => {
  const dir = "app/remix/studio/[projectId]";
  for (const name of readdirSync(join(root, dir))) {
    const src = read(`${dir}/${name}`);
    // gray-500 and darker fall under 4.5:1 on black; under 10px is unreadable.
    assert.doesNotMatch(src, /\btext-gray-(500|600|700|800)\b/, name);
    assert.doesNotMatch(src, /text-\[[5-9]px\]/, name);
  }
});

test("studio images have alt text and status changes are announced", () => {
  const dir = "app/remix/studio/[projectId]";
  for (const name of readdirSync(join(root, dir))) {
    const src = read(`${dir}/${name}`);
    for (const img of src.match(/<img\b[^>]*>/g) || []) assert.match(img, /\balt=/, `${name}: ${img}`);
  }
  assert.match(read(`${dir}/ReferenceStack.tsx`), /<div role="status" aria-live="polite">\r?\n\s*<DnaStatusText/);
  assert.match(read(`${dir}/GeneratingCard.tsx`), /role="status" aria-live="polite"/, "the waiting screen announces each step");
  assert.match(read(`${dir}/CanvasView.tsx`), /role="alert"/);
});

test("icon-only buttons have an accessible name", () => {
  const dir = "app/remix/studio/[projectId]";
  for (const name of readdirSync(join(root, dir))) {
    const src = read(`${dir}/${name}`);
    for (const m of src.matchAll(/<button\b([^>]*)>\s*(<[A-Z]\w+[^>]*\/>)\s*<\/button>/g)) {
      assert.match(m[1], /aria-label=/, `${name}: icon-only button without a label`);
    }
  }
});

// ── Decision Layer hand-off → Remix Canvas ──────────────────

test("Decision Layer's unchanged hand-off route opens the new studio", () => {
  // DL itself still pushes to /remix/studio/regenerate/new with kaizora_remix_session.
  const dl = read("app/decision-layer/page.tsx");
  assert.match(dl, /router\.push\("\/remix\/studio\/regenerate\/new"\)/);
  assert.match(dl, /"kaizora_remix_session"/);
  // That static route (wins over regenerate/[id]) forwards to the canvas…
  assert.match(read("app/remix/studio/regenerate/new/page.tsx"), /redirect\("\/remix\/studio\/new\?from=decision-layer"\)/);
  // …which reads the same session key and creates a decision_layer project.
  const canvas = read("app/remix/studio/[projectId]/page.tsx");
  assert.match(canvas, /sessionStorage\.getItem\("kaizora_remix_session"\)/);
  assert.match(canvas, /source: "decision_layer"/);
  assert.match(canvas, /search\.get\("from"\) === "decision-layer"/);
});

// ── Deploy: FFmpeg is bundled into the remix routes ─────────

test("next.config bundles ffmpeg/ffprobe for every remix route and ai-generate", () => {
  const config = read("next.config.ts");
  assert.match(config, /"\/api\/remix\/": \[\.\.\.FFMPEG_BINARIES[,\]]/);
  assert.match(config, /"\/api\/ai-generate": FFMPEG_BINARIES/);
  assert.match(config, /"\.\/node_modules\/ffmpeg-static\/\*\*\/\*"/);
  assert.match(config, /"\.\/node_modules\/ffprobe-static\/\*\*\/\*"/);
});

// ── T1 live edge-case findings (regressions) ────────────────

test("T1: length limits allow encoder padding but still refuse real overruns", async () => {
  const pr = await import(new URL("../lib/remix/projectRules.ts", import.meta.url).href);
  assert.equal(pr.audioReferenceProblem(1000, 300.03), null, "a 5:00 MP3 measures 300.03s");
  assert.match(pr.audioReferenceProblem(1000, 301) ?? "", /5 minutes or shorter/);
  assert.equal(pr.videoReferenceProblem(1000, 30.04), null);
  assert.match(pr.videoReferenceProblem(1000, 31) ?? "", /30 seconds or shorter/);
});

test("T1: a bad image file at DNA is the creator's error (4xx), not a server error", () => {
  const dna = read("lib/remix/dna.ts");
  assert.match(dna, /if \(!sniffed\) throw new ProjectError\(415,/);
  assert.match(dna, /err instanceof ProjectError \? err\.status : 502/);
});

test("T1: role/media fit is checked before voice consent", () => {
  const projects = read("lib/remix/projects.ts");
  const add = projects.slice(projects.indexOf("export async function addReference"));
  assert.ok(add.indexOf("roleFitsMedia(") < add.indexOf("Confirm you are the speaker"), "role fit first");
});
