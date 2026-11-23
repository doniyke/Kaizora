// Charles 2026-11-23: "Slight confusion on the difference between the Create page and the Remix Studio page",
// then "The title of the card is Create so it may be better to have the Remix Studio also we'll be adding the
// cinema studio as well". The panel's Create group names its studios; no item called "Create".
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("the Create group starts with the Remix Studio, everywhere; no separate Create item", () => {
  const panel = read("../app/components/kaizora/SidePanel.tsx");
  const items = panel.slice(panel.indexOf("export function landingCreateItems"), panel.indexOf("export function makeItems"));
  assert.doesNotMatch(items, /label: "Create"/);
  assert.match(items, /return \[\s+\{ key: "studio", label: "Remix Studio", icon: Clapperboard, href: REMIX_STUDIO_HREF, gated: true/);
  assert.match(items, /\{ key: "projects", label: "Projects"/);
  // The landing page is the studio's front door: it marks the Remix Studio.
  assert.match(read("../app/page.tsx"), /landingCreateItems\(\{ studioActive: true \}\)/);
  // In the studio: the same name, marked, and a click starts a new one.
  const studio = read("../app/remix/studio/[projectId]/StudioNav.tsx");
  assert.match(studio, /\{ key: "studio", label: "Remix Studio", icon: Clapperboard, active: true, onClick: onHome \}/);
  assert.doesNotMatch(studio, /label: "Create"/);
});

test("every link named Remix Studio opens the studio, not Projects (Charles 2026-11-23)", () => {
  assert.match(read("../lib/remix/studioPaths.ts"), /export const REMIX_STUDIO_HREF = "\/remix\/studio\/new\?resume=1";/);
  const job = read("../app/creator/jobs/[id]/page.tsx");
  assert.match(job, /<Link href=\{REMIX_STUDIO_HREF\}[^>]*>\s+Open Remix Studio/);
  assert.match(job, /Make it in the <Link href=\{REMIX_STUDIO_HREF\} className="underline">Remix Studio<\/Link>/);
  assert.match(read("../app/campaigns/[id]/page.tsx"), /<Link href=\{REMIX_STUDIO_HREF\} className="text-gray-300 underline hover:text-white">\s+Remix Studio/);
  // "/remix" stays where the words say Projects (the panel's Projects item).
  assert.match(read("../app/components/kaizora/SidePanel.tsx"), /\{ key: "projects", label: "Projects", icon: FolderOpen, href: "\/remix"/);
});
