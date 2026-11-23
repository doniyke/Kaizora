// Gaps found in the 2026-10-28 scope re-check (G1–G5) and their fixes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/projectRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("G1: the creator chooses priority by ordering references (§5)", () => {
  const projects = read("../lib/remix/projects.ts");
  const fn = projects.slice(projects.indexOf("export async function reorderReferences"), projects.indexOf("/** Maps an error from this module"));
  assert.match(fn, /await ownedProject\(userId, assertUuid\(projectId, "project id"\)\)/, "owner only");
  assert.match(fn, /ids\.length !== current\.size \|\| new Set\(ids\)\.size !== ids\.length \|\| ids\.some\(\(id\) => !current\.has\(id\)\)/, "exactly this project's references, once each");
  assert.match(fn, /throw new ProjectError\(409/);
  assert.match(fn, /\.update\(\{ position \}\)\s*\.eq\("id", id\)\s*\.eq\("project_id", project\.id\)/);
  const route = read("../app/api/remix/projects/[id]/references/route.ts");
  assert.match(route, /export async function PATCH[\s\S]*requireRemixUser[\s\S]*reorderReferences\(auth\.userId, id, body\?\.order\)/);
  const stack = read("../app/remix/studio/[projectId]/ReferenceStack.tsx");
  // The studio no longer shows reorder buttons: the order references are added in sets priority.
  // Reordering stays available through the API above.
  assert.doesNotMatch(stack, /Move \$\{ref\.media_type/);
});

test("G2: the Decision Layer's suggested price is kept as a listing suggestion, never a charge (§2C)", () => {
  assert.deepEqual(rules.cleanDecisionLayerPricing("$12.50", { honestPricing: { low: 9 } }), { suggested_price: 12.5, honest_low: 9 });
  assert.deepEqual(rules.cleanDecisionLayerPricing(undefined, { honestPricing: { low: "4.99" } }), { suggested_price: null, honest_low: 4.99 });
  assert.equal(rules.cleanDecisionLayerPricing(undefined, undefined), null);
  assert.equal(rules.cleanDecisionLayerPricing("abc", { honestPricing: { low: -3 } }), null, "nonsense and negatives dropped");
  assert.equal(rules.cleanDecisionLayerPricing(1e9, null), null, "absurd values dropped");

  const projects = read("../lib/remix/projects.ts");
  assert.match(projects, /dlPricing = cleanDecisionLayerPricing\(dl\.suggestedPrice, dl\.evaluation\)/);
  // A database without the new column still creates the project.
  assert.match(projects, /if \(pricingError\) console\.warn\(/);
  assert.doesNotMatch(projects, /decision_layer_pricing[\s\S]{0,80}reserveCredits/, "never touches credits");
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(page, /suggestedPrice: session\.suggestedPrice,\s*evaluation: session\.evaluation,/);
  assert.match(page, /It is not a credit charge\./);
  const save = read("../lib/remix/saveVersion.ts");
  assert.match(save, /decisionLayerPricing: project\.decision_layer_pricing/);
  assert.match(read("../supabase/migrations/20261105_remix_dl_pricing.sql"), /add column if not exists decision_layer_pricing jsonb/);
});

test("G3: every reference shows where it came from (§5)", () => {
  const stack = read("../app/remix/studio/[projectId]/ReferenceStack.tsx");
  const fn = stack.slice(stack.indexOf("function sourceLabel"));
  // The creator's own upload is the default and carries no label; every other source is named.
  for (const label of ['"your asset"', '"licensed"', '"agency library"', '"decision layer"']) assert.ok(fn.includes(label), label);
  assert.match(stack, /\{sourceLabel\(ref\) && <span className="text-gray-400"> · \{sourceLabel\(ref\)\}<\/span>\}/);
});

test("G4: no alert() anywhere in Remix pages (§2F: use showGlobalToast)", () => {
  const root = fileURLToPath(new URL("../app/remix", import.meta.url));
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(name)) files.push(p);
    }
  };
  walk(root);
  const offenders = files.filter((f) => /(^|[^.\w])alert\(/.test(readFileSync(f, "utf8")));
  assert.deepEqual(offenders, []);
});

