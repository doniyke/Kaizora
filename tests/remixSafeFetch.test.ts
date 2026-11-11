import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const { fetchWithLimit, FetchLimitError } = await import(
  new URL("../lib/remix/safeFetch.ts", import.meta.url).href
);

// A tiny local server with one route per behaviour under test.
const server = createServer((req, res) => {
  if (req.url === "/ok") {
    res.writeHead(200, { "content-type": "image/png; charset=binary" });
    res.end(Buffer.alloc(10, 1));
  } else if (req.url === "/declared-big") {
    res.writeHead(200, { "content-type": "image/png", "content-length": "5000" });
    res.end(Buffer.alloc(5000, 1));
  } else if (req.url === "/streamed-big") {
    // No content-length: the cap must be enforced while streaming.
    res.writeHead(200, { "content-type": "image/png" });
    res.write(Buffer.alloc(600, 1));
    res.end(Buffer.alloc(600, 1));
  } else if (req.url === "/redirect") {
    res.writeHead(302, { location: "/ok" });
    res.end();
  } else {
    res.writeHead(404);
    res.end();
  }
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
test.after(() => server.close());

const failedWith = (failure: string) => (e: unknown) =>
  e instanceof FetchLimitError && (e as { failure: string }).failure === failure;

test("downloads a small file with its mime type", async () => {
  const { buffer, mime } = await fetchWithLimit(`${base}/ok`, 1000);
  assert.equal(buffer.length, 10);
  assert.equal(mime, "image/png");
});

test("refuses a body whose declared size exceeds the cap", async () => {
  await assert.rejects(fetchWithLimit(`${base}/declared-big`, 1000), failedWith("too_large"));
});

test("refuses a streamed body that grows past the cap", async () => {
  await assert.rejects(fetchWithLimit(`${base}/streamed-big`, 1000), failedWith("too_large"));
});

test("refuses to follow redirects", async () => {
  await assert.rejects(fetchWithLimit(`${base}/redirect`, 1000), failedWith("unavailable"));
});

test("reports missing files and unreachable hosts as unavailable", async () => {
  await assert.rejects(fetchWithLimit(`${base}/missing`, 1000), failedWith("unavailable"));
  await assert.rejects(fetchWithLimit("http://127.0.0.1:1/x", 1000), failedWith("unavailable"));
});

test("reads data: URLs", async () => {
  const { buffer, mime } = await fetchWithLimit("data:image/png;base64,AAECAw==", 1000);
  assert.equal(buffer.length, 4);
  assert.equal(mime, "image/png");
});
