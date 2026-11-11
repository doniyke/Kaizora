// Read models for the project screens, brand file uploads, the project thread
// with agent answers (§18), and distribution planning (§45).

import { supabaseAdmin } from "@/lib/supabaseServer";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { mediaTypeFromMime } from "@/lib/remix/projectRules";
import { expectMedia } from "@/lib/remix/fileSniff";
import { STATUS_LABELS, briefSchema, type Brief } from "@/lib/marketplace/rules";
import { MarketError, displayNames, postMessage, projectFor } from "@/lib/marketplace/server";
import { agentAnswer, creatorFit, distributionPlan } from "@/lib/marketplace/agents";
import { approvedBrief } from "@/lib/marketplace/flow";
import { PROJECT_BUCKET, deliverableLinks } from "@/lib/marketplace/delivery";

const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** Projects the user owns (brand) or works on / was invited to (creator). */
export async function listProjects(userId: string) {
  const [{ data: own }, { data: working }, { data: invited }] = await Promise.all([
    supabaseAdmin.from("mp_projects").select("id, title, status, updated_at, creator_id, brand_id").eq("brand_id", userId).order("updated_at", { ascending: false }),
    supabaseAdmin.from("mp_projects").select("id, title, status, updated_at, creator_id, brand_id").eq("creator_id", userId).order("updated_at", { ascending: false }),
    supabaseAdmin.from("mp_matches").select("project_id, status, mp_projects(id, title, status, updated_at, brand_id, creator_id)").eq("creator_id", userId).eq("status", "contacted"),
  ]);
  const label = (p: { status: keyof typeof STATUS_LABELS }) => STATUS_LABELS[p.status];
  return {
    asBrand: (own ?? []).map((p) => ({ ...p, status_label: label(p) })),
    asCreator: (working ?? []).map((p) => ({ ...p, status_label: label(p) })),
    invitations: (invited ?? []).map((m) => m.mp_projects).filter(Boolean).map((p) => {
      const proj = p as unknown as { status: keyof typeof STATUS_LABELS };
      return { ...(p as object), status_label: label(proj) };
    }),
  };
}

/** Everything one project screen needs, filtered by role (§60). */
export async function projectView(userId: string, projectId: string) {
  const { project, role } = await projectFor(userId, projectId);
  const id = project.id;
  const [briefs, matches, quotes, messages, events, files, reviews, payment, rights, distributions] = await Promise.all([
    supabaseAdmin.from("mp_briefs").select("*").eq("project_id", id).order("created_at"),
    supabaseAdmin.from("mp_matches").select("*").eq("project_id", id).order("rank"),
    supabaseAdmin.from("mp_quotes").select("*").eq("project_id", id).order("version"),
    supabaseAdmin.from("mp_messages").select("*").eq("project_id", id).order("created_at"),
    supabaseAdmin.from("mp_status_events").select("*").eq("project_id", id).order("created_at"),
    supabaseAdmin.from("mp_project_files").select("*").eq("project_id", id).order("created_at"),
    supabaseAdmin.from("mp_reviews").select("*").eq("project_id", id).order("created_at"),
    supabaseAdmin.from("mp_payments").select("id, amount_cents, platform_fee_cents, creator_amount_cents, currency, status, error, paid_at, created_at, stripe_payment_intent_id, stripe_transfer_id").eq("project_id", id).order("created_at"),
    supabaseAdmin.from("mp_rights").select("*").eq("project_id", id).maybeSingle(),
    supabaseAdmin.from("mp_distributions").select("*").eq("project_id", id).order("created_at"),
  ]);
  const names = await displayNames([project.brand_id, project.creator_id ?? "", ...(matches.data ?? []).map((m) => m.creator_id)]);

  // Candidates see only the locked brief and their own match; creators see their own quotes.
  const isBrand = role === "brand";
  const visibleBriefs = isBrand ? briefs.data ?? [] : (briefs.data ?? []).filter((b) => b.status === "approved");
  const visibleMatches = isBrand ? matches.data ?? [] : (matches.data ?? []).filter((m) => m.creator_id === userId);
  return {
    role,
    project: { ...project, status_label: STATUS_LABELS[project.status], brand_name: names.get(project.brand_id) ?? null, creator_name: project.creator_id ? names.get(project.creator_id) ?? null : null },
    briefs: visibleBriefs,
    matches: visibleMatches.map((m) => ({ ...m, display_name: names.get(m.creator_id) ?? "Creator" })),
    quotes: role === "candidate" ? [] : quotes.data ?? [],
    messages: role === "candidate" ? [] : messages.data ?? [],
    events: events.data ?? [],
    files: await Promise.all((files.data ?? []).map(async (f) => ({ ...f, url: await storageFileUrl(PROJECT_BUCKET, f.storage_path) }))),
    reviews: role === "candidate" ? [] : reviews.data ?? [],
    deliverables: role === "candidate" ? [] : await deliverableLinks(userId, id),
    // Payment amounts are shown to both parties; Stripe ids only to the brand who paid.
    payments: role === "candidate" ? [] : (payment.data ?? []).map((p) => (isBrand ? p : { ...p, stripe_payment_intent_id: undefined })),
    rights: role === "candidate" ? null : rights.data,
    distributions: isBrand ? distributions.data ?? [] : [],
  };
}

