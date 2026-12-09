import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const sr = await import(new URL("../lib/remix/stemRules.ts", import.meta.url).href);
const pricing = await import(new URL("../lib/creditPricing.ts", import.meta.url).href);
const catalog = await import(new URL("../lib/remix/modelCatalog.ts", import.meta.url).href);
const presets = await import(new URL("../lib/remix/presets.ts", import.meta.url).href);

const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("4-stem and 6-stem requests match the verified fal-ai/demucs schema", () => {
  assert.deepEqual(sr.buildDemucsInput("https://x/a.mp3", "four"), {
    audio_url: "https://x/a.mp3",
    model: "htdemucs",
    stems: ["vocals", "drums", "bass", "other"],
    output_format: "mp3",
  });
  const six = sr.buildDemucsInput("https://x/a.mp3", "six");
  assert.equal(six.model, "htdemucs_6s");
  assert.deepEqual([...six.stems].sort(), ["bass", "drums", "guitar", "other", "piano", "vocals"]);
  assert.equal(catalog.DEMUCS_STEMS.endpoint, "fal-ai/demucs");
  assert.equal(catalog.DEMUCS_STEMS.costUsdPerSecond, 0.0007);
});

test("only the two stem modes are accepted", () => {
  assert.ok(sr.isStemMode("four") && sr.isStemMode("six"));
  for (const bad of ["4", "five", "", null, undefined, { mode: "four" }]) assert.equal(sr.isStemMode(bad), false);
});

test("provider output: every requested stem must be an https URL, or the run fails", () => {
  const ok = sr.parseDemucsOutput(
    { vocals: { url: "https://v.fal.media/v.mp3" }, drums: { url: "https://v.fal.media/d.mp3" }, bass: { url: "https://v.fal.media/b.mp3" }, other: { url: "https://v.fal.media/o.mp3" } },
    "four",
  );
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.urls.map(([s]: [string]) => s), ["vocals", "drums", "bass", "other"]);

  const missing = sr.parseDemucsOutput({ vocals: { url: "https://v/v.mp3" } }, "four");
  assert.equal(missing.ok, false);
  assert.match(missing.error, /no drums track/);

  const insecure = sr.parseDemucsOutput(
    { vocals: { url: "http://v/v.mp3" }, drums: { url: "https://v/d.mp3" }, bass: { url: "https://v/b.mp3" }, other: { url: "https://v/o.mp3" } },
    "four",
  );
  assert.equal(insecure.ok, false);
  assert.equal(sr.parseDemucsOutput(null, "four").ok, false);
  // 6 stems needs guitar and piano too.
  assert.equal(sr.parseDemucsOutput(ok.ok ? Object.fromEntries(ok.urls.map(([s, u]: [string, string]) => [s, { url: u }])) : {}, "six").ok, false);
});

test("stems are stored beside their version and file names round-trip", () => {
  assert.equal(sr.stemPath("owner", "ver", "vocals"), "owner/stems/ver/vocals.mp3");
  assert.equal(sr.stemFromFile("drums.mp3"), "drums");
  for (const bad of ["drums.wav", "evil.mp3", "../vocals.mp3", "vocals.mp3.exe"]) assert.equal(sr.stemFromFile(bad), null);
  assert.deepEqual(
    sr.sortStems([{ stem: "other" }, { stem: "piano" }, { stem: "vocals" }]).map((s: { stem: string }) => s.stem),
    ["vocals", "piano", "other"],
  );
});

test("a split has its own flat, superadmin-editable price", () => {
  assert.equal(sr.STEMS_ACTION_KEY, "remix_project_stems");
  assert.equal(pricing.getFallbackCreditCost("remix_project_stems"), 54, "a built-in price: never free (Charles 2026-11-15: we can't ever lose on credits); 10 × 5.4 since the repricing");
});

test("honest wording: AI separation with bleed, not regeneration", () => {
  assert.match(sr.STEMS_NOTE, /separated from this mix by AI, not regenerated/);
  assert.match(sr.STEMS_NOTE, /bleed/);
  const producer = presets.REMIX_PRESETS?.find?.((p: { id: string }) => p.id === "music_producer") ?? null;
  const text = producer ? producer.unsupported.join(" ") : src("../lib/remix/presets.ts");
  assert.match(text, /Stems can be split from a finished result by AI separation/);
  assert.doesNotMatch(text, /Stem separation and arrangement editing are not supported/);
});

