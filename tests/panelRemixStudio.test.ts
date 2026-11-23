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
  assert.match(items, /return \[\s+\{ key: "studio", label: "Remix Studio", icon: Clapperboard, href: "\/remix\/studio\/new\?resume=1", gated: true/);
  assert.match(items, /\{ key: "projects", label: "Projects"/);
  // The landing page is the studio's front door: it marks the Remix Studio.
  assert.match(read("../app/page.tsx"), /landingCreateItems\(\{ studioActive: true \}\)/);
  // In the studio: the same name, marked, and a click starts a new one.
  const studio = read("../app/remix/studio/[projectId]/StudioNav.tsx");
  assert.match(studio, /\{ key: "studio", label: "Remix Studio", icon: Clapperboard, active: true, onClick: onHome \}/);
  assert.doesNotMatch(studio, /label: "Create"/);
});
