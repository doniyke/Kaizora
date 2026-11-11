import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const rules = await import(new URL("../lib/remix/agentApiRules.ts", import.meta.url).href);
const keys = await import(new URL("../lib/agency/apiKeys.ts", import.meta.url).href);
const server = readFileSync(new URL("../lib/agency/mcpServer.ts", import.meta.url), "utf8");
const api = readFileSync(new URL("../lib/remix/agentApi.ts", import.meta.url), "utf8");

const OWNER = "11111111-1111-4111-8111-111111111111";
const PROJECT = "22222222-2222-4222-8222-222222222222";

test("remix:write is its own scope and never on by default", () => {
  assert.ok(keys.isApiKeyScope("remix:write"));
  assert.match(keys.API_KEY_SCOPES["remix:write"], /explicit confirm/);
  assert.equal(keys.DEFAULT_API_KEY_SCOPES.includes("remix:write"), false);
});

test("every action tool needs remix:write; confirm has its own, stricter limit", () => {
  const writeBlock = server.slice(server.indexOf("function registerRemixWriteTools"));
  for (const tool of ["create_remix_project", "create_reference_upload", "add_remix_reference", "analyze_remix_reference", "estimate_remix_job", "request_remix_revision", "confirm_remix_job"]) {
    assert.ok(writeBlock.includes(`"${tool}"`), `${tool} is registered`);
  }
  assert.match(writeBlock, /const action: RemixToolAccess = \{ scope: "remix:write", limiter: remixActionLimiter \}/);
  assert.match(writeBlock, /const confirmAccess: RemixToolAccess = \{ scope: "remix:write", limiter: remixConfirmLimiter \}/);
  assert.match(writeBlock, /agentConfirmJob\(auth\.ownerId, args\)[\s\S]*confirmAccess,/);
  assert.match(server, /if \(!auth\.scopes\.has\(access\.scope\)\)/);
  // Read tools keep the read scope by default.
  assert.match(server, /access: RemixToolAccess = READ_ACCESS/);
});

test("the paid tool says it spends credits and needs the user's approval", () => {
  const confirm = server.slice(server.indexOf('"confirm_remix_job",'));
  assert.match(confirm, /SPENDS CREDITS\. Only call this after your user approved the estimate/);
  assert.match(confirm, /confirm: z\.literal\(true\)/);
  assert.match(server, /Nothing is charged\. Show the estimate to your user/);
});

