import test from "node:test";
import assert from "node:assert/strict";

const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const { REFERENCE_ROLES } = await import(new URL("../lib/remix/projectRules.ts", import.meta.url).href);
const { PRESETS, getPreset, presetConflicts, presetStartingInput } = await import(
  new URL("../lib/remix/presets.ts", import.meta.url).href
);

type P = (typeof PRESETS)[number];
const AUDIO_KEEP = ["melody", "vocals", "lyrics", "song_structure"];

test("all 11 presets from the spec exist with unique ids", () => {
  assert.deepEqual(
    PRESETS.map((p: P) => p.id),
    ["photographer", "fashion", "product", "filmmaker", "music_producer", "vocalist", "social", "advertiser", "game_dev", "influencer", "multimodal"],
  );
  assert.equal(new Set(PRESETS.map((p: P) => p.id)).size, PRESETS.length);
  assert.equal(getPreset("product")?.label, "Product");
  assert.equal(getPreset("nope"), null);
});

for (const preset of PRESETS as P[]) {
  test(`${preset.id}: configuration only uses real engine elements, roles and outputs`, () => {
    for (const k of [...preset.keep.defaults, ...preset.keep.shown, ...preset.essentialKeeps]) {
      assert.ok(bp.KEEP_ELEMENTS.includes(k), `keep ${k}`);
    }
    for (const c of preset.change.shown) assert.ok(bp.CHANGE_ELEMENTS.includes(c), `change ${c}`);
    for (const c of Object.keys(preset.change.hints ?? {})) assert.ok(preset.change.shown.includes(c), `hint for hidden ${c}`);
    for (const r of preset.roles) assert.ok(REFERENCE_ROLES.includes(r), `role ${r}`);
    for (const req of preset.requirements) {
      if (req.kind === "role") for (const r of req.roles) assert.ok(REFERENCE_ROLES.includes(r), `required role ${r}`);
      assert.ok(req.message.length > 10);
    }
    if (preset.keep.shown.length) {
      for (const k of preset.keep.defaults) assert.ok(preset.keep.shown.includes(k), `default ${k} must be visible`);
    }
    assert.ok(preset.outputs.length >= 1);
    assert.ok(preset.unsupported.length >= 1, "every preset states what it can't do");
  });

  test(`${preset.id}: the starting plan is valid for every output it supports`, () => {
    for (const type of preset.outputs) {
      const start = presetStartingInput(preset, type);
      const parsed = bp.blueprintInputSchema.safeParse(start);
      assert.ok(parsed.success, `${type}: ${JSON.stringify(parsed.error?.issues)}`);
      for (const k of start.keep) assert.equal(AUDIO_KEEP.includes(k), type === "audio", `${type} keeps ${k}`);
    }
  });
}

test("a preset blocks outputs it doesn't make", () => {
  const c = presetConflicts(getPreset("music_producer"), { keep: [], output: { type: "video" } }, [{ role: "music", media_type: "audio" }]);
  assert.ok(c.some((x: { code: string; severity: string }) => x.code === "preset_output_not_supported" && x.severity === "blocking"));
});

test("preset requirements block until the right reference is there", () => {
  const product = getPreset("product");
  const input = { keep: ["product"], output: { type: "image" } };
  const blocked = presetConflicts(product, input, [{ role: "other", media_type: "image" }]);
  assert.ok(blocked.some((x: { severity: string; message: string }) => x.severity === "blocking" && /product/.test(x.message)));
  assert.deepEqual(presetConflicts(product, input, [{ role: "product", media_type: "image" }]), []);

  const vocal = presetConflicts(getPreset("vocalist"), { keep: [], output: { type: "audio" } }, [{ role: "music", media_type: "audio" }]);
  assert.ok(vocal.some((x: { code: string }) => x.code === "preset_needs_role_voice"));
});

test("turning off an essential keep warns but does not block", () => {
  const c = presetConflicts(getPreset("product"), { keep: ["logo"], output: { type: "image" } }, [{ role: "product", media_type: "image" }]);
  assert.equal(c.length, 1);
  assert.equal(c[0].code, "preset_essential_keep_off");
  assert.equal(c[0].severity, "warning");
  assert.match(c[0].message, /keeping product/);
});

