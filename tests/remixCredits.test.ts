import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { deliveredVideoSeconds, remixCreditActionKey } = await import(
  new URL("../lib/remix/pricing.ts", import.meta.url).href
);

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const migration = read("../supabase/migrations/20261027_remix_credit_reservations.sql");
const route = read("../app/api/ai-generate/route.ts");

// ── Pricing on what is delivered ─────────────────────────────

test("only Kling delivers 10s video; other models price at 5s", () => {
  assert.equal(deliveredVideoSeconds("video", "kling", 10), 10);
  assert.equal(deliveredVideoSeconds("video", "kling", 5), 5);
  assert.equal(deliveredVideoSeconds("video", "default", 10), 5);
  assert.equal(deliveredVideoSeconds("video", "seeddance", 10), 5);
  assert.equal(deliveredVideoSeconds("vid2vid", "default", 10), 5);
});

test("action keys follow the delivered length", () => {
  assert.equal(remixCreditActionKey("video", "kling", 10), "remix_video_10s");
  assert.equal(remixCreditActionKey("video", "default", 10), "remix_video_5s");
  assert.equal(remixCreditActionKey("video", "seeddance", 10), "remix_video_5s");
  assert.equal(remixCreditActionKey("vid2vid", "wan", 10), "remix_video_5s");
  assert.equal(remixCreditActionKey("audio", "default", 10), "remix_audio");
  assert.equal(remixCreditActionKey("aud2aud", "auto", 8), "remix_audio");
  assert.equal(remixCreditActionKey("variation", "default", 8), "remix_image");
  assert.equal(remixCreditActionKey("char", "pulid", undefined), "remix_image");
});

// ── Migration safety (static checks; the SQL itself needs a database) ──

test("reservation functions are server-only", () => {
  for (const fn of [
    "kaizora_reserve_remix_credits(uuid, integer, text, text)",
    "kaizora_settle_remix_credits(uuid)",
    "kaizora_refund_remix_credits(uuid, text)",
  ]) {
    assert.ok(
      migration.includes(`revoke execute on function public.${fn}\n  from public, anon, authenticated;`),
      `${fn} is not revoked from browser roles`,
    );
    assert.match(migration, new RegExp(`grant execute on function public\\.${fn.replace(/[().]/g, "\\$&")}\\s+to service_role;`));
  }
});

test("reserve locks the credit row and spends bonus → subscription → purchased", () => {
  const reserve = migration.slice(
    migration.indexOf("function public.kaizora_reserve_remix_credits"),
    migration.indexOf("function public.kaizora_settle_remix_credits"),
  );
  assert.match(reserve, /from public\.user_credits\s+where user_id = p_user_id\s+for update;/);
  assert.match(reserve, /v_bonus_debit := least\(v_bonus, p_amount\);/);
  assert.match(reserve, /v_subscription_debit := least\(v_subscription, p_amount - v_bonus_debit\);/);
  assert.match(reserve, /v_purchased_debit := p_amount - v_bonus_debit - v_subscription_debit;/);
  assert.match(reserve, /if v_total < p_amount then/);
});

test("refund only touches an open reservation, once", () => {
  const refund = migration.slice(migration.indexOf("function public.kaizora_refund_remix_credits"));
  assert.match(refund, /where id = p_reservation_id and status = 'reserved'\s+for update;/);
  assert.match(refund, /set status = 'refunded'/);
});

test("ai-generate charges in one place, via reservation", () => {
  assert.doesNotMatch(route, /forceDeduct\(/);
  assert.doesNotMatch(route, /canAfford\(/);
  assert.match(route, /reserveCredits\(userId, actionKey, cost/);
  assert.match(route, /settleCreditReservation\(reservation\.reservationId\)/);
  assert.match(route, /refundCreditReservation\(reservation\.reservationId/);
});
