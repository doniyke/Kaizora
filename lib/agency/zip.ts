// Read zip archives straight out of storage with HTTP range requests, so a
// multi-GB archive is never downloaded to disk or held in memory: the worker
// reads the central directory, then streams one entry at a time.

import yauzl, { type Entry, type ZipFile } from "yauzl";
import { PassThrough, Readable } from "node:stream";
import { fetchRange, remoteSize } from "@/lib/agency/storage";

// yauzl reads the central directory in many tiny pieces (46 bytes, then the
// name...). Fetching those one HTTP request each would mean tens of thousands
// of requests for a large archive, so small reads are served from 1 MB blocks
// fetched once and kept in a small LRU. Entry bodies above a quarter block
// stream straight through without caching.
const BLOCK_SIZE = 1024 * 1024;
const MAX_CACHED_BLOCKS = 16;

class HttpRangeReader extends yauzl.RandomAccessReader {
  private readonly blocks = new Map<number, Promise<Buffer>>();

  constructor(
    private readonly url: string,
    private readonly size: number,
  ) {
    super();
  }

  private block(index: number): Promise<Buffer> {
    const cached = this.blocks.get(index);
    if (cached) {
      // Refresh its place in the LRU.
      this.blocks.delete(index);
      this.blocks.set(index, cached);
      return cached;
    }
    const start = index * BLOCK_SIZE;
    const end = Math.min(this.size, start + BLOCK_SIZE) - 1;
    const pending = fetchRange(this.url, start, end);
    pending.catch(() => this.blocks.delete(index));
    this.blocks.set(index, pending);
    while (this.blocks.size > MAX_CACHED_BLOCKS) {
      const oldest = this.blocks.keys().next().value as number;
      this.blocks.delete(oldest);
    }
    return pending;
  }

  _readStreamForRange(start: number, end: number): Readable {
    const output = new PassThrough();
    const length = end - start;
    if (length <= 0) {
      output.end();
      return output;
    }

    if (length <= BLOCK_SIZE / 4) {
      const first = Math.floor(start / BLOCK_SIZE);
      const last = Math.floor((end - 1) / BLOCK_SIZE);
      const indexes = Array.from({ length: last - first + 1 }, (_, i) => first + i);
      Promise.all(indexes.map((index) => this.block(index)))
        .then((buffers) => {
          const joined = Buffer.concat(buffers);
          const offset = start - first * BLOCK_SIZE;
          output.end(joined.subarray(offset, offset + length));
        })
        .catch((error) => output.destroy(error));
      return output;
    }

    fetch(this.url, { headers: { Range: `bytes=${start}-${end - 1}` } })
      .then((response) => {
        if (response.status !== 206 || !response.body) {
          throw new Error(`Archive range read failed (${response.status}).`);
        }
        const body = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream);
        body.on("error", (error) => output.destroy(error));
        body.pipe(output);
      })
      .catch((error) => output.destroy(error));
    return output;
  }
}

export async function openRemoteZip(url: string): Promise<{ zipfile: ZipFile; size: number }> {
  const size = await remoteSize(url);
  const reader = new HttpRangeReader(url, size);
  const zipfile = await yauzl.fromRandomAccessReaderPromise(reader, size, {
    lazyEntries: true,
    autoClose: false,
    decodeStrings: true,
    validateEntrySizes: true,
    // Windows-made archives use backslashes; let yauzl normalize them.
    strictFileNames: false,
  });
  return { zipfile, size };
}

/** Entries one at a time, in central-directory order. */
export async function* zipEntries(zipfile: ZipFile): AsyncGenerator<Entry> {
  while (true) {
    const next = await new Promise<Entry | null>((resolve, reject) => {
      const cleanup = () => {
        zipfile.off("entry", onEntry);
        zipfile.off("end", onEnd);
        zipfile.off("error", onError);
      };
      const onEntry = (entry: Entry) => {
        cleanup();
        resolve(entry);
      };
      const onEnd = () => {
        cleanup();
        resolve(null);
      };
      const onError = (error: Error) => {
        cleanup();
        reject(error);
      };
      zipfile.on("entry", onEntry);
      zipfile.on("end", onEnd);
      zipfile.on("error", onError);
      zipfile.readEntry();
    });
    if (!next) return;
    yield next;
  }
}
