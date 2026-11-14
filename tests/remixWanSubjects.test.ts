// Charles 2026-11-14: Budget ran on Kling, not Wan ("we were billed the same price by Fal"): a
// character with a sheet sent two pictures, and Wan takes one.
import test from "node:test";
import assert from "node:assert/strict";

const edit = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);

const clip = { role: "motion", media: "video", position: 9, url: "https://clip", durationSeconds: 10 };
const plan = (refs: object[], quality = "budget") =>
  edit.buildEditPlan({ instruction: "Swap the person, keep her pink outfit", change: {}, keep: [], output: { duration: 10, resolution: "480p", quality } }, [...refs, clip], clip);

test("one character with a sheet and photos is one subject: Budget edits it on Wan, with her photo, not her sheet", () => {
  const photo = { role: "character", media: "image", position: 0, url: "https://fatima-front", dna: { name: "Fatima" } };
  const sheet = { role: "character", media: "image", position: 1, url: "https://fatima-sheet", dna: { name: "Fatima", sheet: true } };
  const p = plan([photo, sheet]);
  assert.equal(p.elements.length, 2, "Kling still gets both pictures");
  assert.equal(p.subjects, 1);
  assert.equal(p.leadImage, "https://fatima-front");
  assert.deepEqual(edit.editModelsFor("budget", p), ["wan", "kling"], "this was Kling-only before: billed like Standard");
  // The sheet first by position: Wan still gets the photo.
  assert.equal(plan([{ ...sheet, position: 0 }, { ...photo, position: 1 }]).leadImage, "https://fatima-front");
});

test("two different subjects (a person and a product) still need Kling, which takes several", () => {
  const person = { role: "character", media: "image", position: 0, url: "https://p", dna: { name: "Fatima" } };
  const product = { role: "product", media: "image", position: 1, url: "https://bottle", dna: { name: "Lip gloss" } };
  const p = plan([person, product]);
  assert.equal(p.subjects, 2);
  assert.deepEqual(edit.editModelsFor("budget", p), ["kling"]);
  // Unnamed photos count one by one, as before.
  assert.equal(plan([{ role: "character", media: "image", position: 0, url: "https://a" }, { role: "character", media: "image", position: 1, url: "https://b" }]).subjects, 2);
});