// ── Brand files (§6) ────────────────────────────────────────────────────────
const FILE_KINDS = ["reference", "product", "brand_guideline", "logo", "other"] as const;

/** The browser uploads to `<projectId>/brand/...`; this registers the file after checking it. */
export async function registerFile(userId: string, projectId: string, storagePath: unknown, kind: unknown, name: unknown) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  if (["completed", "distributed", "cancelled"].includes(project.status)) throw new MarketError(409, "This project is closed.");
  if (typeof storagePath !== "string" || !storagePath.startsWith(`${project.id}/brand/`) || storagePath.includes("..")) {
    throw new MarketError(403, "Invalid file path.");
  }
  if (!FILE_KINDS.includes(kind as (typeof FILE_KINDS)[number])) throw new MarketError(400, "Invalid file type.");
  const { data: blob, error } = await supabaseAdmin.storage.from(PROJECT_BUCKET).download(storagePath);
  if (error || !blob) throw new MarketError(404, "Uploaded file not found.");
  if (blob.size > MAX_FILE_BYTES) {
    await supabaseAdmin.storage.from(PROJECT_BUCKET).remove([storagePath]);
    throw new MarketError(413, "Files must be 50MB or smaller.");
  }
  // Media files are checked by their bytes; documents (guidelines) are kept as "other" media.
  const claimed = mediaTypeFromMime(blob.type);
  const media = claimed && expectMedia(Buffer.from(await blob.arrayBuffer()), claimed) ? claimed : null;
  if (claimed && !media) {
    await supabaseAdmin.storage.from(PROJECT_BUCKET).remove([storagePath]);
    throw new MarketError(415, `This file isn't a valid ${claimed} file.`);
  }
  const { data, error: insertError } = await supabaseAdmin.from("mp_project_files").insert({
    project_id: project.id, uploaded_by: userId, kind, storage_path: storagePath, media_type: media,
    name: typeof name === "string" ? name.slice(0, 200) : null,
  }).select("*").single();
  if (insertError) throw new Error(insertError.message);
  return data;
}

