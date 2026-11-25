// The kaizora CLI as an npm-style package tarball (.tgz), built from cli/ when the site serves it
// (Charles 2026-11-25: "Can't find the MCP and CLI connection"; Davis: publish to npm AND offer it as a
// download). The same file is what `npm install -g https://kaizora.ai/cli/kaizora.tgz` installs, so the
// download and the npm package are one package. Pure, Node built-ins only, so the tests import it directly.

import { gzipSync } from "node:zlib";

export type TarFile = { path: string; data: Buffer | string; mode?: number };

const BLOCK = 512;
/** A fixed date, as npm itself uses, so the same files always give the same bytes. */
const MTIME = Math.floor(Date.UTC(1985, 9, 26, 8, 15) / 1000);

/** A number as the zero-padded octal a tar header field holds, ending in NUL. */
function octal(value: number, width: number): string {
  return value.toString(8).padStart(width - 1, "0") + "\0";
}

function header(path: string, size: number, mode: number): Buffer {
  if (Buffer.byteLength(path) > 100) throw new Error(`Path too long for a tar header: ${path}`);
  const h = Buffer.alloc(BLOCK, 0);
  h.write(path, 0, 100, "utf8");
  h.write(octal(mode, 8), 100, 8, "ascii");
  h.write(octal(0, 8), 108, 8, "ascii"); // uid
  h.write(octal(0, 8), 116, 8, "ascii"); // gid
  h.write(octal(size, 12), 124, 12, "ascii");
  h.write(octal(MTIME, 12), 136, 12, "ascii");
  h.fill(0x20, 148, 156); // the checksum counts its own field as spaces
  h.write("0", 156, 1, "ascii"); // a regular file
  h.write("ustar\0", 257, 6, "ascii");
  h.write("00", 263, 2, "ascii");
  let sum = 0;
  for (const byte of h) sum += byte;
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return h;
}

/** A gzipped ustar archive of these files, in this order. */
export function tarGz(files: readonly TarFile[]): Buffer {
  const parts: Buffer[] = [];
  for (const file of files) {
    const data = typeof file.data === "string" ? Buffer.from(file.data, "utf8") : file.data;
    parts.push(header(file.path, data.length, file.mode ?? 0o644), data);
    const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
    if (pad) parts.push(Buffer.alloc(pad, 0));
  }
  parts.push(Buffer.alloc(BLOCK * 2, 0));
  return gzipSync(Buffer.concat(parts), { level: 9 });
}

type CliPackageJson = { name?: unknown; version?: unknown; files?: unknown; bin?: unknown };

/**
 * Which files of cli/ go in the package, as npm would pack them: package.json plus its "files", under
 * "package/", with the "bin" scripts executable.
 */
export function cliPackageFiles(pkg: CliPackageJson): { name: string; mode: number }[] {
  const files = Array.isArray(pkg.files) ? pkg.files.filter((f): f is string => typeof f === "string") : [];
  if (files.length === 0) throw new Error("cli/package.json lists no files");
  if (files.some((f) => f.includes("..") || f.startsWith("/") || /[*?]/.test(f))) {
    throw new Error("cli/package.json files must be plain paths inside cli/");
  }
  const bins = new Set(
    (typeof pkg.bin === "string" ? [pkg.bin] : pkg.bin && typeof pkg.bin === "object" ? Object.values(pkg.bin) : [])
      .filter((b): b is string => typeof b === "string")
      .map((b) => b.replace(/^\.\//, "")),
  );
  return ["package.json", ...files.filter((f) => f !== "package.json")].map((name) => ({ name, mode: bins.has(name) ? 0o755 : 0o644 }));
}

/** "kaizora-cli-0.1.0.tgz": the download's file name. */
export function cliTarballName(pkg: CliPackageJson): string {
  const version = typeof pkg.version === "string" && /^[0-9A-Za-z.+-]+$/.test(pkg.version) ? pkg.version : "latest";
  return `kaizora-cli-${version}.tgz`;
}
