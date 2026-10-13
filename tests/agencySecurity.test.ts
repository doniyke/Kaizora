import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const { encryptSecret, decryptSecret, encryptJson, decryptJson, secretsKey, maskSecret, derivedSigningKey } =
  await import(new URL("../lib/agency/secrets.ts", import.meta.url).href);
const { generateApiKey, hashApiKey, looksLikeApiKey, apiKeyFromHeaders } = await import(
  new URL("../lib/agency/apiKeys.ts", import.meta.url).href
);
const { createOAuthState, verifyOAuthState } = await import(
  new URL("../lib/agency/oauthState.ts", import.meta.url).href
);

const key = randomBytes(32);

test("secrets round-trip and never repeat their ciphertext", () => {
  const a = encryptSecret("sk-test-123", key);
  const b = encryptSecret("sk-test-123", key);
  assert.notEqual(a, b);
  assert.equal(decryptSecret(a, key), "sk-test-123");
  assert.deepEqual(decryptJson(encryptJson({ refresh_token: "r" }, key), key), { refresh_token: "r" });
});

test("a tampered secret or the wrong key is refused", () => {
  const blob = encryptSecret("value", key);
  const parts = blob.split(".");
  parts[3] = Buffer.from("other").toString("base64url");
  assert.throws(() => decryptSecret(parts.join("."), key));
  assert.throws(() => decryptSecret(blob, randomBytes(32)));
  assert.throws(() => decryptSecret("v0.a.b.c", key));
});

test("the secrets key must be 32 bytes, base64 or hex", () => {
  assert.equal(secretsKey(key.toString("base64")).length, 32);
  assert.equal(secretsKey(key.toString("hex")).length, 32);
  assert.throws(() => secretsKey(undefined), /KAIZORA_SECRETS_KEY/);
  assert.throws(() => secretsKey(randomBytes(16).toString("base64")));
  assert.notDeepEqual(derivedSigningKey("oauth", key), key);
});

test("secrets are masked for display", () => {
  assert.equal(maskSecret("sk-abcdefghijkl"), "sk-a••••ijkl");
  assert.equal(maskSecret("short"), "••••");
});

test("API keys are recognisable, hashed, and read from either header", () => {
  const { key: apiKey, prefix, hash } = generateApiKey();
  assert.ok(looksLikeApiKey(apiKey));
  assert.ok(apiKey.startsWith(prefix));
  assert.equal(hash, hashApiKey(apiKey));
  assert.equal(hash.length, 64);
  assert.equal(looksLikeApiKey("kz_live_short"), false);
  assert.equal(looksLikeApiKey("eyJhbGciOi.jwt.token"), false);

  assert.equal(apiKeyFromHeaders(new Headers({ authorization: `Bearer ${apiKey}` })), apiKey);
  assert.equal(apiKeyFromHeaders(new Headers({ "x-api-key": apiKey })), apiKey);
  assert.equal(apiKeyFromHeaders(new Headers({ authorization: "Bearer supabase-jwt" })), null);
});

test("OAuth state verifies only for its provider, signer and lifetime", () => {
  const now = Date.now();
  const state = createOAuthState("user-1", "dropbox", key, now);

  assert.equal(verifyOAuthState(state, "dropbox", key, now)?.uid, "user-1");
  assert.equal(verifyOAuthState(state, "google_drive", key, now), null);
  assert.equal(verifyOAuthState(state, "dropbox", randomBytes(32), now), null);
  assert.equal(verifyOAuthState(state, "dropbox", key, now + 11 * 60 * 1000), null);

  const [body, signature] = state.split(".");
  const forged = Buffer.from(
    JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), uid: "attacker" }),
  ).toString("base64url");
  assert.equal(verifyOAuthState(`${forged}.${signature}`, "dropbox", key, now), null);
  assert.equal(verifyOAuthState(null, "dropbox", key, now), null);
});