test("output defaults: social is vertical, filmmaker is widescreen", () => {
  assert.deepEqual(presetStartingInput(getPreset("social")).output, { type: "video", aspectRatio: "9:16", resolution: "720p", duration: 10 });
  assert.equal(presetStartingInput(getPreset("filmmaker")).output.aspectRatio, "21:9");
  assert.equal(presetStartingInput(getPreset("product")).fidelity, 85);
});

test("presets are honest about unsupported features", () => {
  assert.match(getPreset("vocalist").unsupported.join(" "), /dubbing needs voice consent and is not lip-synced/);
  assert.match(getPreset("social").unsupported.join(" "), /Captions/);
  assert.match(getPreset("music_producer").unsupported.join(" "), /not measured/);
});

// ── 7.2 Presets drive the real blueprint, checks and prompt ──

const { buildRemixPrompt } = await import(new URL("../lib/remix/promptBuilder.ts", import.meta.url).href);
const { blueprintToInput } = await import(new URL("../lib/remix/versionRules.ts", import.meta.url).href);

const imageRef = (role: string, position = 0) => ({
  id: `r${position}`, role, position, media_type: "image", dna_status: "ready",
  dna: { subject: "a bottle", identity: role === "character" ? { face: "oval" } : undefined },
});
const plan = (o: Record<string, unknown>) => bp.blueprintInputSchema.parse({ instruction: "studio ad", ...o });

test("unknown preset ids are rejected by the schema", () => {
  assert.equal(bp.blueprintInputSchema.safeParse({ preset: "hacker" }).success, false);
  assert.equal(bp.blueprintInputSchema.safeParse({ preset: "product" }).success, true);
});

test("a preset's requirement blocks the real blueprint", () => {
  const r = bp.buildBlueprint(plan({ preset: "product", keep: ["product"] }), [imageRef("other")]);
  assert.equal(r.ok, false);
  assert.ok(r.conflicts.some((c: { code: string }) => c.code === "preset_needs_role_product"));
});

test("with the requirement met, the blueprint records the preset and its limits", () => {
  const r = bp.buildBlueprint(plan({ preset: "product", keep: ["product", "logo"] }), [imageRef("product")]);
  assert.ok(r.ok, JSON.stringify(r.conflicts));
  assert.equal(r.blueprint.preset, "product");
  assert.match(r.blueprint.limitations.join(" "), /Small label text and logos may not be reproduced exactly/);
});

