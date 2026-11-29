// Enterprise build order steps 2–4 and training: team seats and roles, sign-in policies, the activity log,
// approvals, client review, reports, performance, sequences, localization, creative tests, MCP tools.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const team = await import(new URL("../lib/enterprise/teamRules.ts", import.meta.url).href);
const approvals = await import(new URL("../lib/enterprise/approvalRules.ts", import.meta.url).href);
const activity = await import(new URL("../lib/enterprise/activityRules.ts", import.meta.url).href);
const reports = await import(new URL("../lib/enterprise/reportRules.ts", import.meta.url).href);
const perf = await import(new URL("../lib/enterprise/performanceRules.ts", import.meta.url).href);
const seq = await import(new URL("../lib/enterprise/sequenceRules.ts", import.meta.url).href);
const training = await import(new URL("../lib/enterprise/training.ts", import.meta.url).href);

const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");

const token = (claims: Record<string, unknown>) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;

// ── Roles and policies ──────────────────────────────────────────────────────

test("roles grant what they say, and nothing more", () => {
  assert.equal(team.can("owner", "manage"), true);
  assert.equal(team.can("admin", "manage"), true);
  assert.equal(team.can("producer", "edit"), true);
  assert.equal(team.can("producer", "manage"), false);
  assert.equal(team.can("producer", "approve"), false);
  assert.equal(team.can("reviewer", "approve"), true);
  assert.equal(team.can("reviewer", "edit"), false);
  assert.equal(team.can("viewer", "view"), true);
  assert.equal(team.can("viewer", "edit"), false);
  assert.equal(team.permissionForMethod("GET"), "view");
  assert.equal(team.permissionForMethod("DELETE"), "edit");
});

test("only owners, admins and producers of every client create in the Studio and Campaigns", () => {
  assert.equal(team.canCreateInWorkspace("producer", false), true);
  assert.equal(team.canCreateInWorkspace("producer", true), false);
  assert.equal(team.canCreateInWorkspace("reviewer", false), false);
  assert.equal(team.canCreateInWorkspace("viewer", false), false);
});

test("someone limited to some clients reaches only the routes that narrow to their clients", () => {
  assert.equal(team.clientLimitedMayUse("/api/agency/clients/abc"), true);
  assert.equal(team.clientLimitedMayUse("/api/agency/library"), true);
  assert.equal(team.clientLimitedMayUse("/api/agency/approvals/x"), true);
  assert.equal(team.clientLimitedMayUse("/api/agency/overview"), false);
  assert.equal(team.clientLimitedMayUse("/api/agency/team"), false);
  assert.equal(team.clientLimitedMayUse("/api/agency/activity"), false);
  assert.equal(team.clientLimitedMayUse("/api/agency/librarything"), false);
});

test("invites: valid addresses, allowed domains, known clients, a role", () => {
  const ok = team.cleanInvite({ email: "Ana@Studio.com, ben@studio.com ana@studio.com", role: "producer" }, { inviteDomains: [], existingClients: [] });
  assert.deepEqual(ok, { ok: true, emails: ["ana@studio.com", "ben@studio.com"], role: "producer", clients: null });
  assert.equal(team.cleanInvite({ email: "not-an-email", role: "viewer" }, { inviteDomains: [], existingClients: [] }).ok, false);
  assert.equal(team.cleanInvite({ email: "x@gmail.com", role: "viewer" }, { inviteDomains: ["studio.com"], existingClients: [] }).ok, false);
  assert.equal(team.cleanInvite({ email: "x@studio.com", role: "owner" }, { inviteDomains: [], existingClients: [] }).ok, false);
  assert.equal(team.cleanInvite({ email: "x@studio.com", role: "viewer", clients: ["Nope"] }, { inviteDomains: [], existingClients: ["Acme"] }).ok, false);
  assert.deepEqual(team.cleanInvite({ email: "x@studio.com", role: "viewer", clients: ["Acme"] }, { inviteDomains: [], existingClients: ["Acme"] }).clients, ["Acme"]);
  assert.equal(team.seatsUsed([{ status: "active" }, { status: "invited" }, { status: "removed" }]), 2);
  assert.equal(team.cleanDomain("@Studio.com"), "studio.com");
  assert.equal(team.cleanDomain("https://studio.com/x"), "studio.com");
  assert.equal(team.cleanDomain("nope"), null);
  assert.ok(team.PUBLIC_EMAIL_DOMAINS.has("gmail.com"));
  assert.match(read("app/api/agency/security/sso/route.ts"), /PUBLIC_EMAIL_DOMAINS\.has\(domain\)/);
  assert.match(read("lib/enterprise/team.ts"), /user\.emailConfirmed === false/);
});

