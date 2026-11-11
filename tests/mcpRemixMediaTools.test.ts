// Agents and the CLI get captions, voice cleanup, sound separation, dubbing
// and narration, with the same price-first, confirm-the-exact-amount rule.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/agentApiRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const P = "11111111-1111-4111-8111-111111111111";
const V = "22222222-2222-4222-8222-222222222222";
const TOOLS = [
  ["agentCaptions", "caption_remix_video"],
  ["agentVoiceClean", "clean_remix_voice"],
  ["agentSfx", "separate_remix_sound"],
  ["agentDub", "dub_remix_media"],
  ["agentNarration", "narrate_remix_script"],
];

test("inputs: one source where it applies; confirm and the price go together", () => {
  const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, v: object) => schema.safeParse({ project_id: P, ...v }).success;
  assert.equal(ok(rules.captionsInput, { version_id: V }), true);
  assert.equal(ok(rules.captionsInput, { version_id: V, language: "xx" }), false);
  assert.equal(ok(rules.captionsInput, { version_id: V, confirm: true }), false, "confirm without the price");
  assert.equal(ok(rules.voiceCleanInput, { reference_id: V, confirm: true, expected_credits: 0 }), true);
  assert.equal(ok(rules.voiceCleanInput, { version_id: V, reference_id: V }), false, "two sources");
  assert.equal(ok(rules.sfxInput, { version_id: V, sound: "rain" }), true);
  assert.equal(ok(rules.sfxInput, { version_id: V, sound: "r" }), false);
  assert.equal(ok(rules.narrationInput, { script: "Hello", voice: "Aria" }), true);
  assert.equal(ok(rules.narrationInput, { script: "Hello", voice: "my-clone" }), false, "stock voices only");
  assert.equal(ok(rules.narrationInput, { script: "x".repeat(5001), voice: "Aria" }), false);
});

test("dubbing: no call without voice consent = true, as in the studio", () => {
  const ok = (v: object) => rules.dubInput.safeParse({ project_id: P, version_id: V, language: "es", ...v }).success;
  assert.equal(ok({ voice_consent: true }), true);
  assert.equal(ok({}), false);
  assert.equal(ok({ voice_consent: false }), false);
  assert.equal(ok({ voice_consent: "yes" }), false);
  assert.equal(ok({ voice_consent: true, language: "xx" }), false);
});

test("adapter: price first, exact price on confirm, the studio's own services", () => {
  const api = read("../lib/remix/agentApi.ts");
  const pf = api.slice(api.indexOf("function priceFirst"), api.indexOf("\n}\n", api.indexOf("function priceFirst")));
  assert.match(pf, /if \(!input\.confirm\) \{\s*return \{\s*estimated_credits: credits,/);
  assert.match(pf, /checkConfirmation\(credits, input\.expected_credits!\)/);
  assert.match(pf, /Nothing has been charged\./);
  for (const [fn, tool] of TOOLS) {
    const body = api.slice(api.indexOf(`export async function ${fn}`), api.indexOf("\n}\n", api.indexOf(`export async function ${fn}`)));
    assert.match(body, new RegExp(`priceFirst\\("${tool}", credits, input`), fn);
    assert.ok(body.indexOf("priceFirst(") < body.search(/return create\w+\(|await createNarration\(/), `${fn}: priced before anything is made`);
  }
  assert.match(api, /return createDub\(ownerId, target, \{ language: input\.language, voiceConsent: true \}\)/);
  assert.match(api, /shapeReference\(res\.reference as Record<string, unknown>\)/, "narration returns a safe reference shape (no storage path)");
});

test("MCP: each new tool needs remix:write, uses the strict confirm limit, and says it spends credits", () => {
  const s = read("../lib/agency/mcpServer.ts");
  for (const [, tool] of TOOLS) {
    assert.match(s, new RegExp(`runRemixTool\\(auth, "${tool}", args, \\(\\) => agent\\w+\\(auth\\.ownerId, args\\), confirmAccess\\)`), tool);
    assert.match(s.slice(s.indexOf(`"${tool}",`)), /SPENDS CREDITS on confirm/);
  }
  const dub = s.slice(s.indexOf('"dub_remix_media",'));
  assert.match(dub, /voice_consent: true ONLY if your user confirmed/);
  assert.match(dub, /Lips are NOT re-synced/);
});

test("CLI: the new commands ask before spending; dubbing needs --consent", () => {
  const cli = read("../cli/kaizora.mjs");
  for (const [, tool] of TOOLS) assert.match(cli, new RegExp(`paidExtra\\(creds, flags, "${tool}"`), tool);
  assert.match(cli, /if \(!flags\.consent\) throw new CliError\("Dubbing needs --consent/);
});
