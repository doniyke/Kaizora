// Brand-to-creator workflow up to production (§6–17): intake, briefs, matching,
// outreach, selection and quotes. Every step checks the caller's role and the
// project status, and records history.

import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  briefSchema,
  intakeSchema,
  isQuoteExpired,
  quoteSchema,
  topMatches,
  CATEGORY_LABELS,
  type Brief,
  type MatchCreator,
} from "@/lib/marketplace/rules";
import { MarketError, assertId, moveStatus, postMessage, projectFor, displayNames, type ProjectRow } from "@/lib/marketplace/server";
import { generateBriefs } from "@/lib/marketplace/agents";

const issue = (e: { issues: Array<{ path: PropertyKey[]; message: string }> }) =>
  `${e.issues[0]?.path.join(".") || "input"}: ${e.issues[0]?.message || "invalid"}`;

// ── 1. Brand submits a concept (§6) ─────────────────────────────────────────
export async function createProject(brandId: string, raw: unknown, title?: unknown) {
  const parsed = intakeSchema.safeParse(raw);
  if (!parsed.success) throw new MarketError(400, issue(parsed.error));
  const intake = parsed.data;
  const name = typeof title === "string" && title.trim() ? title.trim().slice(0, 160) : intake.concept.slice(0, 80);
  const { data, error } = await supabaseAdmin
    .from("mp_projects")
    .insert({
      brand_id: brandId,
      title: name,
      intake,
      budget_min_cents: intake.budget_min_cents ?? null,
      budget_max_cents: intake.budget_max_cents ?? null,
      due_date: intake.due_date ?? null,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  await supabaseAdmin.from("mp_status_events").insert({ project_id: data.id, to_status: "brief_submitted", actor_id: brandId });
  return data as ProjectRow;
}

// ── 2. Brand Agent proposes briefs; brand approves / edits / regenerates / rejects (§7–8) ──
export async function proposeBriefs(userId: string, projectId: string) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  if (!["brief_submitted", "brief_generated"].includes(project.status)) {
    throw new MarketError(409, "Briefs can only be generated before one is approved.");
  }
  const { data: brand } = await supabaseAdmin.from("brand_profiles").select("brand_name, guidelines").eq("user_id", userId).maybeSingle();
  let briefs: Brief[];
  try {
    briefs = await generateBriefs(intakeSchema.parse(project.intake), brand);
  } catch (error) {
    throw new MarketError(502, `The Brand Agent couldn't write briefs right now: ${(error as Error).message}`);
  }
  // Earlier drafts stay as history.
  await supabaseAdmin.from("mp_briefs").update({ status: "superseded" }).eq("project_id", project.id).eq("status", "draft");
  const { data, error } = await supabaseAdmin
    .from("mp_briefs")
    .insert(briefs.map((content, i) => ({
      project_id: project.id, version: 1, option_label: `Brief ${"ABC"[i]}`, status: "draft", content, created_by: null,
    })))
    .select("*");
  if (error) throw new Error(error.message);
  await moveStatus(project, "brief_generated", userId, `${briefs.length} brief options generated`);
  await postMessage(project.id, "brand_agent", `I prepared ${briefs.length} brief options: ${briefs.map((b) => b.title).join("; ")}. Approve one, edit it, or ask me to regenerate.`);
  return data;
}

/** Editing creates a new version; the old one is kept as superseded. */
export async function editBrief(userId: string, projectId: string, briefId: string, content: unknown) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  if (project.status !== "brief_generated") throw new MarketError(409, "Only unapproved briefs can be edited.");
  const parsed = briefSchema.safeParse(content);
  if (!parsed.success) throw new MarketError(400, issue(parsed.error));
  const { data: old } = await supabaseAdmin.from("mp_briefs").select("*").eq("id", assertId(briefId, "brief id")).eq("project_id", project.id).maybeSingle();
  if (!old || old.status !== "draft") throw new MarketError(404, "Brief not found.");
  await supabaseAdmin.from("mp_briefs").update({ status: "superseded" }).eq("id", old.id);
  const { data, error } = await supabaseAdmin
    .from("mp_briefs")
    .insert({ project_id: project.id, version: old.version + 1, option_label: old.option_label, status: "draft", content: parsed.data, created_by: userId })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function rejectBrief(userId: string, projectId: string, briefId: string) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  const { data, error } = await supabaseAdmin
    .from("mp_briefs")
    .update({ status: "rejected" })
    .eq("id", assertId(briefId, "brief id"))
    .eq("project_id", project.id)
    .eq("status", "draft")
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new MarketError(404, "Brief not found.");
}

