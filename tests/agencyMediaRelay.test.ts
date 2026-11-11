import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const { isRemoteUrl, relayUrl } = await import(
  new URL("../lib/agency/mediaRelay.ts", import.meta.url).href
);

const BODY = Buffer.from("0123456789abcdefghij");

// Stands in for storage: honors Range like Supabase does.
async function storage(): Promise<{ url: string; close: () => void }> {
  const server = createServer((req, res) => {
    const match = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? "");
    if (match) {
      const [start, end] = [Number(match[1]), Number(match[2])];
      res.writeHead(206, {
        "content-type": "video/mp4",
        "content-range": `bytes ${start}-${end}/${BODY.length}`,
        "content-length": String(end - start + 1),
      });
      res.end(BODY.subarray(start, end + 1));
      return;
    }
    res.writeHead(200, { "content-type": "video/mp4", "content-length": String(BODY.length) });
    res.end(BODY);
  });
  // All interfaces: "localhost" may resolve to ::1 first (Windows), which a 127.0.0.1-only server refuses.
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  // "localhost" so the URL counts as remote and goes through a name lookup.
  return { url: `http://localhost:${port}/object.mp4`, close: () => server.close() };
}

test("isRemoteUrl picks out links that need a lookup", () => {
  assert.equal(isRemoteUrl("https://abc.supabase.co/storage/v1/object/sign/x.mp4?token=1"), true);
  assert.equal(isRemoteUrl("http://127.0.0.1:4000/abc"), false);
  assert.equal(isRemoteUrl("/tmp/out.mp4"), false);
  assert.equal(isRemoteUrl("-i"), false);
});

test("the relay serves whole files and byte ranges on 127.0.0.1", async () => {
  const upstream = await storage();
  const relayed = await relayUrl(upstream.url);
  try {
    assert.match(relayed.url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]{36}$/);

    const whole = await fetch(relayed.url);
    assert.equal(whole.status, 200);
    assert.equal(whole.headers.get("content-type"), "video/mp4");
    assert.deepEqual(Buffer.from(await whole.arrayBuffer()), BODY);

    const part = await fetch(relayed.url, { headers: { Range: "bytes=5-9" } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), `bytes 5-9/${BODY.length}`);
    assert.equal(Buffer.from(await part.arrayBuffer()).toString(), "56789");
  } finally {
    relayed.release();
    upstream.close();
  }
});

test("the relay refuses ids it doesn't know, and released ones", async () => {
  const upstream = await storage();
  const relayed = await relayUrl(upstream.url);
  relayed.release();
  try {
    assert.equal((await fetch(relayed.url)).status, 404);
    const unknown = relayed.url.replace(/[0-9a-f-]{36}$/, "00000000-0000-0000-0000-000000000000");
    assert.equal((await fetch(unknown)).status, 404);
  } finally {
    upstream.close();
  }
});
