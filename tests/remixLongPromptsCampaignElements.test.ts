// Charles 2026-11-16: "There still not enough room for long advanced prompts" (a full brief was cut
// at 2,000 characters before planning, losing its end) and "the prompt coming over from campaigns
// needs more detail to keep character and clothing consistent".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const enhance = await import(new URL("../lib/remix/promptEnhanceRules.ts", import.meta.url).href);
const builder = await import(new URL("../lib/remix/promptBuilder.ts", import.meta.url).href);
const campaign = await import(new URL("../lib/campaigns/remixRules.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("a long brief is kept whole in the plan (up to 6,000), nothing cut at 2,000", () => {
  assert.equal(bp.INSTRUCTION_MAX, 6000);
  const brief = `FORMAT: 9:16 video, 15 s\nSOURCES OF TRUTH: Maya, Vavo\nSHOTS: ${"beat. ".repeat(500)}\nWARDROBE: Maya wears the exact cream linen blazer.`;
  assert.ok(brief.length > 2000 && brief.length < 6000);
  assert.equal(enhance.briefPlanArgs(brief).instruction, brief, "the end (wardrobe) survives");
  for (const path of ["lib/remix/studioAgentRules.ts", "lib/remix/agentChat.ts", "lib/remix/projects.ts"]) {
    assert.doesNotMatch(read(path), /instruction[^\n]*slice\(0, 2000\)/, path);
  }
});

test("the model prompt stays within its limit and keeps the director's shots for a long brief", () => {
  const blueprint = { instruction: `${"Maya walks in, smiles, holds up the bag. ".repeat(120)}END`, preserve: {}, modify: {}, create: [], texts: [], output: { type: "video", duration: 15 }, fidelity: 70, sources: [] };
  const direction = { shots: [{ at: "0-5s", action: "DIRECTOR-SHOT-ONE" }], scene: "DIRECTOR-SCENE" };
  const prompt = builder.buildRemixPrompt(blueprint, [], null, "video", direction);
  assert.ok(prompt.length <= 4000, `${prompt.length} characters`);
  assert.match(prompt, /Direction: Maya walks in/);
  assert.doesNotMatch(prompt, /END/, "only the first part word for word: the director read it all");
  assert.match(read("lib/remix/promptBuilder.ts"), /const own = direction && blueprint\.instruction\.length > DIRECTION_LINE_MAX/);
});

test("the agent's box opens big for a long prompt", () => {
  const box = read("app/remix/studio/[projectId]/AgentPrompt.tsx");
  assert.match(box, /aria-label="Write in a bigger box"/);
  assert.match(box, /className="h-\[60vh\] w-full resize-none/);
  assert.match(box, /<LengthNote length=\{text\.length\} max=\{PROMPT_MAX\} \/>/);
  assert.match(box, /const PROMPT_MAX = INSTRUCTION_MAX;/, "6,000, what a plan keeps (Charles 2026-11-17)");
});

test("campaigns name the picked elements, with the look and clothes to keep in every shot", () => {
  const elements = [
    { name: "Maya", kind: "character", face: "oval face", hair: "long black waves", wardrobe: ["black tank top", "dark jeans"], accessories: ["gold hoops"] },
    { name: "10 Handbag", kind: "product", subject: "brown leather handbag with gold logo" },
  ];
  const block = campaign.elementsBlock(elements);
  assert.match(block, /- Maya \(character\): face oval face; hair long black waves; wears black tank top, dark jeans; with gold hoops/);
  assert.match(block, /- 10 Handbag \(product\): brown leather handbag with gold logo/);
  assert.match(block, /exactly the clothes and accessories in their pictures \(each garment, colour, fit and detail\)\. Never change, swap or add clothes unless asked\./);
  assert.match(block, /Keep each product exactly as in its pictures/);
  assert.equal(campaign.elementsBlock([]), null);
  const deliverable = { title: "Reel", modality: "video", aspect: "9:16", min_seconds: 15, max_seconds: 15, notes: null };
  const text = campaign.remixInstruction({ campaignName: "Fall", brandName: "Vavo", product: null, brief: null, deliverable, elements });
  assert.ok(text.indexOf("Maya (character)") > 0 && text.indexOf("Maya (character)") < 600, "near the top, before the brief");
  assert.equal(campaign.withElements("Make it bright.", elements), `Make it bright.\n\n${block}`, "a brand's own words get them too");
  const remix = read("lib/campaigns/remix.ts");
  assert.match(remix, /const elements = await pickedElements\(userId, subjectIds\);/);
  assert.match(remix, /const instruction = own \? withElements\(own, elements\) : defaultInstruction\(campaign, brand, deliverable, elements\);/);
});