test("the session's sign-in level and methods are read from the token", () => {
  assert.deepEqual(team.sessionClaims(token({ aal: "aal2", amr: [{ method: "password" }, { method: "totp" }] })), { aal: "aal2", methods: ["password", "totp"] });
  assert.deepEqual(team.sessionClaims(token({ aal: "aal1", amr: [{ method: "sso/saml" }] })).methods, ["sso/saml"]);
  assert.deepEqual(team.sessionClaims("garbage"), { aal: null, methods: [] });
  assert.deepEqual(team.sessionClaims(null), { aal: null, methods: [] });
});

test("two-step sign-in applies to everyone; SSO to everyone but the owner", () => {
  const strict = { require_mfa: true, sso_required: true };
  assert.equal(team.policyFailure(strict, "owner", { aal: "aal1", methods: ["password"] }), "MFA_REQUIRED");
  assert.equal(team.policyFailure(strict, "owner", { aal: "aal2", methods: ["password", "totp"] }), null);
  assert.equal(team.policyFailure(strict, "producer", { aal: "aal2", methods: ["password", "totp"] }), "SSO_REQUIRED");
  assert.equal(team.policyFailure(strict, "producer", { aal: "aal2", methods: ["sso/saml", "totp"] }), null);
  assert.equal(team.policyFailure({ require_mfa: false, sso_required: false }, "viewer", { aal: null, methods: [] }), null);
});

// ── Approvals ───────────────────────────────────────────────────────────────

test("approval chains: named steps, team steps say who decides, at most five", () => {
  const ok = approvals.cleanSteps([{ name: " Creative  lead ", kind: "team", roles: ["admin", "producer", "owner"] }, { name: "Client", kind: "client", roles: ["admin"] }]);
  assert.deepEqual(ok, { ok: true, steps: [{ name: "Creative lead", kind: "team", roles: ["admin", "producer"] }, { name: "Client", kind: "client", roles: [] }] });
  assert.equal(approvals.cleanSteps([]).ok, false);
  assert.equal(approvals.cleanSteps([{ name: "", kind: "team", roles: ["admin"] }]).ok, false);
  assert.equal(approvals.cleanSteps([{ name: "Legal", kind: "team", roles: [] }]).ok, false);
  assert.equal(approvals.cleanSteps(Array.from({ length: 6 }, () => ({ name: "x", kind: "client" }))).ok, false);
  assert.deepEqual(approvals.stepsFrom(null), approvals.DEFAULT_STEPS);
});

test("each decision moves the approval the right way", () => {
  const steps = [
    { name: "Lead", kind: "team", roles: ["admin"] },
    { name: "Client", kind: "client", roles: [] },
  ];
  assert.deepEqual(approvals.advance({ status: "in_review", current_step: 0, steps }, "approved"), { status: "in_review", current_step: 1, done: false });
  assert.deepEqual(approvals.advance({ status: "in_review", current_step: 1, steps }, "approved"), { status: "approved", current_step: 1, done: true });
  assert.deepEqual(approvals.advance({ status: "in_review", current_step: 1, steps }, "changes_requested"), { status: "changes_requested", current_step: 1, done: false });
  assert.throws(() => approvals.advance({ status: "approved", current_step: 1, steps }, "approved"));
  assert.equal(approvals.canDecide(steps[0], "admin"), true);
  assert.equal(approvals.canDecide(steps[0], "reviewer"), false);
  assert.equal(approvals.canDecide(steps[0], "owner"), true);
  assert.equal(approvals.canDecide(steps[1], "owner"), false, "client steps are decided on the link");
});