test("server: credits reserved before the call, refunded on any failure, no re-charge for existing stems", () => {
  const s = src("../lib/remix/stems.ts");
  assert.ok(s.indexOf("reserveCredits(") < s.indexOf("fal.subscribe("), "reserve before the provider call");
  assert.match(s, /catch \(error\)[\s\S]*refundCreditReservation\(reservation\.reservationId/);
  assert.match(s, /if \(existing\.length > 0\) return \{ stems: existing, charged: 0 \}/);
  assert.ok(s.includes("if (!accepts(media, data.media_type))"), "only audio (or video when a tool allows it)");
  assert.ok(s.includes('const accepts = (media: SourceMedia, type: unknown) => type === "audio" || (media === "audio_or_video" && type === "video");'));
  assert.match(s, /seconds > MAX_STEM_SECONDS/);
  assert.match(s, /expectMedia\(buffer, "audio"\)/);
  // Credits only through lib/credits.
  assert.doesNotMatch(s, /from\("(user_credits|credit_transactions)"\)/);
});

test("stems are saved with the Library copy, and never break the save", () => {
  assert.equal(sr.libraryStemPath("owner", "asset", "bass"), "remixed/owner/asset_stems/bass.mp3");
  const save = src("../lib/remix/saveVersion.ts");
  // New saves copy stems only after the asset is fully saved (outside the rollback block).
  assert.ok(save.lastIndexOf("rollbackSavedAsset(assetId, storagePath)") < save.lastIndexOf("withStems(version.media_type"));
  // An earlier save without stems gets them on the next save.
  assert.match(save, /data\.stems\?\.length \? data\.stems\.length : await withStems/);
  assert.match(save, /if \(mediaType !== "audio"\) \{[\s\S]*?saveUpscalesToAsset[\s\S]*?return 0;/, "image and video results copy upscales, not stems");
  const stems = src("../lib/remix/stems.ts");
  // Stems split after saving join the saved copy.
  assert.match(stems, /if \(v\.savedAssetId\) await saveStemsToAsset\(v\.ownerId, v\.key, v\.savedAssetId\)/);
  assert.match(stems, /remix_data: \{ \.\.\.\(\(asset\.remix_data as Record<string, unknown>\) \|\| \{\}\), stems: sortStems\(saved\) \}/);
});

test("only one split per result runs at a time, across servers", () => {
  assert.equal(sr.stemLockPath("o", "v"), "o/stems/v/.lock");
  assert.equal(sr.stemFromFile(".lock"), null, "the marker is never listed as a stem");
  const now = Date.parse("2026-10-28T12:00:00Z");
  assert.equal(sr.isStaleStemLock("2026-10-28T11:58:00Z", now), false, "a live split keeps its marker");
  assert.equal(sr.isStaleStemLock("2026-10-28T11:45:00Z", now), true, "a dead run's marker can be taken over");
  assert.equal(sr.isStaleStemLock(undefined, now), true);
  assert.equal(sr.isStaleStemLock("garbage", now), true);

  const s = src("../lib/remix/stems.ts");
  assert.match(s, /upload\(path, body, \{ contentType: "application\/json", upsert: false \}\)/, "create-only: storage refuses a second holder");
  const take = s.indexOf("await takeStemLock(");
  assert.ok(take > 0 && take < s.indexOf("reserveCredits("), "marker taken before any credits are reserved");
  assert.match(s, /throw new ProjectError\(409, "These stems are already being split/);
  assert.match(s, /finally \{\s*await supabaseAdmin\.storage\.from\(REMIX_OUTPUTS_BUCKET\)\.remove\(\[stemLockPath/);
});

test("uploaded tracks can be split too, only with remix rights", () => {
  assert.equal(sr.referenceStemKey("abc"), "ref-abc");
  assert.equal(sr.stemPath("o", sr.referenceStemKey("abc"), "vocals"), "o/stems/ref-abc/vocals.mp3", "kept apart from result stems");
  const s = src("../lib/remix/stems.ts");
  assert.match(s, /data\.ownership === "external" && !data\.rights_confirmed[\s\S]*throw new ProjectError\(403/);
  assert.match(s, /lookupRemixRights\(userId, data\.source_asset_id\)[\s\S]*!lookup\.rights\.canRemix\) throw new ProjectError\(403/);
  // Rights are checked when splitting (paid), not just when listing.
  assert.match(s, /const v = await stemSource\(userId, target, true\);/);
  assert.match(s, /savedAssetId: null, noun: "track"/, "reference stems are not attached to a Library result");
  const route = src("../app/api/remix/projects/[id]/references/[refId]/stems/route.ts");
  assert.match(route, /createStems\(auth\.userId, \{ kind: "reference", projectId: id, id: refId \}/);
  assert.match(route, /requireRemixUser/);
});
