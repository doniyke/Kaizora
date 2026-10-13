// Encryption for the credentials enterprises hand us: connector tokens, S3
// keys, their own model API key. AES-256-GCM with a key from
// KAIZORA_SECRETS_KEY (32 bytes, base64 or hex).
//
// The stored form is "v1.<iv>.<tag>.<ciphertext>" (base64url), so a future key
// rotation can tell old blobs from new ones.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const VERSION = "v1";

function parseKey(raw: string | undefined): Buffer {
  if (!raw) {
    throw new Error(
      "KAIZORA_SECRETS_KEY is not set. Generate one with `openssl rand -base64 32`.",
    );
  }
  const trimmed = raw.trim();
  const key = /^[0-9a-f]{64}$/i.test(trimmed)
    ? Buffer.from(trimmed, "hex")
    : Buffer.from(trimmed, "base64");
  if (key.length !== 32) {
    throw new Error("KAIZORA_SECRETS_KEY must decode to exactly 32 bytes.");
  }
  return key;
}

export function secretsKey(raw: string | undefined = process.env.KAIZORA_SECRETS_KEY): Buffer {
  return parseKey(raw);
}

export function encryptSecret(plain: string, key: Buffer = secretsKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function decryptSecret(blob: string, key: Buffer = secretsKey()): string {
  const [version, iv, tag, ciphertext] = blob.split(".");
  if (version !== VERSION || !iv || !tag || ciphertext === undefined) {
    throw new Error("Unrecognised secret format.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

export function encryptJson(value: unknown, key?: Buffer): string {
  return encryptSecret(JSON.stringify(value), key);
}

export function decryptJson<T>(blob: string, key?: Buffer): T {
  return JSON.parse(decryptSecret(blob, key)) as T;
}

/** A separate key for signing (OAuth state), so signing and encryption never share one. */
export function derivedSigningKey(label: string, key: Buffer = secretsKey()): Buffer {
  return createHash("sha256").update(key).update(`kaizora:${label}`).digest();
}

/** Show enough of a secret to recognise it, never enough to use it. */
export function maskSecret(value: string): string {
  if (value.length <= 8) return "••••";
  return `${value.slice(0, 4)}••••${value.slice(-4)}`;
}