// ── Project thread (§18) ────────────────────────────────────────────────────
export async function sendMessage(userId: string, projectId: string, body: unknown, askAgent: unknown) {
  const { project, role } = await projectFor(userId, projectId, ["brand", "creator"]);
  if (typeof body !== "string" || !body.trim()) throw new MarketError(400, "Write a message.");
  const mine = await postMessage(project.id, role === "brand" ? "brand" : "creator", body.trim(), { senderId: userId });
  if (askAgent !== true) return { messages: [mine] };

  // The agent answers from the project's own context, so nobody re-explains the brief.
  const agent = role === "brand" ? "brand_agent" : "creator_agent";
  const brief = project.approved_brief_id ? (await approvedBrief(project)).content : null;
  const [{ data: quote }, { data: recent }] = await Promise.all([
    project.accepted_quote_id
      ? supabaseAdmin.from("mp_quotes").select("amount_cents, delivery_date, revisions, licensing_terms, requirements").eq("id", project.accepted_quote_id).maybeSingle()
      : supabaseAdmin.from("mp_quotes").select("amount_cents, delivery_date, revisions, status").eq("project_id", project.id).order("version", { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from("mp_messages").select("sender_role, body, is_decision").eq("project_id", project.id).order("created_at", { ascending: false }).limit(20),
  ]);
  let answer: string;
  try {
    answer = await agentAnswer(agent, {
      title: project.title, status: STATUS_LABELS[project.status], due_date: project.due_date,
      intake: project.intake, approved_brief: brief, quote, recent_messages: (recent ?? []).reverse(),
    }, body);
  } catch {
    answer = "I couldn't answer right now. Your message was posted to the project thread.";
  }
  const reply = await postMessage(project.id, agent, answer);
  return { messages: [mine, reply] };
}

/** Creator Agent's fit check on an invitation (§11). */
export async function fitCheck(userId: string, projectId: string) {
  const { project } = await projectFor(userId, projectId, ["candidate", "creator"]);
  const { content } = await approvedBrief(project);
  const { data: profile } = await supabaseAdmin.from("creator_profiles").select("categories, content_types, capabilities, tools, base_price_cents, min_project_cents, turnaround_days").eq("user_id", userId).maybeSingle();
  const { data: portfolio } = await supabaseAdmin.from("creator_portfolio_items").select("title, category, content_type").eq("creator_id", userId).eq("approved", true).limit(20);
  try {
    return await creatorFit(content, { ...(profile ?? {}), portfolio: portfolio ?? [] });
  } catch (error) {
    throw new MarketError(502, `The Creator Agent couldn't check fit right now: ${(error as Error).message}`);
  }
}

// ── Distribution (§45): plan now; publishing needs connected accounts ───────
const PLATFORMS = ["instagram", "tiktok", "youtube", "facebook", "linkedin", "x"];

export async function planDistribution(userId: string, projectId: string, platforms: unknown) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  if (!["completed", "distributed"].includes(project.status)) throw new MarketError(409, "Distribution opens after final approval and payment.");
  const chosen = Array.isArray(platforms) ? platforms.filter((p): p is string => typeof p === "string" && PLATFORMS.includes(p)) : [];
  if (chosen.length === 0) throw new MarketError(400, "Choose at least one platform.");
  const { content } = await approvedBrief(project);
  const { data: deliverable } = await supabaseAdmin.from("mp_deliverables").select("media_type").eq("project_id", project.id).eq("status", "released").limit(1).maybeSingle();
  let posts;
  try {
    posts = await distributionPlan(content as Brief, chosen, deliverable?.media_type ?? "video");
  } catch (error) {
    throw new MarketError(502, `The Brand Agent couldn't plan posts right now: ${(error as Error).message}`);
  }
  // No social account connections exist yet (§61 dependency), so posts wait for one.
  const { data, error } = await supabaseAdmin.from("mp_distributions").insert(posts.map((p) => ({
    project_id: project.id, platform: p.platform, format: p.format, caption: p.caption, hashtags: p.hashtags, status: "needs_connection",
  }))).select("*");
  if (error) throw new Error(error.message);
  await supabaseAdmin.from("mp_projects").update({ distribution_status: "needs_connection", updated_at: new Date().toISOString() }).eq("id", project.id);
  await postMessage(project.id, "brand_agent", `I prepared ${posts.length} post${posts.length === 1 ? "" : "s"} (${chosen.join(", ")}). They'll publish once those social accounts are connected.`);
  return data;
}

export { briefSchema };

/** A one-time upload link for a brand file inside this project's own folder. */
export async function fileUploadUrl(userId: string, projectId: string, filename: unknown) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  const clean = (typeof filename === "string" ? filename : "file").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "file";
  const path = `${project.id}/brand/${Date.now()}-${clean}`;
  const { data, error } = await supabaseAdmin.storage.from(PROJECT_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new Error(error?.message || "Upload link failed");
  return { path, token: data.token };
}