test("the preset's guidance reaches the model prompt", () => {
  const r = bp.buildBlueprint(plan({ preset: "product", keep: ["product"] }), [imageRef("product")]);
  const prompt = buildRemixPrompt(r.blueprint, [{ role: "product", position: 0, media: "image", dna: { subject: "a bottle" } }]);
  assert.match(prompt, /Product ad: keep the product's exact shape/);
  const plain = bp.buildBlueprint(plan({ keep: ["product"] }), [imageRef("product")]);
  assert.doesNotMatch(buildRemixPrompt(plain.blueprint, [{ role: "product", position: 0, media: "image", dna: null }]), /Product ad:/);
});

test("a preset blocks an output it doesn't support in the real blueprint", () => {
  const r = bp.buildBlueprint(plan({ preset: "music_producer", output: { type: "image" } }), [imageRef("other")]);
  assert.equal(r.ok, false);
  assert.ok(r.conflicts.some((c: { code: string }) => c.code === "preset_output_not_supported"));
});

test("Make changes keeps the preset", () => {
  const r = bp.buildBlueprint(plan({ preset: "influencer", keep: ["character_identity", "face"] }), [imageRef("character")]);
  assert.ok(r.ok, JSON.stringify(r.conflicts));
  assert.equal(blueprintToInput(r.blueprint).preset, "influencer");
  assert.equal(blueprintToInput(bp.buildBlueprint(plan({ keep: ["face"] }), [imageRef("character")]).blueprint).preset, undefined);
});

// ── 7.6 Every preset, end to end: refs → blueprint → checks → prompt ──

const { ROLES_FOR_MEDIA } = await import(new URL("../lib/remix/projectRules.ts", import.meta.url).href);

/** A minimal reference set that satisfies a preset for one output type. */
function refsFor(preset: P, type: string) {
  const make = (role: string, media: string, i: number) => ({
    id: `r${i}`, role, position: i, media_type: media, dna_status: media === "video" ? "pending" : "ready",
    duration_seconds: media === "image" ? null : 5, voice_consent: role === "voice" ? "self" : null,
    dna: media === "image" ? { subject: "subject", identity: { face: "oval" }, text_and_logos: ["LOGO"] } : media === "audio" ? { kind: "music" } : null,
  });
  if (type === "audio") {
    const role = preset.requirements.some((r: { kind: string; roles?: string[] }) => r.kind === "role" && r.roles!.includes("voice")) ? "voice" : "music";
    return [make(role, "audio", 0)];
  }
  const refs = [];
  for (const req of preset.requirements) {
    if (req.kind === "role") {
      const role = req.roles[0];
      const media = ROLES_FOR_MEDIA.image.includes(role) ? "image" : "audio";
      refs.push(make(role, media, refs.length));
    } else {
      refs.push(make("character", req.media.includes("image") ? "image" : req.media[0], refs.length));
    }
  }
  // A video needs something to show; audio-only refs (e.g. a voice) get a picture.
  if (!refs.some((r) => r.media_type !== "audio")) refs.push(make("character", "image", refs.length));
  return refs;
}

for (const preset of PRESETS as P[]) {
  for (const type of preset.outputs) {
    test(`${preset.id} → ${type}: a valid plan builds, carries the preset and is checked`, () => {
      const start = presetStartingInput(preset, type);
      const input = bp.blueprintInputSchema.parse({ ...start, instruction: "make it new", preset: preset.id });
      const refs = refsFor(preset, type);
      const r = bp.buildBlueprint(input, refs);
      assert.ok(r.ok, JSON.stringify(r.conflicts));
      assert.equal(r.blueprint.preset, preset.id);
      assert.equal(r.blueprint.output.type, type);
      for (const k of start.keep) assert.ok(r.blueprint.validationPlan[k], `${k} is validated`);
      for (const u of preset.unsupported) assert.ok(r.blueprint.limitations.includes(u), "limits shown");
      if (type !== "audio" && preset.promptGuidance) {
        const prompt = buildRemixPrompt(
          r.blueprint,
          refs.map((x) => ({ role: x.role, position: x.position, media: x.media_type, dna: x.dna })),
          null,
          type === "video" ? "video" : "image",
        );
        assert.ok(prompt.includes(preset.promptGuidance), "guidance in prompt");
      }
    });
  }

  if (preset.requirements.length) {
    test(`${preset.id}: blocked without what it needs`, () => {
      const type = preset.outputs[0];
      const input = bp.blueprintInputSchema.parse({ ...presetStartingInput(preset, type), instruction: "x", preset: preset.id });
      // A reference that meets none of the preset's requirements.
      const wrong = type === "audio"
        ? [{ id: "w", role: "other", position: 0, media_type: "image", dna_status: "ready", dna: {} }]
        : [{ id: "w", role: "other", position: 0, media_type: "audio", dna_status: "ready", duration_seconds: 5, dna: {} }];
      const r = bp.buildBlueprint(input, wrong);
      assert.equal(r.ok, false);
      assert.ok(r.conflicts.some((c: { code: string }) => c.code.startsWith("preset_needs_")), JSON.stringify(r.conflicts));
    });
  }
}

test("Make changes on a video: the plan it starts from is accepted again (Charles 2026-11-11: error on retry)", () => {
  for (const quality of ["budget", "standard", undefined]) {
    const first = bp.buildBlueprint(plan({ output: { type: "video", aspectRatio: "9:16", duration: 10, quality } }), [imageRef("product")]);
    assert.ok(first.ok);
    const again = bp.blueprintInputSchema.safeParse({ ...blueprintToInput(first.blueprint), instruction: "a much longer request" });
    assert.ok(again.success, again.success ? "" : JSON.stringify(again.error.issues[0]));
    assert.deepEqual(again.data.output, first.blueprint.output);
  }
});
