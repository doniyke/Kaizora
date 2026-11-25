// The CLI download (/cli/kaizora.tgz): an npm-style package built from cli/ on the server, the same files
// npm publishes. Checks the archive is valid tar (headers, checksums, padding), packs what package.json
// lists with the bin executable, and that the package can be published.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const { tarGz, cliPackageFiles, cliTarballName } = await import(new URL("../lib/cliTarball.ts", import.meta.url).href);
const pkg = JSON.parse(readFileSync(new URL("../cli/package.json", import.meta.url), "utf8"));
const route = readFileSync(new URL("../app/cli/kaizora.tgz/route.ts", import.meta.url), "utf8");

type Entry = { name: string; mode: number; size: number; data: string };

/** Reads a plain ustar archive, checking each header's checksum. */
function untar(buf: Buffer): Entry[] {
  const out: Entry[] = [];
  let at = 0;
  while (at + 512 <= buf.length) {
    const h = buf.subarray(at, at + 512);
    if (h.every((b) => b === 0)) break;
    const field = (from: number, len: number) => h.subarray(from, from + len).toString("ascii").split("\0")[0].trim();
    const stored = parseInt(field(148, 8), 8);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i];
    assert.equal(stored, sum, "header checksum");
    assert.equal(h.subarray(257, 263).toString("ascii"), "ustar\0");
    const size = parseInt(field(124, 12), 8);
    out.push({
      name: h.subarray(0, 100).toString("utf8").split("\0")[0],
      mode: parseInt(field(100, 8), 8),
      size,
      data: buf.subarray(at + 512, at + 512 + size).toString("utf8"),
    });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  assert.ok(buf.subarray(at, at + 1024).every((b) => b === 0), "ends with two empty blocks");
  return out;
}

test("tarGz makes a valid gzipped tar with sizes, modes and padding", () => {
  const big = "x".repeat(1300);
  const entries = untar(gunzipSync(tarGz([
    { path: "package/a.txt", data: "hello" },
    { path: "package/run.mjs", data: big, mode: 0o755 },
  ])));
  assert.deepEqual(entries.map((e) => [e.name, e.mode, e.size]), [
    ["package/a.txt", 0o644, 5],
    ["package/run.mjs", 0o755, 1300],
  ]);
  assert.equal(entries[1].data, big);
});

test("the same files always give the same bytes", () => {
  const files = [{ path: "package/a.txt", data: "same" }];
  assert.deepEqual(tarGz(files), tarGz(files));
});

test("a path too long for a tar header is refused", () => {
  assert.throws(() => tarGz([{ path: `package/${"a".repeat(100)}`, data: "" }]), /too long/);
});

test("the package holds package.json and what it lists, with the bin executable", () => {
  assert.deepEqual(cliPackageFiles(pkg), [
    { name: "package.json", mode: 0o644 },
    { name: "kaizora.mjs", mode: 0o755 },
    { name: "lib.mjs", mode: 0o644 },
    { name: "README.md", mode: 0o644 },
  ]);
  assert.throws(() => cliPackageFiles({ files: ["../secret"] }), /plain paths/);
  assert.throws(() => cliPackageFiles({ files: ["*.mjs"] }), /plain paths/);
  assert.throws(() => cliPackageFiles({}), /no files/);
});

test("the download is named by version, and the package can be published to npm", () => {
  assert.equal(cliTarballName(pkg), `kaizora-cli-${pkg.version}.tgz`);
  assert.equal(cliTarballName({ version: "../x" }), "kaizora-cli-latest.tgz");
  assert.equal(pkg.name, "kaizora");
  assert.equal(pkg.private, undefined, "a private package can't be published");
  assert.equal(pkg.bin.kaizora, "./kaizora.mjs");
  // The route packs files under package/, as npm does.
  assert.match(route, /path: `package\/\$\{name\}`/);
});

test("system tar reads the real CLI package", (t) => {
  const files = cliPackageFiles(pkg).map(({ name, mode }: { name: string; mode: number }) => ({
    path: `package/${name}`,
    data: readFileSync(new URL(`../cli/${name}`, import.meta.url)),
    mode,
  }));
  const dir = mkdtempSync(join(tmpdir(), "kz-cli-tgz-"));
  try {
    const file = join(dir, "kaizora.tgz");
    writeFileSync(file, tarGz(files));
    const r = spawnSync("tar", ["-tzf", file], { encoding: "utf8" });
    if (r.error) return t.skip("no tar on this machine");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split("\n"), ["package/package.json", "package/kaizora.mjs", "package/lib.mjs", "package/README.md"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