/** Approval locks the brief: it becomes the project's source of truth (§8). */
export async function approveBrief(userId: string, projectId: string, briefId: string) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  if (project.status !== "brief_generated") throw new MarketError(409, "A brief is already approved for this project.");
  const { data: brief } = await supabaseAdmin.from("mp_briefs").select("*").eq("id", assertId(briefId, "brief id")).eq("project_id", project.id).maybeSingle();
  if (!brief || brief.status !== "draft") throw new MarketError(404, "Brief not found.");
  const { error } = await supabaseAdmin.from("mp_briefs").update({ status: "approved", approved_at: new Date().toISOString() }).eq("id", brief.id);
  if (error) throw new Error(error.message);
  await supabaseAdmin.from("mp_briefs").update({ status: "superseded" }).eq("project_id", project.id).eq("status", "draft");
  const content = brief.content as Brief;
  const updated = await moveStatus(project, "brief_approved", userId, `Approved ${brief.option_label ?? "brief"} v${brief.version}`, {
    approved_brief_id: brief.id,
    title: content.title,
    budget_min_cents: content.budget_min_cents ?? project.budget_min_cents,
    budget_max_cents: content.budget_max_cents ?? project.budget_max_cents,
  });
  await postMessage(project.id, "system", `Brief "${content.title}" (v${brief.version}) approved and locked.`, { decision: true });
  return updated;
}

export async function approvedBrief(project: ProjectRow): Promise<{ id: string; version: number; content: Brief; approved_at: string }> {
  if (!project.approved_brief_id) throw new MarketError(409, "This project has no approved brief yet.");
  const { data } = await supabaseAdmin.from("mp_briefs").select("id, version, content, approved_at").eq("id", project.approved_brief_id).single();
  return { ...data!, content: briefSchema.parse(data!.content) };
}

// ── 3. Matching (§9–12) ─────────────────────────────────────────────────────
async function matchCandidates(excludeId: string): Promise<MatchCreator[]> {
  const { data: profiles, error } = await supabaseAdmin.from("creator_profiles").select("*").neq("user_id", excludeId).limit(500);
  if (error) throw new Error(error.message);
  if (!profiles?.length) return [];
  const ids = profiles.map((p) => p.user_id);
  const [{ data: perf }, { data: portfolio }, names] = await Promise.all([
    supabaseAdmin.from("mp_creator_performance").select("*").in("creator_id", ids),
    supabaseAdmin.from("creator_portfolio_items").select("id, creator_id, title, category, content_type, description").in("creator_id", ids).eq("approved", true),
    displayNames(ids),
  ]);
  const perfBy = new Map((perf ?? []).map((p) => [p.creator_id, p]));
  return profiles.map((p) => {
    const stats = perfBy.get(p.user_id);
    return {
      creator_id: p.user_id,
      display_name: names.get(p.user_id) ?? null,
      categories: p.categories ?? [],
      content_types: p.content_types ?? [],
      capabilities: p.capabilities ?? [],
      base_price_cents: p.base_price_cents,
      min_project_cents: p.min_project_cents,
      turnaround_days: p.turnaround_days,
      available: p.available,
      rating: stats?.avg_rating === null || stats?.avg_rating === undefined ? null : Number(stats.avg_rating),
      rating_count: Number(stats?.rating_count ?? 0),
      completed_projects: Number(stats?.completed_projects ?? 0),
      portfolio: (portfolio ?? []).filter((i) => i.creator_id === p.user_id),
    };
  });
}

