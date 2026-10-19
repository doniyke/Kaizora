import test from "node:test";
import assert from "node:assert/strict";

const { TimeoutError, withTimeout } = await import(
  new URL("../lib/agency/timeouts.ts", import.meta.url).href
);

test("withTimeout passes a result through", async () => {
  assert.equal(await withTimeout(Promise.resolve(42), 1000, "too slow"), 42);
});

test("withTimeout passes a failure through", async () => {
  await assert.rejects(withTimeout(Promise.reject(new Error("boom")), 1000, "too slow"), /boom/);
});

test("withTimeout rejects a promise that never settles", async () => {
  const never = new Promise<never>(() => undefined);
  await assert.rejects(withTimeout(never, 20, "Storage didn't answer."), (error: unknown) => {
    assert.ok(error instanceof TimeoutError);
    assert.equal((error as Error).message, "Storage didn't answer.");
    return true;
  });
});
