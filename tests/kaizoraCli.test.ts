import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const lib = await import(new URL("../cli/lib.mjs", import.meta.url).href);
const CLI = fileURLToPath(new URL("../cli/kaizora.mjs", import.meta.url));
const source = readFileSync(CLI, "utf8");
const KEY = "kz_live_abcdefghijklmnopqrstuvwx1234";

/** Runs the CLI with no saved key and no network target unless given. */
function run(args: string[], env: Record<string, string> = {}, input?: string) {
  const dir = mkdtempSync(join(tmpdir(), "kz-cli-"));
  try {
    const r = spawnSync(process.execPath, [CLI, ...args], {
      // Only these variables: no real key or site from this machine leaks into the test.
      env: { PATH: process.env.PATH ?? "", KAIZORA_CONFIG: join(dir, "config.json"), ...env } as unknown as NodeJS.ProcessEnv,
      input: input ?? "",
      encoding: "utf8",
      timeout: 20_000,
    });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("keys are never shown: only kz_live_… plus the last 4 characters", () => {
  assert.equal(lib.maskKey(KEY), "kz_live_…1234");
  assert.equal(lib.maskKey("nope"), "(none)");
  assert.equal(lib.isApiKey(KEY), true);
  assert.equal(lib.isApiKey("sk-abc"), false);
});

test("the site must be https (http only for this computer)", () => {
  assert.equal(lib.normalizeBaseUrl("https://kaizora.example/path?x=1"), "https://kaizora.example");
  assert.equal(lib.normalizeBaseUrl("http://localhost:3000/"), "http://localhost:3000");
  assert.equal(lib.normalizeBaseUrl("http://kaizora.example"), null, "no plain http to a remote site");
  assert.equal(lib.normalizeBaseUrl("ftp://x"), null);
  assert.equal(lib.normalizeBaseUrl(""), null);
});

test("the environment key overrides the saved one; bad keys are ignored", () => {
  const file = { api_key: KEY, url: "https://a.example" };
  assert.equal(lib.resolveCredentials({}, file).keySource, "config file");
  const env = lib.resolveCredentials({ KAIZORA_API_KEY: "kz_live_zzzzzzzzzzzzzzzzzzzz9999", KAIZORA_URL: "https://b.example" }, file);
  assert.equal(env.key, "kz_live_zzzzzzzzzzzzzzzzzzzz9999");
  assert.equal(env.url, "https://b.example");
  assert.equal(lib.resolveCredentials({ KAIZORA_API_KEY: "garbage" }, null).key, null);
});

test("with no site given, the CLI talks to kaizora.ai", () => {
  assert.equal(lib.DEFAULT_SITE, "https://kaizora.ai");
  assert.equal(lib.resolveCredentials({ KAIZORA_API_KEY: KEY }, null).url, "https://kaizora.ai");
  assert.equal(lib.resolveCredentials({}, { url: "https://staging.kaizora.example" }).url, "https://staging.kaizora.example");
});

test("the key file lives in the user's own folder on every system", () => {
  assert.match(lib.configPath({ APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "win32"), /kaizora[\\/]config\.json$/);
  assert.equal(lib.configPath({ XDG_CONFIG_HOME: "/home/a/.config" }, "linux"), join("/home/a/.config", "kaizora", "config.json"));
  assert.equal(lib.configPath({ KAIZORA_CONFIG: "/tmp/x.json" }, "linux"), "/tmp/x.json");
  // Written owner-only.
  assert.match(source, /writeFile\(path, JSON\.stringify\(config, null, 2\), \{ mode: 0o600 \}\)/);
});

test("arguments: flags, values and typos", () => {
  const { positionals, flags } = lib.parseArgs(["remix", "submit", "p", "--plan", "a.json", "--yes", "--timeout=30"], ["yes"]);
  assert.deepEqual(positionals, ["remix", "submit", "p"]);
  assert.deepEqual(flags, { plan: "a.json", yes: true, timeout: "30" });
  assert.deepEqual(lib.unknownFlags({ yes: true, yse: true }, ["yes"]), ["yse"]);
});

test("re-running the same submit can't charge twice; --new-run is a deliberate repeat", () => {
  const run1 = lib.idempotencyKeyFor({ project: "p", plan: { keep: ["face"], output: { type: "image" } } });
  const sameReordered = lib.idempotencyKeyFor({ plan: { output: { type: "image" }, keep: ["face"] }, project: "p" });
  assert.equal(run1, sameReordered, "same plan content → same key, whatever the key order");
  assert.match(run1, /^cli-[0-9a-f]{40}$/, "valid server idempotency key (16–100 safe characters)");
  assert.notEqual(run1, lib.idempotencyKeyFor({ project: "p", plan: { keep: ["hair"], output: { type: "image" } } }), "a different plan is a new run");
  assert.notEqual(run1, lib.idempotencyKeyFor({ project: "p", plan: { keep: ["face"], output: { type: "image" } } }, "nonce"), "--new-run");
  assert.match(source, /idempotency_key: idempotencyKeyFor\(runOf, flags\["new-run"\]/);
  assert.match(source, /expected_max_credits: estimate\.estimated_max_credits/);
  assert.match(source, /This exact run was already started, so nothing new was charged/);
});

test("credits are spent only after a clear yes (Enter means no)", () => {
  for (const yes of ["y", "Y", "yes", " YES "]) assert.equal(lib.isYes(yes), true, yes);
  for (const no of ["", "n", "no", "yep", "sure", undefined]) assert.equal(lib.isYes(no), false, String(no));
  assert.match(lib.confirmQuestion({ estimated_max_credits: 60 }), /Reserve up to 60 credits\?.*\[y\/N\]/);
  // In a script without --yes it stops instead of guessing.
  assert.match(source, /if \(!process\.stdin\.isTTY\) throw new CliError\("Not confirmed\. Re-run with --yes/);
});

test("exit codes scripts can rely on", () => {
  assert.equal(lib.exitForHttp(401), lib.EXIT.auth);
  assert.equal(lib.exitForHttp(429), lib.EXIT.unavailable);
  assert.equal(lib.exitForHttp(503), lib.EXIT.unavailable);
  assert.equal(lib.exitForToolError("Too many requests for this API key. Try again in 20 seconds."), lib.EXIT.unavailable);
  assert.equal(lib.exitForToolError('This API key does not have the "remix:write" scope.'), lib.EXIT.auth);
  assert.equal(lib.exitForToolError("Plan not found."), lib.EXIT.refused);
});

test("private result links are hidden unless asked for", () => {
  const r = { id: "v", media_type: "image", output_url: "https://x/signed?token=secret", validation: { face: { score: 90, verdict: "pass" } } };
  assert.doesNotMatch(lib.formatResult(r, false), /token=secret/);
  assert.match(lib.formatResult(r, true), /token=secret/);
  assert.match(source, /output_url: r\.output_url \? "\(hidden; use --show-url\)" : null/);
});

test("uploads only of the types the server accepts", () => {
  assert.equal(lib.uploadTypeFor("a.JPG"), "image/jpeg");
  assert.equal(lib.uploadTypeFor("song.m4a"), "audio/mp4");
  assert.equal(lib.uploadTypeFor("doc.pdf"), null);
  assert.match(source, /if \(flags\["rights-confirmed"\] !== true\)/, "rights must be confirmed explicitly");
});

test("the CLI only calls the MCP endpoint (no shell-outs, no other API)", () => {
  assert.doesNotMatch(source, /child_process|exec\(|spawn\(/);
  const fetches = [...source.matchAll(/fetch\(([^,]+),/g)].map((m) => m[1].trim());
  assert.deepEqual(fetches, ["`${creds.url}/api/mcp`", "link.upload_url", "r.output_url"]);
});

// ── The real command, without network ──

test("help and version", () => {
  const help = run(["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /kaizora remix submit <project> --plan plan\.json/);
  assert.equal(run(["--version"]).stdout.trim(), "0.1.0");
});

test("usage mistakes exit 2 with a useful message", () => {
  const typo = run(["remix", "projects", "--jsn"]);
  assert.equal(typo.code, lib.EXIT.usage);
  assert.match(typo.stderr, /Unknown option: --jsn/);
  assert.equal(run(["dance"]).code, lib.EXIT.usage);
  const badId = run(["remix", "status", "not-an-id"], { KAIZORA_API_KEY: KEY, KAIZORA_URL: "http://localhost:9" });
  assert.equal(badId.code, lib.EXIT.usage);
  assert.equal(run(["remix", "add", "2b0c5f7e-0000-4000-8000-000000000000", "a.png"], { KAIZORA_API_KEY: KEY, KAIZORA_URL: "http://localhost:9" }).code, lib.EXIT.usage, "no --rights-confirmed");
});

test("no key → exit 3 and nothing is sent", () => {
  const r = run(["remix", "projects"], { KAIZORA_URL: "http://localhost:9" });
  assert.equal(r.code, lib.EXIT.auth);
  assert.match(r.stderr, /No API key\. Run `kaizora auth`/);
});

test("an unreachable site → exit 6 (retry later), and the key never appears in output", () => {
  const r = run(["credits"], { KAIZORA_API_KEY: KEY, KAIZORA_URL: "http://127.0.0.1:9" });
  assert.equal(r.code, lib.EXIT.unavailable);
  assert.doesNotMatch(r.stdout + r.stderr, /abcdefghijklmnop/);
});

test("auth refuses a pasted value that isn't a key, without saving or echoing it", () => {
  const r = run(["auth", "--url", "http://localhost:9"], {}, "not-a-key\n");
  assert.equal(r.code, lib.EXIT.usage);
  assert.doesNotMatch(r.stdout + r.stderr, /not-a-key/);
});