export async function runMatching(userId: string, projectId: string) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  if (!["brief_approved", "matching", "creators_contacted"].includes(project.status)) {
    throw new MarketError(409, "Approve a brief before matching creators.");
  }
  const { content: brief } = await approvedBrief(project);
  const candidates = await matchCandidates(project.brand_id);
  if (candidates.length === 0) {
    throw new MarketError(422, "No creators have set up a marketplace profile yet, so there is no one to match.");
  }
  const top = topMatches(brief, candidates);
  // Earlier proposals that weren't contacted are replaced; contacted ones are kept for history.
  await supabaseAdmin.from("mp_matches").delete().eq("project_id", project.id).eq("status", "proposed");
  const portfolioById = new Map(candidates.flatMap((c) => c.portfolio.map((i) => [i.id, i])));
  const rows = top.map((m, i) => ({
    project_id: project.id,
    creator_id: m.creator_id,
    rank: i + 1,
    score: m.score,
    breakdown: m.breakdown,
    explanation: m.explanation,
    portfolio: m.portfolio_ids.map((id) => portfolioById.get(id)).filter(Boolean),
    status: "proposed",
  }));
  const { data, error } = await supabaseAdmin.from("mp_matches").upsert(rows, { onConflict: "project_id,creator_id", ignoreDuplicates: false }).select("*");
  if (error) throw new Error(error.message);
  if (project.status !== "matching") await moveStatus(project, "matching", userId, `${rows.length} creators matched`);
  await postMessage(project.id, "brand_agent", `I found ${rows.length} creator${rows.length === 1 ? "" : "s"} for "${brief.title}" in ${CATEGORY_LABELS[brief.suggested_creator_category]}. Review them and contact the ones you like.`);
  return (data ?? []).sort((a, b) => a.rank - b.rank);
}

/** Brand Agent sends the locked brief to the matched creators (§11). */
export async function contactCreators(userId: string, projectId: string) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  if (project.status !== "matching") throw new MarketError(409, "Match creators first.");
  const { data, error } = await supabaseAdmin
    .from("mp_matches")
    .update({ status: "contacted" })
    .eq("project_id", project.id)
    .eq("status", "proposed")
    .select("creator_id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new MarketError(409, "There are no matched creators to contact.");
  await moveStatus(project, "creators_contacted", userId, `${data.length} creators contacted`);
  await postMessage(project.id, "brand_agent", "I shared the approved brief, deliverables, timeline, budget range, reference assets and licensing requirements with the matched creators.");
  return data.length;
}

export async function declineProject(userId: string, projectId: string, reason?: unknown) {
  const { project, role } = await projectFor(userId, projectId, ["candidate"]);
  if (role !== "candidate") throw new MarketError(409, "Only invited creators can decline.");
  await supabaseAdmin.from("mp_matches").update({ status: "declined" }).eq("project_id", project.id).eq("creator_id", userId);
  await postMessage(project.id, "creator_agent", `A matched creator declined this project${typeof reason === "string" && reason.trim() ? `: ${reason.trim().slice(0, 300)}` : "."}`);
}

// ── 4. Brand selects one creator (§14) ──────────────────────────────────────
export async function selectCreator(userId: string, projectId: string, creatorId: string) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  if (project.status !== "creators_contacted") throw new MarketError(409, "Contact the matched creators before selecting one.");
  const cid = assertId(creatorId, "creator id");
  const { data: match } = await supabaseAdmin.from("mp_matches").select("*").eq("project_id", project.id).eq("creator_id", cid).maybeSingle();
  if (!match || match.status !== "contacted") throw new MarketError(404, "That creator isn't an active match for this project.");
  await supabaseAdmin.from("mp_matches").update({ status: "selected" }).eq("id", match.id);
  // The others leave active consideration but stay in history (§14).
  await supabaseAdmin.from("mp_matches").update({ status: "released" }).eq("project_id", project.id).neq("id", match.id).in("status", ["proposed", "contacted"]);
  const selected = await moveStatus(project, "creator_selected", userId, "Creator selected", { creator_id: cid });
  const requested = await moveStatus(selected, "quote_requested", userId, "Quote requested");
  const names = await displayNames([cid]);
  await postMessage(project.id, "system", `${names.get(cid)} was selected. Waiting for their quote.`, { decision: true });
  return requested;
}

