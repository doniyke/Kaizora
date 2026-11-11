import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("versions can be compared with each other, not only with references (§57 step 13)", () => {
  const canvas = read("../app/remix/studio/[projectId]/CanvasView.tsx");
  // Other versions of the same media become compare targets next to the references.
  assert.match(canvas, /\.filter\(\(v\) => v\.id !== detail\.version\.id && v\.preview_url && \(v\.media_type \?\? "image"\) === outputKind\)/);
  assert.match(canvas, /<optgroup label="Versions">/);
  assert.match(canvas, /<optgroup label="References">/);
  // Captions name what is being compared.
  assert.match(canvas, /<figcaption className="text-\[10px\] uppercase tracking-\[0\.2em\] text-gray-300">\{reference\.caption\}<\/figcaption>/);
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(page, /versions=\{flattenVersions\(versions\)\}/);
  assert.match(page, /return out\.sort\(\(a, b\) => b\.number - a\.number\);/);
});
