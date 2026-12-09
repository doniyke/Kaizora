// A demo for a client (Charles 2026-11-30: "How could I easily set up a pilot or demo?"): the client's name (and the
// agency's) on the demo, in a link to copy. The brand on screen stays the sample, and says so.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const demo = await import(new URL("../lib/enterprise/demoCampaign.ts", import.meta.url).href);
const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");

test("names are cleaned: plain text only, trimmed and capped", () => {
  assert.equal(demo.cleanDemoName("  Acme   Beauty "), "Acme Beauty");
  assert.equal(demo.cleanDemoName("L'Oréal & Co."), "L'Oréal & Co.");
  assert.equal(demo.cleanDemoName("<script>alert(1)</script>"), "script alert 1 script");
  assert.equal(demo.cleanDemoName("https://evil.example/x"), "https evil.example x");
  assert.equal(demo.cleanDemoName("   "), null);
  assert.equal(demo.cleanDemoName(42), null);
  assert.ok(demo.cleanDemoName("x".repeat(200)).length <= demo.DEMO_NAME_MAX);
});

test("the link carries the names; without them it's the plain demo", () => {
  assert.equal(demo.demoLink("https://kaizora.ai/", "Acme Beauty", "Northwind"), "https://kaizora.ai/enterprise/demo?for=Acme+Beauty&by=Northwind");
  assert.equal(demo.demoLink("https://kaizora.ai", "Acme", ""), "https://kaizora.ai/enterprise/demo?for=Acme");
  assert.equal(demo.demoLink("https://kaizora.ai", "", ""), "https://kaizora.ai/enterprise/demo");
});

test("the page says who it's for, and that the brand on screen is a sample", () => {
  assert.equal(demo.preparedLine(null, "Northwind"), null);
  assert.match(demo.preparedLine("Acme", "Northwind"), /^Prepared by Northwind for Acme\. Fernwood Skincare stands in for Acme's own products/);
  assert.match(demo.preparedLine("Acme", null), /^Prepared for Acme\./);
  const page = read("app/enterprise/demo/page.tsx");
  assert.match(page, /const client = cleanDemoName\(params\.get\("for"\)\);/);
  assert.match(page, /<ShareDemo client=\{client\} by=\{by\} \/>/);
  assert.match(page, /navigator\.clipboard\.writeText\(link\)/);
});
