import test from "node:test";
import assert from "node:assert/strict";

const { buildVersionTree, summarizeChecks, blueprintToInput, cleanVersionLabel } = await import(
  new URL("../lib/remix/versionRules.ts", import.meta.url).href
);
const { blueprintInputSchema, buildBlueprint } = await import(
  new URL("../lib/remix/blueprintRules.ts", import.meta.url).href
);

const row = (id: string, parent: string | null, minute: number) => ({
  id,
  parent_version_id: parent,
  created_at: `2026-10-27T10:${String(minute).padStart(2, "0")}:00Z`,
});

test("versions form branches, numbered in creation order", () => {
  const tree = buildVersionTree([
    row("v3", "v1", 3),
    row("v1", null, 1),
    row("v2", "v1", 2),
    row("v4", "v2", 4),
  ]);
  assert.equal(tree.length, 1);
  const v1 = tree[0];
  assert.equal(v1.number, 1);
  assert.deepEqual(v1.children.map((c: { id: string }) => c.id), ["v2", "v3"]);
  assert.equal(v1.children[0].children[0].id, "v4");
  assert.equal(v1.children[0].children[0].number, 4);
});

test("a version whose parent is gone becomes a root instead of disappearing", () => {
  const tree = buildVersionTree([row("v1", null, 1), row("v9", "deleted", 2)]);
  assert.deepEqual(tree.map((n: { id: string }) => n.id), ["v1", "v9"]);
});

test("check summary counts pass, weak and not evaluated", () => {
  assert.deepEqual(
    summarizeChecks({
      face: { verdict: "weak" },
      hair: { verdict: "pass" },
      logo: { verdict: "not_evaluated" },
      odd: {},
    }),
    { pass: 1, weak: 1, notEvaluated: 2, weakElements: ["face"] },
  );
  assert.deepEqual(summarizeChecks(null), { pass: 0, weak: 0, notEvaluated: 0, weakElements: [] });
});

test("'Make changes' input round-trips to the same blueprint", () => {
  const ref = { id: "a", role: "character", position: 0, media_type: "image", dna_status: "ready",
    dna: { identity: { face: "oval" } } };
  const input = blueprintInputSchema.parse({
    keep: ["face", "clothing"],
    change: { location: "Tokyo", time_of_day: "night" },
    add: ["rain"],
    instruction: "walking",
    fidelity: 80,
    output: { aspectRatio: "16:9", resolution: "2K" },
  });
  const first = buildBlueprint(input, [ref]);
  assert.equal(first.ok, true);

  const back = blueprintToInput(first.blueprint);
  assert.deepEqual(back, input);
  const second = buildBlueprint(blueprintInputSchema.parse(back), [ref]);
  assert.deepEqual(second.blueprint, first.blueprint);
});

test("labels are trimmed and capped; null clears; junk is rejected", () => {
  assert.equal(cleanVersionLabel("  final  "), "final");
  assert.equal(cleanVersionLabel("x".repeat(100))?.length, 80);
  assert.equal(cleanVersionLabel("   "), null);
  assert.equal(cleanVersionLabel(null), null);
  assert.equal(cleanVersionLabel(42), undefined);
});
