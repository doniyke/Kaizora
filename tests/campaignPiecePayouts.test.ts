// Charles 2026-11-16: multi-piece campaigns are "approve[d] and paid for as they are delivered" (like
// Fiverr milestones: "OK to build? Yes"), and cancellations go Fiverr's way: the other side accepts,
// offers a different split, or declines and the campaign goes on; then the side that asked may take it
// to KAIZORA ("Want me to switch it to Fiverr's way? Yes").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const rules = await import(new URL("../lib/campaigns/piecePayRules.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("each piece is worth the same, and the pieces add up to exactly the creator's part", () => {
  for (const [cents, pieces] of [[90_000, 3], [10_001, 3], [99, 4], [1, 2], [0, 5], [123_457, 7]]) {
    const shares = Array.from({ length: pieces }, (_, i) => rules.pieceShareCents(cents, pieces, i));
    assert.equal(shares.reduce((a: number, b: number) => a + b, 0), cents, `${cents}/${pieces}`);
    assert.ok(Math.max(...shares) - Math.min(...shares) <= 1, `${cents}/${pieces}: within a cent`);
  }
  assert.equal(rules.pieceShareCents(90_000, 3, 0), 30_000);
  assert.equal(rules.pieceShareCents(500, 1, 0), 500, "one piece is the whole part");
});

test("what's already paid is the least a cancellation can give; the release sends only what's left", () => {
  assert.equal(rules.paidShareBps(30_000, 90_000), 3334, "rounded up: never below what was paid");
  assert.equal(rules.paidShareBps(0, 90_000), 0);
  assert.equal(rules.paidShareBps(90_000, 90_000), 10000);
  assert.equal(rules.paidShareBps(5, 0), 0);
  assert.equal(rules.remainingPayoutCents(90_000, 60_000), 30_000);
  assert.equal(rules.remainingPayoutCents(90_000, 90_000), 0, "every piece approved: nothing left to send");
  assert.equal(rules.remainingPayoutCents(22_500, 30_000), 0, "never negative");
});

test("the migration: one payout per piece, server only, and 'declined' allowed", () => {
  const sql = read("supabase/migrations/20261124_campaign_piece_payouts.sql");
  assert.match(sql, /create table if not exists public\.campaign_piece_payouts/);
  assert.match(sql, /constraint campaign_piece_payouts_deliverable_key unique \(deliverable_id\)/);
  assert.match(sql, /alter table public\.campaign_piece_payouts enable row level security;/);
  assert.match(sql, /add column if not exists escalation_note text\s+check \(escalation_note is null or char_length\(escalation_note\) <= 1000\);/);
  assert.match(sql, /check \(status in \('open', 'accepted', 'auto_accepted', 'declined', 'disputed', 'resolved', 'withdrawn'\)\)/);
  assert.match(read("supabase/rollbacks/20261124_campaign_piece_payouts_rollback.sql"), /drop table if exists public\.campaign_piece_payouts;/);
});

test("approving a piece pays it at once (one transfer per piece, never twice) and records its rights", () => {
  const deliveries = read("lib/campaigns/deliveries.ts");
  const approve = deliveries.slice(deliveries.indexOf('.update({ status: "approved", approved_submission_id: submission.id'));
  assert.match(approve, /^[\s\S]*?await payApprovedPieces\(campaign\)\.catch\([\s\S]*?await recordApprovedRights\(campaign\)\.catch\(/, "right after the approval, never blocking it");
  const payments = read("lib/campaigns/payments.ts");
  assert.match(payments, /if \(!payment \|\| payment\.payout_status !== "held"\) return 0;/, "nothing per piece once the whole payout moved");
  assert.match(payments, /amount_cents: pieceShareCents\(creatorCents, deliverables\.length, index\),/);
  assert.match(payments, /if \(error\.code === "23505"\) continue;/, "a second approval of the same piece pays nothing");
  assert.match(payments, /\{ idempotencyKey: `campaign-piece-payout-\$\{row\.id\}` \}/);
  assert.match(payments, /\.\.\.\(payment\.stripe_charge_id \? \{ source_transaction: payment\.stripe_charge_id \} : \{\}\),[\s\S]+?metadata: \{ kind: "campaign_piece_payout"/, "from the brand's charge");
  assert.match(read("lib/campaigns/sweep.ts"), /piecePayouts: await run\("piece payouts", retryPiecePayouts\)/, "a waiting or failed piece is tried again");
});

test("a cancellation never takes back a paid piece", () => {
  const server = read("lib/campaigns/cancellations.ts");
  assert.match(server, /const split = payment \? splitPayment\(payment, Math\.max\(shareBps, floor\.bps\)\)/);
  assert.equal(server.match(/if \(.+ < floor\.bps\) throw new CampaignActionError\(`Approved pieces are already paid/g)?.length, 2, "a counter-offer and KAIZORA's decision");
  assert.match(read("app/campaigns/CancellationPanel.tsx"), /counterCents >= paidPieces/);
  assert.match(read("app/superadmin/campaign-disputes/page.tsx"), /cents >= paidPieces/);
});

test("Fiverr's way: decline keeps the campaign going; then the side that asked may take it to KAIZORA", () => {
  const server = read("lib/campaigns/cancellations.ts");
  assert.match(server, /action: "accept" \| "decline" \| "counter",/);
  assert.match(server, /\.update\(\{ status: "declined", response_note: why, responded_at: now, respond_by: respondByFrom\(Date\.now\(\), settings\), updated_at: now \}\)/);
  const escalate = server.slice(server.indexOf("export async function escalateCancellation"));
  assert.match(escalate, /if \(row\.requested_by !== by\) throw new CampaignActionError\("The side that asked takes it to KAIZORA\.", 403\);/);
  assert.match(escalate, /\.eq\("status", "declined"\)/);
  assert.match(escalate, /\.update\(\{ status: "disputed", escalation_note: why, updated_at: now \}\)/, "its own note: the reason stays as asked");
  assert.match(escalate, /await notifySuperadmins\(campaign, `Cancellation disputed: \$\{campaign\.name\}`\);/);
  for (const [path, side] of [["app/api/campaigns/[id]/actions/route.ts", "brand"], ["app/api/creator/jobs/[id]/route.ts", "creator"]] as const) {
    const route = read(path);
    assert.match(route, /case "cancellation_decline":/, path);
    assert.match(route, new RegExp(`case "cancellation_dispute":[\\s\\S]+?await escalateCancellation\\(campaign, [^,]+, "${side}",`), `${path}: dispute = take it to KAIZORA after a decline`);
  }
  const panel = read("app/campaigns/CancellationPanel.tsx");
  assert.match(panel, /Decline, keep going/);
  assert.match(panel, /send\("cancellation_dispute", \{ cancellation_id: declined\.id, note: text \}/, "only after a decline, by the side that asked");
  assert.doesNotMatch(panel, /send\("cancellation_dispute", \{ cancellation_id: open\.id/, "the side asked no longer disputes directly");
});
