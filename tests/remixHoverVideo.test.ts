// Charles 2026-11-14 (screen recording): the Recent creations cards stayed still on hover.
// Checked in headless Chromium on 2026-11-14 with the real React page: the old card played only
// with the pointer on the picture and never recovered from a dead (expired) link; the new card
// plays from anywhere on the card, shows a spinner while buffering, and fetches fresh links.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("one hover helper: whole card, muted from code, buffers on hover, recovers from expired links", () => {
  const h = read("../app/remix/HoverVideo.tsx");
  assert.match(h, /onPointerEnter: \(\) => start\(\),/);
  assert.match(h, /onFocus: \(\) => start\(\),/, "keyboard focus plays it too");
  assert.match(h, /v\.muted = true;\n\s+v\.defaultMuted = true;/);
  assert.match(h, /if \(v\.preload !== "auto"\) v\.preload = "auto";/);
  assert.match(h, /if \(v\.error \|\| v\.networkState === HTMLMediaElement\.NETWORK_NO_SOURCE\) \{/);
  assert.match(h, /if \(wanted\.current && v\?\.paused\) void v\.play\(\)/, "fresh links while still hovered: plays");
  assert.match(h, /export const PREVIEW_REFRESH_MS = 45 \* 60_000;/, "read again before the 1-hour links expire");
});

test("the Recent creations and Projects cards use it, with a spinner while buffering", () => {
  const prompt = read("../app/remix/studio/[projectId]/AgentPrompt.tsx");
  assert.match(prompt, /<RecentCard key=\{p\.id\} p=\{p\} onBroken=\{refreshRecent\} \/>/);
  assert.match(prompt, /useRefreshBeforeExpiry\(refresh, active\);/);
  assert.doesNotMatch(prompt, /onMouseEnter=\{\(e\) => void e\.currentTarget\.play\(\)/, "no more hover on the picture only");
  const projects = read("../app/remix/StudioProjects.tsx");
  assert.match(projects, /const \{ ref, cardHandlers, videoHandlers, loading \} = useHoverVideo\(onBroken\);/);
  assert.match(projects, /useRefreshBeforeExpiry\(refresh\);/);
  for (const src of [prompt, projects]) assert.match(src, /aria-label="Loading the video"/);
});