// ── 5. Quotes (§15–16): versioned, never overwritten ────────────────────────
export async function submitQuote(userId: string, projectId: string, raw: unknown) {
  const { project, role } = await projectFor(userId, projectId, ["creator"]);
  if (role !== "creator" || project.status !== "quote_requested") throw new MarketError(409, "A quote isn't being requested right now.");
  const parsed = quoteSchema.safeParse(raw);
  if (!parsed.success) throw new MarketError(400, issue(parsed.error));
  const q = parsed.data;
  const { data: last } = await supabaseAdmin.from("mp_quotes").select("id, version, status").eq("project_id", project.id).order("version", { ascending: false }).limit(1).maybeSingle();
  if (last && ["submitted", "modification_requested"].includes(last.status)) {
    await supabaseAdmin.from("mp_quotes").update({ status: "superseded" }).eq("id", last.id);
  }
  const { data, error } = await supabaseAdmin
    .from("mp_quotes")
    .insert({
      project_id: project.id,
      creator_id: userId,
      version: (last?.version ?? 0) + 1,
      amount_cents: q.amount_cents,
      delivery_date: q.delivery_date ?? null,
      revisions: q.revisions,
      requirements: q.requirements ?? null,
      notes: q.notes ?? null,
      licensing_terms: q.licensing_terms ?? null,
      expires_at: new Date(Date.now() + q.valid_days * 86_400_000).toISOString(),
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  await moveStatus(project, "quote_submitted", userId, `Quote v${data.version} submitted`);
  await postMessage(project.id, "creator_agent", `Quote v${data.version} submitted: ${(q.amount_cents / 100).toFixed(2)} USD, ${q.revisions} revision${q.revisions === 1 ? "" : "s"}${q.delivery_date ? `, delivery by ${q.delivery_date}` : ""}.`, { decision: true });
  return data;
}

export async function respondToQuote(userId: string, projectId: string, quoteId: string, action: unknown, note: unknown) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  if (project.status !== "quote_submitted") throw new MarketError(409, "There is no quote waiting for a decision.");
  if (action !== "approve" && action !== "modify" && action !== "reject") throw new MarketError(400, "Choose approve, modify or reject.");
  const { data: quote } = await supabaseAdmin.from("mp_quotes").select("*").eq("id", assertId(quoteId, "quote id")).eq("project_id", project.id).maybeSingle();
  if (!quote || quote.status !== "submitted") throw new MarketError(404, "Quote not found.");
  const text = typeof note === "string" ? note.trim().slice(0, 2000) : "";

  if (isQuoteExpired(quote)) {
    await supabaseAdmin.from("mp_quotes").update({ status: "expired" }).eq("id", quote.id);
    await moveStatus(project, "quote_requested", userId, `Quote v${quote.version} expired`);
    throw new MarketError(410, "This quote has expired. The creator has been asked for a new one.");
  }
  const now = new Date().toISOString();
  if (action === "approve") {
    await supabaseAdmin.from("mp_quotes").update({ status: "approved", response_note: text || null, responded_at: now }).eq("id", quote.id);
    const approved = await moveStatus(project, "quote_approved", userId, `Quote v${quote.version} approved`, { accepted_quote_id: quote.id });
    const production = await moveStatus(approved, "production", userId, "Production approved");
    await postMessage(project.id, "system", `Quote v${quote.version} approved. Production has started; the approved brief is the production specification.`, { decision: true });
    return production;
  }
  await supabaseAdmin.from("mp_quotes").update({ status: action === "modify" ? "modification_requested" : "rejected", response_note: text || null, responded_at: now }).eq("id", quote.id);
  const back = await moveStatus(project, "quote_requested", userId, action === "modify" ? "Modification requested" : "Quote rejected");
  await postMessage(project.id, "brand_agent", action === "modify"
    ? `The brand asked for changes to quote v${quote.version}${text ? `: ${text}` : "."} Please send a revised quote.`
    : `The brand rejected quote v${quote.version}${text ? `: ${text}` : "."}`, { decision: true });
  return back;
}
