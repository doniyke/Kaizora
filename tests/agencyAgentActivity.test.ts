import test from "node:test";
import assert from "node:assert/strict";

const { AGENTS, agentForKind, summarizeAgent, workerLooksStalled, describeJob } = await import(
  new URL("../lib/agency/agentActivity.ts", import.meta.url).href
);

test("every job kind belongs to exactly one agent", () => {
  const kinds = ["ingest_upload", "unpack_archive", "connector_sync", "ingest_remote", "analyze", "audit", "auto_list"];
  for (const kind of kinds) {
    assert.equal(AGENTS.filter((agent: { kinds: string[] }) => agent.kinds.includes(kind)).length, 1, kind);
  }
  assert.equal(agentForKind("analyze").key, "analysis");
  assert.equal(agentForKind("nope"), null);
});

test("an agent's status sums its job kinds", () => {
  const importer = AGENTS.find((agent: { key: string }) => agent.key === "import");
  const summary = summarizeAgent(importer, {
    ingest_upload: { running: 1, queued: 4, done_24h: 10, last_finished_at: "2026-10-16T10:00:00Z" },
    unpack_archive: { queued: 1, failed_24h: 2, last_finished_at: "2026-10-16T11:00:00Z" },
    analyze: { running: 9 },
  });
  assert.deepEqual(summary, {
    status: "working",
    running: 1,
    queued: 5,
    done_24h: 10,
    failed_24h: 2,
    last_finished_at: "2026-10-16T11:00:00Z",
  });
  assert.equal(summarizeAgent(importer, { ingest_upload: { queued: 2 } }).status, "waiting");
  assert.equal(summarizeAgent(importer, {}).status, "idle");
});

test("a stalled worker is only reported when work is waiting", () => {
  const now = Date.parse("2026-10-16T12:00:00Z");
  assert.equal(workerLooksStalled(null, 0, now), false);
  assert.equal(workerLooksStalled(null, 3, now), true);
  assert.equal(workerLooksStalled("2026-10-16T11:59:00Z", 3, now), false);
  assert.equal(workerLooksStalled("2026-10-16T11:50:00Z", 3, now), true);
});

test("finished jobs read as plain sentences", () => {
  const job = (kind: string, result: Record<string, unknown>, status = "done") => ({
    kind,
    status,
    result,
    last_error: status === "failed" ? "Stored file not found (404).\nstack" : null,
    payload: {},
  });
  assert.equal(describeJob(job("analyze", { score: 86, rights_flags: [] }), "Hero shot").text, "Analyzed Hero shot: scored 86/100");
  assert.equal(describeJob(job("analyze", { score: 71, rights_flags: ["minor"] }), "Kids").tone, "warn");
  assert.equal(describeJob(job("ingest_upload", { outcome: "duplicate" }), "a.jpg").text, "Skipped a.jpg: already in the library");
  assert.equal(describeJob(job("audit", { health: "repaired", repaired: ["bad_codec"] }), "clip.mov").text, "Repaired clip.mov");
  assert.equal(
    describeJob(job("auto_list", { listed_asset_id: "x", price_cents: 2900, published: true }), "Sneaker").text,
    "Listed Sneaker at $29.00",
  );
  const failed = describeJob(job("analyze", {}, "failed"), "broken.mp4");
  assert.equal(failed.tone, "error");
  assert.equal(failed.text, "Decision Layer agent couldn't process broken.mp4: Stored file not found (404).");
});
