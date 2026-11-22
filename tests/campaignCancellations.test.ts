// Cancelling a campaign once a creator is hired, fair to both sides (Charles 2026-11-16, on the
// pattern of Fiverr's Resolution Center; numbers approved: 48 h to answer, half for work delivered
// but not approved, 3 days to review a delivery; then "Match Fiverr" for the kill fee: 0%).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const rules = await import(new URL("../lib/campaigns/cancellationRules.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const S = rules.CANCELLATION_DEFAULTS;
const HOUR = 3_600_000;
const NOW = Date.parse("2026-11-16T12:00:00Z");
const d = (...statuses: string[]) => statuses.map((status) => ({ status }));
const share = (by: "brand" | "creator", deliverables: Array<{ status: string }>, hiredAgoHours = 72, dueDate: string | null = "2026-12-01") =>
  rules.proposedCreatorShare({ by, deliverables, hiredAt: new Date(NOW - hiredAgoHours * HOUR).toISOString(), dueDate, now: NOW, settings: S });

test("the numbers Charles approved are the defaults", () => {
  assert.deepEqual({ ...S }, { responseHours: 48, graceHours: 24, killFeePercent: 0, inProgressPercent: 50, autoApproveDays: 3 });
});

test("like Fiverr: nothing delivered is a full refund, but after the grace period the creator is asked and can dispute", () => {
  const nothing = share("brand", d("todo", "todo"));
  assert.deepEqual(nothing, { shareBps: 0, basis: { rule: "kill_fee", approved: 0, inProgress: 0, total: 2 } });
  assert.equal(rules.shareSentence(nothing.basis, { payout: "$0.00", refund: "$500.00", payoutCents: 0 }), "Nothing delivered yet: the brand gets $500.00 back. If the work had started, the creator can dispute it.");
  const withFee = rules.proposedCreatorShare({ by: "brand", deliverables: d("todo"), hiredAt: new Date(NOW - 72 * HOUR).toISOString(), dueDate: "2026-12-01", now: NOW, settings: { ...S, killFeePercent: 25 } });
  assert.equal(withFee.shareBps, 2500, "a kill fee set in Superadmin still applies");
  assert.match(rules.shareSentence(withFee.basis, { payout: "$112.50", refund: "$387.50", payoutCents: 11250 }), /keeps \$112\.50 \(kill fee\)/);
  assert.match(read("lib/campaigns/cancellations.ts"), /needsAnswer: shareBps > 0 \|\| basis\.rule === "kill_fee" \|\| \(by === "creator" && delivered\)/);
});

test("the brand cancels: what the creator keeps depends on what was done", () => {
  assert.deepEqual(share("brand", d("todo", "todo"), 2), { shareBps: 0, basis: { rule: "grace", approved: 0, inProgress: 0, total: 2 } }, "soon after hiring, nothing delivered: full refund");
  assert.equal(share("brand", d("todo", "todo")).shareBps, 0, "after the grace period, nothing delivered: the kill fee, 0% by default");
  assert.equal(share("brand", d("todo", "todo"), 72, "2026-11-10").basis.rule, "late", "past the due date with nothing delivered: the creator is late");
  assert.equal(share("brand", d("todo", "todo"), 72, "2026-11-10").shareBps, 0);
  assert.equal(share("brand", d("approved", "todo")).shareBps, 5000, "1 of 2 approved");
  assert.equal(share("brand", d("approved", "in_review")).shareBps, 7500, "1 approved + 1 delivered at half");
  assert.equal(share("brand", d("changes_requested", "todo", "todo", "todo")).shareBps, 1250, "a delivery waiting for changes counts at half");
  assert.equal(share("brand", d("approved", "approved")).shareBps, 10000);
});

test("the creator stops: paid for approved deliverables only", () => {
  assert.equal(share("creator", d("approved", "in_review", "todo")).shareBps, 3333);
  assert.equal(share("creator", d("in_review", "todo")).shareBps, 0);
  assert.equal(share("creator", d("approved")).basis.rule, "approved_only");
});

