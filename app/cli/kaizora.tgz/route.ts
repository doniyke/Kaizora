import { readFile } from "node:fs/promises";
import path from "node:path";
import { cliPackageFiles, cliTarballName, tarGz } from "@/lib/cliTarball";

/**
 * GET /cli/kaizora.tgz — the kaizora CLI, the same package as on npm. Download it, or install it straight
 * from the link: `npm install -g https://kaizora.ai/cli/kaizora.tgz`. Built from cli/ once per server
 * and kept in memory (a few KB). Public: the CLI holds no secrets, and a key is still needed to use it.
 */

let cached: Promise<{ body: Buffer; name: string }> | null = null;

async function build(): Promise<{ body: Buffer; name: string }> {
  const dir = path.join(process.cwd(), "cli");
  const pkg = JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"));
  const files = await Promise.all(
    cliPackageFiles(pkg).map(async ({ name, mode }) => ({
      path: `package/${name}`,
      data: await readFile(path.join(dir, name)),
      mode,
    })),
  );
  return { body: tarGz(files), name: cliTarballName(pkg) };
}

export async function GET() {
  cached ??= build().catch((error) => {
    cached = null;
    throw error;
  });
  try {
    const { body, name } = await cached;
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (error) {
    console.error("[cli] building the download failed", error);
    return new Response("The CLI download isn't available right now. Try again shortly, or install it with: npm install -g kaizora", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
