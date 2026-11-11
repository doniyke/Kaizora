// Bounded downloads for remix routes. Callers validate the URL first (see
// sourceAccess.ts); this layer makes sure an allowed host cannot redirect us
// elsewhere or exhaust memory with an oversized body.

export type FetchLimitFailure = "unavailable" | "too_large";

export class FetchLimitError extends Error {
  // Declared explicitly (not a parameter property) so the module also loads
  // under Node's strip-only TypeScript mode used by the test runner.
  failure: FetchLimitFailure;

  constructor(failure: FetchLimitFailure, message: string) {
    super(message);
    this.name = "FetchLimitError";
    this.failure = failure;
  }
}

export type LimitedDownload = { buffer: Buffer; mime: string | null };

/**
 * Downloads `url` into memory, refusing redirects and anything larger than
 * `maxBytes`. Supports data: URLs as well as http(s).
 */
export async function fetchWithLimit(url: string, maxBytes: number): Promise<LimitedDownload> {
  let res: Response;
  try {
    // A redirect makes fetch reject, so it is reported as unavailable.
    res = await fetch(url, { redirect: "error" });
  } catch {
    throw new FetchLimitError("unavailable", "The file could not be downloaded.");
  }

  if (!res.ok || !res.body) {
    throw new FetchLimitError("unavailable", `The file could not be downloaded (${res.status}).`);
  }

  const declared = Number(res.headers.get("content-length") || 0);
  if (declared > maxBytes) {
    await res.body.cancel().catch(() => {});
    throw new FetchLimitError("too_large", "The file is too large.");
  }

  const chunks: Buffer[] = [];
  let total = 0;
  const reader = res.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new FetchLimitError("too_large", "The file is too large.");
    }
    chunks.push(Buffer.from(value));
  }

  const mime = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase() || null;
  return { buffer: Buffer.concat(chunks), mime };
}