test("nobody approves their own submission, except the owner", () => {
  assert.equal(approvals.selfApprovalBlocked("u1", "u1", "admin"), true);
  assert.equal(approvals.selfApprovalBlocked("u1", "u1", "owner"), false);
  assert.equal(approvals.selfApprovalBlocked("u1", "u2", "reviewer"), false);
});

// ── Activity log and CSV ─────────────────────────────────────────────────────

test("CSV cells can't run as formulas, and quotes are escaped", () => {
  assert.equal(activity.csvCell("=HYPERLINK(\"x\")"), `"'=HYPERLINK(""x"")"`);
  assert.equal(activity.csvCell("+1"), `"'+1"`);
  assert.equal(activity.csvCell("@sum"), `"'@sum"`);
  assert.equal(activity.csvCell("plain"), `"plain"`);
  const csv = activity.activityCsv([{ id: 1, actor_label: "ana@studio.com", action: "team.invited", target_type: null, target_id: null, client_name: null, detail: { summary: "ben@studio.com as Producer" }, created_at: "2026-11-29T10:00:00Z" }]);
  assert.match(csv, /Invited someone: ben@studio\.com as Producer/);
});

test("requests made for a workspace are named in plain words", () => {
  assert.equal(activity.requestLabel("POST", "/api/remix/projects/0f8fad5b-d9cb-469f-a165-70867728950e/jobs"), "Started a generation");
  assert.equal(activity.requestLabel("POST", "/api/campaigns"), "Created a campaign");
  assert.equal(activity.actionGroup("security.policy_changed"), "Security");
});

// ── Reports ─────────────────────────────────────────────────────────────────

test("report periods: presets, custom dates (end inclusive), at most a year", () => {
  const now = new Date("2026-11-29T12:00:00Z");
  const preset = reports.reportPeriod({ days: "7" }, now);
  assert.equal((preset.to.getTime() - preset.from.getTime()) / 86_400_000, 7);
  const custom = reports.reportPeriod({ from: "2026-11-01", to: "2026-11-30" });
  assert.equal(custom.to.toISOString(), "2026-12-01T00:00:00.000Z");
  assert.ok("error" in reports.reportPeriod({ from: "2026-11-30", to: "2026-11-01" }));
  assert.ok("error" in reports.reportPeriod({ from: "2025-01-01", to: "2026-11-01" }));
});

test("client rollups add up, with weighted averages", () => {
  const rows = reports.normalizeRows([
    { client_name: "Acme", campaign_name: "Summer", files_added: 10, files_scored: 10, avg_score: 80, studio_credits: 100, campaigns: 1, avg_turnaround_days: 4, approvals_approved: 1, avg_approval_hours: 10, campaign_spend_cents: 50000 },
    { client_name: "Acme", campaign_name: "Winter", files_added: 30, files_scored: 30, avg_score: 60, studio_credits: 50, campaigns: 1, avg_turnaround_days: 6, approvals_approved: 3, avg_approval_hours: 2, campaign_spend_cents: 0 },
    { client_name: null, campaign_name: null, files_added: 5 },
  ]);
  const clients = reports.byClient(rows);
  assert.equal(clients[0].client, "Acme");
  assert.equal(clients[0].totals.files_added, 40);
  assert.equal(clients[0].totals.avg_score, 65);
  assert.equal(clients[0].totals.avg_turnaround_days, 5);
  assert.equal(clients[0].totals.avg_approval_hours, 4);
  assert.equal(clients.at(-1).client, null);
  assert.match(reports.reportCsv(rows), /"Acme","Summer","10"/);
});

// ── Performance and creative tests ──────────────────────────────────────────

