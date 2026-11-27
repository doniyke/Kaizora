import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { lipsFixed, oneFinishedVideo, syncsAfterRemake, LIPS_WAIT_MS } = await import(
  new URL("../lib/remix/handOffSyncRules.ts", import.meta.url).href
);
const { LIP_SYNC_LABEL } = await import(new URL("../lib/remix/lipSyncRules.ts", import.meta.url).href);

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

type Node = { id: string; number: number; label: string | null; children: Node[] };
const node = (id: string, number: number, label: string | null = null, children: Node[] = []): Node => ({ id, number, label, children });

test("only a Decision Layer hand-off with the LIP SYNC section runs the lip sync after its remake", () => {
  assert.equal(syncsAfterRemake("decision_layer", "FORMAT: 15s\n\nLIP SYNC: Fix the lip sync. The mouth…"), true);
  assert.equal(syncsAfterRemake("decision_layer", "FORMAT: 15s\n\nSOUND: Crisp."), false);
  assert.equal(syncsAfterRemake("upload", "LIP SYNC: Fix the lip sync."), false);
  assert.equal(syncsAfterRemake("decision_layer", null), false);
});

test("Charles's hand-off of 11-26: the remake and its lip-synced copy show as ONE video", () => {
  // Staging, project 6397a6f0: one job made the remake (v1), the lip sync tool made v2 under it.
  const versions = [node("remake", 1, null, [node("synced", 2, LIP_SYNC_LABEL)])];
  assert.equal(lipsFixed(versions), true);
  assert.deepEqual(oneFinishedVideo(versions, false).map((v: Node) => v.id), ["synced"]);
});

test("while the lips are being fixed, the remake is held back", () => {
  const versions = [node("remake", 1)];
  assert.equal(lipsFixed(versions), false);
  assert.deepEqual(oneFinishedVideo(versions, true), []);
  // The lip sync didn't start (no credits, a card to press): the remake shows as before.
  assert.deepEqual(oneFinishedVideo(versions, false).map((v: Node) => v.id), ["remake"]);
});

test("later versions stay; only the hand-off's own remake makes way", () => {
  const versions = [
    node("remake", 1, null, [node("synced", 2, LIP_SYNC_LABEL), node("captions", 3, "Captions")]),
    node("next", 4),
  ];
  assert.deepEqual(oneFinishedVideo(versions, false).map((v: Node) => v.id), ["synced", "captions", "next"]);
  // A later video's own lip sync doesn't hide anything else.
  const later = [node("remake", 1), node("next", 2, null, [node("synced", 3, LIP_SYNC_LABEL)])];
  assert.equal(lipsFixed(later), false);
  assert.deepEqual(oneFinishedVideo(later, false).map((v: Node) => v.id), ["remake", "next"]);
});

test("the canvas waits up to 15 minutes for the fixed copy", () => {
  assert.equal(LIPS_WAIT_MS, 15 * 60_000);
});

test("the studio wires it: the card stays up, the list shows one video, a lip sync that didn't start lets the remake show", () => {
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(page, /const shownVersions = syncHandOff \? oneFinishedVideo\(versions, fixingLips\) : versions;/);
  assert.match(page, /versions=\{shownVersions\}/);
  assert.match(page, /fixingLips=\{fixingLips\}/);
  assert.match(page, /onLipsPending=\{holdLips\}/);
  const chat = read("../app/remix/studio/[projectId]/AgentChat.tsx");
  assert.match(chat, /if \(willSync\) onLipsPending\?\.\(true\);/);
  assert.match(chat, /if \(!lips\?\.auto \|\| lips\.auto\.status === "failed"\) onLipsPending\?\.\(false\);/);
  const canvas = read("../app/remix/studio/[projectId]/CanvasView.tsx");
  assert.match(canvas, /if \(fixingLips && job\) return <GeneratingCard job=\{job\} fixingLips \/>;/);
});
