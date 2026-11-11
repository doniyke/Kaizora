// The Remix page lists the creator's Remix Studio projects (v1.0 §59: projects
// persist between sessions, so they must be reopenable) and offers a blank start.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("GET /api/remix/projects: signed-in owner only, newest first with the latest result", () => {
  const route = read("../app/api/remix/projects/route.ts");
  assert.match(route, /export async function GET\(req: NextRequest\) \{\s*const auth = await requireRemixUser\(req\);/);
  assert.match(route, /listProjectsForStudio\(auth\.userId\)/);
  const v = read("../lib/remix/versions.ts");
  const fn = v.slice(v.indexOf("export async function listProjectsForStudio"));
  assert.match(fn, /const scanned = await listProjects\(userId, limit\);/, "owner-filtered list");
  assert.match(fn, /\.slice\(0, keep\)/, "empty drafts never push finished projects off the page");
  assert.match(fn, /\.eq\("owner_id", userId\)\s*\.in\("project_id", ids\)/, "versions filtered by owner too");
  assert.match(fn, /preview_url: await signedOutputUrl\(v\.output_path\)/, "short-lived links, never storage paths");
  assert.doesNotMatch(fn.slice(0, fn.indexOf("\n}\n")), /output_path: v\.output_path/);
});

test("the Remix page shows the projects and a blank start; the asset list is named for what it is", () => {
  const page = read("../app/remix/page.tsx");
  assert.match(page, /<StudioProjects \/>/);
  assert.match(page, /Ready to remix from your Library/);
  assert.doesNotMatch(page, />\s*Recent Projects\s*</, "the old label showed Library items, not projects");
  const ui = read("../app/remix/StudioProjects.tsx");
  assert.match(ui, /href="\/remix\/studio\/new"/);
  assert.match(ui, /href=\{`\/remix\/studio\/\$\{p\.id\}`\}/);
  assert.match(ui, /remixFetch<\{ projects: StudioProject\[\] \}>\("\/api\/remix\/projects"\)/);
});