test("G5: remixing from the Library opens the Remix Studio directly, for image, video and audio", () => {
  // Charles 2026-11-11: the Select mode page is gone ("users have to go through too many pages").
  const picker = read("../app/remix/select-mode/[id]/page.tsx");
  assert.match(picker, /redirect\(`\/remix\/studio\/new\?asset=\$\{encodeURIComponent\(id\)\}`\)/, "old links open the studio");
  assert.doesNotMatch(picker, /use client|SELECT MODE|allModes/);
  for (const page of ["../app/library/page.tsx", "../app/remix/page.tsx"]) {
    assert.match(read(page), /router\.push\(`\/remix\/studio\/new\?asset=\$\{asset\.id\}`\)/);
    assert.doesNotMatch(read(page), /select-mode/);
  }
  // The navbar's places live in siteNav.ts since 2026-11-21 (shared with the side panel).
  assert.match(read("../app/components/siteNav.ts"), /label: "Remix Studio", href: "\/remix\/studio\/new\?resume=1"/, "the navbar opens the studio itself, back on the project being worked on");
  assert.match(read("../app/components/kaizora/SidePanel.tsx"), /label: "Remix Studio", icon: Clapperboard, href: REMIX_STUDIO_HREF/, "and so does the side panel");
  assert.match(read("../lib/remix/studioPaths.ts"), /export const REMIX_STUDIO_HREF = "\/remix\/studio\/new\?resume=1";/);
  // The vault (originals, remixes, purchased) is inside the studio; rights are checked by the server when adding.
  const vault = read("../app/remix/studio/[projectId]/VaultPicker.tsx");
  assert.match(vault, /purchased_assets/);
  assert.match(vault, /\/references`, \{ body: \{ assetId: a\.id \} \}/);
  assert.match(read("../lib/remix/projects.ts"), /if \(!lookup\.rights\.canRemix\)/, "rights still decide");
  // Opening the studio again returns to the empty project instead of making another.
  assert.match(read("../app/api/remix/projects/route.ts"), /reuseBlank === true[\s\S]*latestBlankProject\(auth\.userId\)/);
  // Library audio is accepted as a reference.
  assert.match(read("../lib/remix/projects.ts"), /const media = lookup\.asset\.content_type as ReferenceMedia \| null;/);
});

test("Library item page: AI remixes are labelled, never shown as crops; stems for the owner only", () => {
  const page = read("../app/assets/[id]/page.tsx");
  assert.match(page, /asset\.remix_type === "ai_project" && \([\s\S]*Made in Remix Studio/);
  assert.match(page, /currentUserId === asset\.owner_id &&\s*Array\.isArray\(asset\.remix_data\?\.stems\)/, "stems only for the owner");
  assert.match(page, /separated from this mix by AI, not regenerated/);
  // "Rotated: undefined°" can't happen: transform details need real transform fields.
  assert.match(page, /typeof asset\.remix_data\.rotation === "number" &&\s*asset\.remix_data\.rotation !== 0/);
  assert.match(page, /typeof asset\.remix_data\.scale === "number" && asset\.remix_data\.scale !== 100/);
});

test("Listing price starts from the Decision Layer suggestion (never charged, editable)", () => {
  const page = read("../app/creator/assets/[id]/page.tsx");
  assert.match(page, /a\.remix_data\?\.decisionLayerPricing\?\.suggested_price \?\? a\.remix_data\?\.decisionLayerPricing\?\.honest_low/);
  assert.match(page, /a\.price_cents \? \(a\.price_cents \/ 100\)\.toFixed\(2\) : typeof dlPrice === "number"/, "an existing price always wins");
  assert.match(page, /Decision Layer suggested this price for the remix\. Change it if you like; nothing is charged\./);
});
