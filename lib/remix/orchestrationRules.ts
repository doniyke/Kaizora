// Multi-model orchestration (v1.0 §28 "Kaizora should determine the
// appropriate model", §31 correction by "Change model"). The router lists every
// model that can honour a request, best first; a run starts with the first and
// moves to the next only when the failure is about that model (an outage, an
// overload, or that model's own input limits). A content or safety refusal is
// final: it is never retried on another model to get around it, and neither
// are errors on our side (account, billing, auth). Pure — no server imports.

export type FallbackDecision = "try_next" | "stop";

type ErrorShape = { status?: number; statusCode?: number; message?: string; name?: string; body?: unknown };

const SAFETY = /content policy|content_policy|safety|nsfw|moderation|flagged|not allowed|prohibited|sensitive/;
const OURS = /unauthori[sz]ed|forbidden|api key|credential|insufficient|balance|billing|payment|quota exceeded for your account/;

/** Whether a failed model call may be repeated on the next model in the route. */
export function fallbackDecision(error: unknown): FallbackDecision {
  const e = (error ?? {}) as ErrorShape;
  const status = Number(e.status ?? e.statusCode);
  const body = typeof e.body === "string" ? e.body : e.body ? JSON.stringify(e.body) : "";
  const text = `${e.name ?? ""} ${e.message ?? ""} ${body}`.toLowerCase();

  // The request may still finish and be billed (falRun.ts): another model would be paid for the same work.
  if (e.name === "FalLostContactError" || e.name === "FalCancelledError") return "stop";
  if (SAFETY.test(text)) return "stop";
  if (status === 401 || status === 402 || status === 403 || OURS.test(text)) return "stop";
  // Outages, overloads, timeouts, network: another model may be up.
  if (status === 429 || status === 408 || (status >= 500 && status < 600)) return "try_next";
  if (/timeout|timed out|econnreset|enotfound|socket|network|fetch failed|unavailable|overloaded/.test(text)) return "try_next";
  // That model's own input limits (sizes, frame rates, counts): the next model has its own.
  if (status === 400 || status === 404 || status === 422 || /validation|unprocessable|invalid|not supported|unsupported/.test(text)) return "try_next";
  return "stop";
}

export type ModelRun<M, R> = { result: R; model: M; fallbackFrom: string[] };

/**
 * Runs `call` on each model in order until one succeeds. Stops at the first
 * failure that must not move to another model, and rethrows the last error
 * when every model failed. `fallbackFrom` names the models that failed first.
 */
export async function runWithFallback<M extends { endpoint: string }, R>(
  models: readonly M[],
  call: (model: M) => Promise<R>,
): Promise<ModelRun<M, R>> {
  if (models.length === 0) throw new Error("No model can run this request.");
  const failed: string[] = [];
  let last: unknown;
  for (const model of models) {
    try {
      return { result: await call(model), model, fallbackFrom: failed };
    } catch (error) {
      last = error;
      failed.push(model.endpoint);
      if (fallbackDecision(error) === "stop") break;
    }
  }
  throw last;
}