test("audit lines carry ids and the approved amount, never prompts or links", () => {
  assert.match(server, /\["project_id", "job_id", "version_id", "plan_id", "reference_id", "asset_id", "library_asset_id", "subject_id", "expected_max_credits", "expected_credits"\]/);
  assert.doesNotMatch(server.slice(server.indexOf("const resources"), server.indexOf("const audit")), /plan"|instruction|upload_url|changes/);
});

test("uploads go to a random name in the caller's own folder, with the studio's size limits", () => {
  assert.equal(rules.agentUploadPath(OWNER, "image/png", "abc"), `${OWNER}/agent-abc.png`);
  assert.equal(rules.agentUploadPath(OWNER, "audio/mpeg", "x"), `${OWNER}/agent-x.mp3`);
  assert.equal(rules.referenceUploadInput.safeParse({ project_id: PROJECT, content_type: "application/pdf" }).success, false);
  assert.equal(rules.referenceUploadInput.safeParse({ project_id: PROJECT, content_type: "video/mp4" }).success, true);
  assert.equal(rules.uploadSizeProblem("image", 20 * 1024 * 1024), null);
  assert.match(rules.uploadSizeProblem("image", 20 * 1024 * 1024 + 1), /20MB or smaller/);
  assert.equal(rules.uploadSizeProblem("video", 50 * 1024 * 1024), null);
  assert.match(rules.uploadSizeProblem("application", 10), /Only images, videos and audio/);
});

test("an upload_path outside the caller's folder is refused before anything is looked up or removed", () => {
  const add = api.slice(api.indexOf("export async function agentAddReference"));
  const own = add.indexOf("startsWith(`${ownerId}/`)");
  assert.ok(own > 0 && own < add.indexOf("uploadedFileInfo("), "ownership first");
  assert.ok(own < add.indexOf(".remove(["), "never removes someone else's file");
  assert.match(add, /input\.upload_path\.includes\("\.\."\)/);
});

test("a reference is exactly one of an asset, a library file or an upload", () => {
  const ok = (v: object) => rules.addReferenceInput.safeParse({ project_id: PROJECT, ...v }).success;
  assert.equal(ok({ asset_id: PROJECT }), true);
  assert.equal(ok({ library_asset_id: PROJECT, rights_confirmed: true }), true);
  assert.equal(ok({ upload_path: `${OWNER}/agent-a.png`, rights_confirmed: true }), true);
  assert.equal(ok({}), false);
  assert.equal(ok({ asset_id: PROJECT, upload_path: "x" }), false);
  assert.equal(ok({ asset_id: PROJECT, library_asset_id: PROJECT }), false);
  assert.equal(ok({ asset_id: PROJECT, extra: 1 }), false, "unknown fields refused");
});

test("agency library files: own library only, ready, supported media, rights confirmed, never listed", () => {
  const projects = readFileSync(new URL("../lib/remix/projects.ts", import.meta.url), "utf8");
  const fn = projects.slice(projects.indexOf("async function agencyLibraryReference"), projects.indexOf("/** A file the user uploaded"));
  assert.match(fn, /if \(rightsConfirmed !== true\)[\s\S]*throw new ProjectError\(422/);
  assert.match(fn, /\.eq\("id", libraryAssetId\)\s*\.eq\("owner_id", userId\)/, "only the caller's own library");
  assert.match(fn, /if \(data\.status !== "ready"\)/);
  assert.match(fn, /isSupportedReferenceMedia\(media\)/);
  assert.match(fn, /mediaDuration\(data\.storage_bucket, data\.storage_path, media\)/, "video/audio length and size limits");
  assert.match(fn, /ownership: "external",\s*rights_confirmed: true/, "counts like an upload: remixes of it are never listed");
  assert.match(projects, /: input\.libraryAssetId !== undefined\s*\? await agencyLibraryReference\(userId, assertUuid\(input\.libraryAssetId/);
  // The library's own rights warnings reach the agent.
  assert.deepEqual(
    rules.describeRightsFlags(["identifiable_person", "made_up"], { identifiable_person: "Recognizable person — needs a model release" }),
    ["Recognizable person — needs a model release", "made_up"],
  );
  assert.deepEqual(rules.describeRightsFlags(null, {}), []);
  assert.match(api, /rights_warnings: rightsWarnings/);
});

test("a revision starts from the version's plan and only changes what the agent sends", () => {
  const base = { keep: ["face"], change: { location: "beach" }, fidelity: 80, output: { type: "image" }, campaign: { name: "x" } };
  const merged = rules.mergeRevision(base, { change: { location: "city" }, instruction: "rainy" });
  assert.deepEqual(merged.keep, ["face"]);
  assert.deepEqual(merged.change, { location: "city" });
  assert.equal(merged.instruction, "rainy");
  assert.equal(merged.fidelity, 80);
  assert.equal("campaign" in merged, false, "a revision is its own run");
  assert.deepEqual(rules.unknownRevisionFields({ change: {}, owner_id: "x", project_id: "y" }), ["owner_id", "project_id"]);
  assert.match(api, /if \(unknown\.length\) throw new ProjectError\(400/);
  // Still only an estimate: the revision must be confirmed like any job.
  assert.match(api, /return estimatePlan\(ownerId, project_id, mergeRevision\(refineInput as Record<string, unknown>, changes\), version_id\)/);
});

test("confirm starts the worker right away, only for a newly created job", () => {
  assert.match(server, /if \(result\.newly_created\) \{\s*after\(async \(\) => \{\s*try \{\s*await runRemixWorker/);
});