test("engagement, and a winner only with a clear lead", () => {
  assert.equal(perf.engagementRate({ views: 1000, likes: 40, comments: 5, shares: 5 }), 5);
  assert.equal(perf.engagementRate({ views: 0, likes: 4 }), null);
  assert.equal(perf.variantValue("decision_layer", { score: 77 }), 77);
  assert.equal(perf.variantValue("views", { metrics: { views: 9 } }), 9);
  assert.deepEqual(perf.leader([{ id: "a", value: 100 }, { id: "b", value: 95 }]).clear, false);
  assert.deepEqual(perf.leader([{ id: "a", value: 100 }, { id: "b", value: 80 }]).clear, true);
  assert.deepEqual(perf.leader([{ id: "a", value: 100 }, { id: "b", value: null }]).clear, false);
  const lines = perf.performanceLines([
    { platform: "instagram", caption: "Low", metrics: { views: 1000, likes: 10 }, posted_at: null },
    { platform: "tiktok", caption: "High", metrics: { views: 1000, likes: 90 }, posted_at: null },
  ]);
  assert.match(lines[0], /^tiktok: 1000 views, 9% engagement; caption "High"/);
});

// ── Sequences ───────────────────────────────────────────────────────────────

test("sequences: 2–20 valid shots; frame from the first shot; silence for silent shots", () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  assert.equal(seq.cleanSequence({ version_ids: [id] }).ok, false);
  assert.equal(seq.cleanSequence({ version_ids: [id, "x"] }).ok, false);
  assert.deepEqual(seq.cleanSequence({ version_ids: [id, id], transition: "fade" }), { ok: true, versionIds: [id, id], transition: "fade" });
  assert.deepEqual(seq.targetSize({ width: 2160, height: 3840 }), { width: 1080, height: 1920 });
  const args = seq.sequenceArgs(["a.mp4", "b.mp4"], [{ width: 1080, height: 1920, duration: 5, hasAudio: true }, { width: 720, height: 1280, duration: 4, hasAudio: false }], "fade", "out.mp4");
  const filter = args[args.indexOf("-filter_complex") + 1];
  assert.match(filter, /anullsrc|asplit=1\[s0\]/);
  assert.match(filter, /concat=n=2:v=1:a=1\[v\]\[a\]/);
  assert.match(filter, /\[s0\]atrim=0:4\.000/, "a silent shot's audio label goes straight into its filter");
  assert.doesNotMatch(filter, /\],/, "no comma right after a label");
  assert.match(filter, /fade=t=out:st=4\.750/);
  assert.ok(args.includes("anullsrc=r=48000:cl=stereo"));
  assert.throws(() => seq.sequenceArgs(["a", "b"], [{ width: 1, height: 1, duration: 200, hasAudio: true }, { width: 1, height: 1, duration: 200, hasAudio: true }], "cut", "o"));
});

// ── Training ────────────────────────────────────────────────────────────────

test("training: unique lesson keys, quizzes scored on the server, answers never sent", () => {
  const keys = training.TRAINING.flatMap((m: { lessons: Array<{ key: string }> }) => m.lessons.map((l) => l.key));
  assert.equal(new Set(keys).size, keys.length);
  for (const m of training.TRAINING) {
    assert.ok(m.quiz.length >= 1, m.key);
    for (const q of m.quiz) assert.ok(q.answer >= 0 && q.answer < q.options.length, `${m.key}: ${q.question}`);
    assert.ok(!JSON.stringify(training.publicQuiz(m)).includes('"answer"'));
  }
  const security = training.findModule("security");
  const right = security.quiz.map((q: { answer: number }) => q.answer);
  assert.deepEqual(training.scoreQuiz(security, right), { score: 100, passed: true, correct: right.map(() => true) });
  assert.equal(training.scoreQuiz(security, []).passed, false);
  assert.equal(training.moduleProgress(security, new Set(security.lessons.map((l: { key: string }) => l.key)), 100).complete, true);
});