test("the split: KAIZORA keeps its fee on the creator's part only, the brand gets the rest back", () => {
  const payment = { total_cents: 100_000, fee_cents: 10_000 };
  assert.deepEqual(rules.splitPayment(payment, 0), { payoutCents: 0, kaizoraCents: 0, refundCents: 100_000 });
  assert.deepEqual(rules.splitPayment(payment, 2500), { payoutCents: 22_500, kaizoraCents: 2_500, refundCents: 75_000 });
  assert.deepEqual(rules.splitPayment(payment, 10000), { payoutCents: 90_000, kaizoraCents: 10_000, refundCents: 0 });
  for (const bps of [1, 3333, 6667, 9999]) {
    const s = rules.splitPayment(payment, bps);
    assert.equal(s.payoutCents + s.kaizoraCents + s.refundCents, 100_000, `${bps}: every cent accounted for`);
  }
});

test("settings: stored numbers win, anything missing or out of range falls back or is clamped", () => {
  assert.deepEqual(rules.cancellationSettingsFrom({}), S);
  assert.equal(rules.cancellationSettingsFrom({ killFeePercent: 30 }).killFeePercent, 30);
  assert.equal(rules.cancellationSettingsFrom({ killFeePercent: 400 }).killFeePercent, 100);
  assert.equal(rules.cancellationSettingsFrom({ responseHours: "x" }).responseHours, 48);
  assert.equal(rules.respondByFrom(NOW, S), new Date(NOW + 48 * HOUR).toISOString());
  assert.equal(rules.dueForAutoApproval(new Date(NOW - 3 * 24 * HOUR).toISOString(), NOW, S), true);
  assert.equal(rules.dueForAutoApproval(new Date(NOW - 2 * 24 * HOUR).toISOString(), NOW, S), false);
  assert.equal(rules.dueForAutoApproval(null, NOW, S), false);
});

test("the migration: the table, one open request per campaign, server only, the five settings", () => {
  const sql = read("supabase/migrations/20261123_campaign_cancellations.sql");
  assert.match(sql, /create table if not exists public\.campaign_cancellations/);
  assert.match(sql, /create unique index if not exists campaign_cancellations_one_open\s+on public\.campaign_cancellations \(campaign_id\) where status in \('open', 'disputed'\)/);
  assert.match(sql, /alter table public\.campaign_cancellations enable row level security;/);
  for (const [name, key] of Object.entries(rules.CANCELLATION_SETTING_KEYS) as Array<[keyof typeof S, string]>) {
    assert.match(sql, new RegExp(`\\('${key}', ${S[name]}\\)`), `${key} = ${S[name]}`);
  }
  assert.match(sql, /on conflict \(key\) do nothing;/);
  assert.match(sql, /add column if not exists ready_at timestamptz/);
  const rollback = read("supabase/rollbacks/20261123_campaign_cancellations_rollback.sql");
  assert.match(rollback, /drop table if exists public\.campaign_cancellations;/);
});

