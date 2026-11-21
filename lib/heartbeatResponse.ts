// A long JSON answer that keeps the connection alive (Charles 2026-11-21: "Bump the decision layer analysis
// time up to 8 minutes"). The app runs on Railway, whose edge closes a request after 5 minutes with no data
// transferred, and lets it run up to 15 minutes while data keeps flowing (docs.railway.com, public
// networking specs and limits). So the answer starts at once: a space every 15 seconds while the work runs
// (JSON allows leading whitespace, so `response.json()` reads it as before), then the JSON. Its real status
// travels inside it as `httpStatus`, since the 200 was sent at the start. Pure (no server imports).

export const HEARTBEAT_MS = 15_000;

/** Whether a heartbeat answer carries a failure (its `httpStatus`), or the response itself failed. */
export function failedAnswer(response: { ok: boolean }, data: unknown): boolean {
  const status = data && typeof data === "object" ? (data as { httpStatus?: unknown }).httpStatus : undefined;
  return !response.ok || (typeof status === "number" && status >= 400);
}

/** Runs `work` while sending a space every `everyMs`, then sends its JSON with its status as `httpStatus`. */
export function withHeartbeat(work: () => Promise<Response>, everyMs = HEARTBEAT_MS): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          /* the reader went away */
        }
      };
      // Something leaves at once, so the edge sees data from the first second.
      send(" ");
      const beat = setInterval(() => send(" "), everyMs);
      try {
        const res = await work();
        let body: unknown = null;
        try {
          body = await res.json();
        } catch {
          body = null;
        }
        const payload =
          body && typeof body === "object" && !Array.isArray(body)
            ? { ...(body as Record<string, unknown>), httpStatus: res.status }
            : { success: false, error: "The analysis answered with something unreadable.", httpStatus: res.status >= 400 ? res.status : 502 };
        send(JSON.stringify(payload));
      } catch (error) {
        console.error("[heartbeat] work failed", { message: error instanceof Error ? error.message : String(error) });
        send(JSON.stringify({ success: false, error: "The analysis failed. Please try again.", httpStatus: 500 }));
      } finally {
        clearInterval(beat);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      // no-transform: the server's gzip would hold the spaces back until the end.
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