// ── Security properties of the code ─────────────────────────────────────────

test("the Studio and Campaigns act for a workspace only on their own routes (never the superadmin check)", () => {
  const remix = read("lib/remix/auth.ts");
  assert.match(remix, /studioPath\(req\)/);
  assert.match(remix, /pathname\.startsWith\("\/api\/remix\/"\)/);
  assert.match(read("lib/campaigns/http.ts"), /brandSide/);
  assert.match(read("lib/superadminServer.ts"), /requireRemixUser\(req\)/);
});

test("every Enterprise route resolves the workspace through requireAgencyAccount", () => {
  const access = read("lib/agency/access.ts");
  assert.match(access, /resolveWorkspace\(user, req\.headers\.get\(WORKSPACE_HEADER\)\)/);
  assert.match(access, /policyRefusal\(actor, user\.token\)/);
  assert.match(access, /clientLimitedMayUse/);
  for (const route of ["app/api/agency/team/route.ts", "app/api/agency/security/route.ts", "app/api/agency/activity/route.ts", "app/api/agency/settings/route.ts", "app/api/agency/model/route.ts"]) {
    assert.match(read(route), /requireAgencyAccount\(req, "manage"\)/, route);
  }
});

test("a workspace's localization can only be resumed by that workspace", () => {
  assert.match(read("app/api/agency/clients/[clientId]/localize/route.ts"), /\.eq\("owner_id", auth\.userId\)/);
});

test("Decision Layer runs are checked against the caller's session", () => {
  for (const route of ["app/api/decision-layer/evaluate/route.ts", "app/api/decision-layer-video/evaluate/route.ts", "app/api/decision-layer-audio/evaluate/route.ts", "app/api/decision-layer-text/evaluate/route.ts"]) {
    const source = read(route);
    assert.match(source, /const caller = await decisionLayerCaller\(/, route);
    assert.doesNotMatch(source, /const userId = formData\.get\("userId"\)/, route);
  }
  assert.match(read("lib/enterprise/decisionLayerCaller.ts"), /session\.id !== claimed/);
});

test("the teams migration keeps history append-only and teammates out of each other's rows", () => {
  const migration = read("supabase/migrations/20261130_enterprise_teams_control.sql");
  assert.match(migration, /before update or delete on public\.enterprise_audit_log/);
  assert.match(migration, /using \(user_id = auth\.uid\(\) and status = 'active'\)/);
  assert.match(migration, /m\.role in \('admin', 'producer'\)\s+and m\.client_names is null/);
  for (const table of ["enterprise_audit_log", "enterprise_sso", "enterprise_approvals", "library_share_feedback", "enterprise_training_progress"]) {
    assert.match(migration, new RegExp(`alter table public\\.${table} enable row level security`), table);
  }
  const scale = read("supabase/migrations/20261201_enterprise_reports_scale.sql");
  assert.match(scale, /revoke execute on function public\.enterprise_report\(uuid, timestamptz, timestamptz\) from public, anon, authenticated/);
});

test("client feedback goes through the link's own checks and a per-visitor limit", () => {
  const source = read("lib/enterprise/shareFeedback.ts");
  assert.match(source, /unlockShareLink\(token, visitor\)/);
  assert.match(source, /if \(!link\.allow_feedback\)/);
  assert.match(source, /feedbackLimiter\.blocked\(key\)/);
  assert.match(source, /\.eq\("collection_id", link\.collection_id\)/);
});

test("MCP: the workspace tools honor scopes and client limits", () => {
  const source = read("lib/agency/mcpServer.ts");
  for (const tool of ["list_clients", "get_client_workspace", "list_decision_layer_runs", "get_decision_layer_run", "list_approvals", "list_campaigns", "get_campaign"]) {
    assert.match(source, new RegExp(`"${tool}"`), tool);
  }
  assert.match(source, /scope\.allowed\("campaigns:read"\)/);
  assert.match(read("lib/agency/apiKeys.ts"), /"campaigns:read":/);
});
