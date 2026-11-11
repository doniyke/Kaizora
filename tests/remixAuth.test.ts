import test from "node:test";
import assert from "node:assert/strict";

const { parseBearerToken } = await import(
  new URL("../lib/remix/bearer.ts", import.meta.url).href
);

test("reads the token from a standard bearer header", () => {
  assert.equal(parseBearerToken("Bearer abc.def.ghi"), "abc.def.ghi");
});

test("accepts any casing and surrounding whitespace", () => {
  assert.equal(parseBearerToken("  bearer   abc.def.ghi  "), "abc.def.ghi");
  assert.equal(parseBearerToken("BEARER abc"), "abc");
});

test("rejects a missing or empty header", () => {
  assert.equal(parseBearerToken(null), null);
  assert.equal(parseBearerToken(undefined), null);
  assert.equal(parseBearerToken(""), null);
  assert.equal(parseBearerToken("   "), null);
});

test("rejects a scheme with no token", () => {
  assert.equal(parseBearerToken("Bearer"), null);
  assert.equal(parseBearerToken("Bearer    "), null);
});

test("rejects other auth schemes and bare tokens", () => {
  assert.equal(parseBearerToken("Basic dXNlcjpwYXNz"), null);
  assert.equal(parseBearerToken("abc.def.ghi"), null);
});
