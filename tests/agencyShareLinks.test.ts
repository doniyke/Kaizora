import test from "node:test";
import assert from "node:assert/strict";

const {
  generateShareToken,
  hashShareToken,
  looksLikeShareToken,
  hashSharePassword,
  verifySharePassword,
  shareLinkState,
  expiryFromDays,
  createAttemptLimiter,
} = await import(new URL("../lib/agency/shareLinks.ts", import.meta.url).href);

test("share tokens are URL-safe, unguessable and found by their hash", () => {
  const a = generateShareToken();
  const b = generateShareToken();
  assert.notEqual(a.token, b.token);
  assert.ok(looksLikeShareToken(a.token));
  assert.equal(a.hash, hashShareToken(a.token));
  assert.equal(a.hash.length, 64);
  assert.equal(looksLikeShareToken("../../etc"), false);
  assert.equal(looksLikeShareToken(""), false);
});

test("passwords verify only when they match, and no password means open", () => {
  const stored = hashSharePassword("north-campaign");
  assert.ok(stored.startsWith("scrypt:"));
  assert.notEqual(stored, hashSharePassword("north-campaign"));
  assert.equal(verifySharePassword("north-campaign", stored), true);
  assert.equal(verifySharePassword("North-campaign", stored), false);
  assert.equal(verifySharePassword("anything", null), true);
  assert.equal(verifySharePassword("x", "plain-text"), false);
});

test("a link stops working when revoked or past its expiry", () => {
  const now = Date.parse("2026-10-16T12:00:00Z");
  assert.equal(shareLinkState({ revoked_at: null, expires_at: null }, now), "active");
  assert.equal(shareLinkState({ revoked_at: null, expires_at: "2026-10-17T00:00:00Z" }, now), "active");
  assert.equal(shareLinkState({ revoked_at: null, expires_at: "2026-10-16T11:59:59Z" }, now), "expired");
  assert.equal(shareLinkState({ revoked_at: "2026-10-01T00:00:00Z", expires_at: null }, now), "revoked");
  assert.equal(expiryFromDays(null, now), null);
  assert.equal(expiryFromDays(7, now), "2026-10-23T12:00:00.000Z");
});

test("password attempts are limited per visitor and window", () => {
  const limiter = createAttemptLimiter(3, 60_000);
  const t = 1_000_000;
  assert.equal(limiter.allow("link:ip", t), true);
  assert.equal(limiter.allow("link:ip", t + 1), true);
  assert.equal(limiter.allow("link:ip", t + 2), true);
  assert.equal(limiter.allow("link:ip", t + 3), false);
  assert.equal(limiter.allow("other:ip", t + 3), true);
  assert.equal(limiter.allow("link:ip", t + 60_001), true);
});

test("only recorded failures count toward the block", () => {
  const limiter = createAttemptLimiter(2, 60_000);
  const t = 5_000_000;
  assert.equal(limiter.blocked("k", t), false);
  limiter.record("k", t);
  assert.equal(limiter.blocked("k", t + 1), false);
  limiter.record("k", t + 2);
  assert.equal(limiter.blocked("k", t + 3), true);
  assert.equal(limiter.blocked("k", t + 60_003), false);
});