test("asking: at once when there's nothing to split, otherwise a request the other side answers", () => {
  for (const [path, side] of [["app/api/campaigns/[id]/actions/route.ts", "brand"], ["app/api/creator/jobs/[id]/route.ts", "creator"]] as const) {
    const route = read(path);
    assert.match(route, new RegExp(`const preview = await cancellationPreview\\(campaign, "${side}"\\);\\s+if \\(preview\\?\\.needsAnswer\\) \\{\\s+await requestCancellation\\(campaign, "${side}"`), path);
    assert.match(route, /case "cancellation_counter":/, `${path}: a different split can be offered`);
    assert.match(route, /case "cancellation_withdraw":/);
  }
  const server = read("lib/campaigns/cancellations.ts");
  assert.match(server, /needsAnswer: shareBps > 0 \|\| basis\.rule === "kill_fee" \|\| \(by === "creator" && delivered\)/);
  assert.match(server, /if \(row\.requested_by === by\) throw new CampaignActionError\("The other side answers this request\.", 403\);/);
  assert.match(server, /if \(Date\.now\(\) > Date\.parse\(row\.respond_by\)\) throw new CampaignActionError\("The time to answer has passed/);
  assert.match(server, /if \(!why\) throw new CampaignActionError\("Say why: KAIZORA reads both sides\."\);/, "taking it to KAIZORA needs a reason");
});

test("the money moves once: the request is claimed first, then the campaign, then refund and payout", () => {
  const server = read("lib/campaigns/cancellations.ts");
  const body = server.slice(server.indexOf("async function executeCancellation"));
  const claim = body.indexOf('.in("status", ["open", "disputed"])');
  const cancel = body.indexOf('transitionCampaign(campaign.id, "in_production", { status: "cancelled"');
  const refund = body.indexOf("await refundPart(payment, split.refundCents, row.id");
  const payout = body.indexOf("await releasePayout({ ...payment, payout_cents: split.payoutCents })");
  assert.ok(claim > 0 && claim < cancel && cancel < refund && refund < payout, "claim → cancel → refund → payout");
  const payments = read("lib/campaigns/payments.ts");
  assert.match(payments, /const share = remainingPayoutCents\(split \? payment\.payout_cents! : creatorReceives\(payment\), await piecePayoutsTotal\(payment\.id\)\);/, "approved pieces were paid already");
  assert.match(payments, /\{ idempotencyKey: `campaign-refund-part-\$\{key\}` \}/, "a refund happens once per request");
  assert.match(payments, /if \(cents >= payment\.total_cents\) return refundPayment\(payment, reason\);/);
});

test("no answer in time accepts it; deliveries nobody reviews are approved; both run on the sweep", () => {
  const sweep = read("lib/campaigns/sweep.ts");
  assert.match(sweep, /cancellations: await run\("cancellation answers", sweepCancellations\)/);
  assert.match(sweep, /autoApproved: await run\("auto-approve deliveries", autoApproveDeliveries\)/);
  const server = read("lib/campaigns/cancellations.ts");
  assert.match(server, /\.eq\("status", "open"\)\.lt\("respond_by", new Date\(\)\.toISOString\(\)\)/);
  assert.match(server, /await reviewSubmission\(campaign, submission\.id as string, "approve", null, "system"\);/);
  assert.match(server, /if \(await openCancellation\(campaign\.id\)\) continue;/, "not while a cancellation is open");
  const deliveries = read("lib/campaigns/deliveries.ts");
  assert.match(deliveries, /ready_at: new Date\(\)\.toISOString\(\),/);
  assert.match(deliveries, /kind: by === "system" \? "auto_approved" : "approved",/);
});

test("an approved piece is paid for, so its original unlocks, whatever happens to the campaign after", () => {
  const route = read("app/api/campaigns/[id]/submissions/[submissionId]/route.ts");
  assert.match(route, /const released = deliverable\?\.status === "approved" && deliverable\.approved_submission_id === submission\.id;/, "the approved version only");
  assert.match(read("lib/campaigns/views.ts"), /original_available: deliverable\.status === "approved" && deliverable\.approved_submission_id === row\.id,/);
});

test("disputes are decided by the superadmin only", () => {
  const route = read("app/api/admin/campaign-disputes/route.ts");
  assert.equal(route.match(/const denied = await requireSuperadmin\(req\);\s+if \(denied\) return denied;/g)?.length, 2, "GET and POST");
  assert.match(route, /await resolveDispute\(id, auth\.userId, share,/);
  const page = read("app/superadmin/campaign-disputes/page.tsx");
  assert.match(page, /adminFetch\("\/api\/admin\/campaign-disputes"/);
  // 2026-11-21: the admin links moved into the side panel's Admin group.
  assert.match(read("app/components/adminNav.ts"), /href: "\/superadmin\/campaign-disputes"/);
});

test("both pages show the request, the answer buttons and the outcome", () => {
  const panel = read("app/campaigns/CancellationPanel.tsx");
  for (const action of ["cancellation_accept", "cancellation_counter", "cancellation_dispute", "cancellation_withdraw"]) assert.match(panel, new RegExp(`"${action}"`));
  assert.match(panel, /With no answer, it&apos;s accepted\./);
  assert.match(panel, /Cancellation disputed: KAIZORA is deciding/);
  assert.match(read("app/campaigns/[id]/page.tsx"), /<CancellationPanel\s+state=\{view\.cancellation\}\s+viewer="brand"/);
  assert.match(read("app/creator/jobs/[id]/page.tsx"), /<CancellationPanel\s+state=\{view\.cancellation\}\s+viewer="creator"/);
});
