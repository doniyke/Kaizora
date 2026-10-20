"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { USAGE_RIGHTS_FLAGS, type UsageRightsFlag } from "@/lib/agency/classification";
import { FORMAT_LABELS } from "@/lib/agency/deliveryFormat";
import { decideAutoList } from "@/lib/agency/listingRules";
import { formatBytes, type LibraryModality } from "@/lib/agency/media";
import {
  dangerButtonClass,
  HealthBadge,
  inputClass,
  Notice,
  primaryButtonClass,
  relativeTime,
  ScoreBadge,
  secondaryButtonClass,
} from "../ui";
import { AddToCollectionDialog } from "../collections/AddToCollection";
import { useAgency } from "../context";

interface AuditIssue {
  issue: string;
  severity: "critical" | "moderate" | "minor";
  repaired: boolean;
  detail: string;
}

interface AssetDetail {
  asset: {
    id: string;
    title: string | null;
    description: string | null;
    file_name: string;
    modality: string;
    mime_type: string | null;
    size_bytes: number;
    width: number | null;
    height: number | null;
    duration_seconds: number | null;
    source: string;
    source_path: string;
    content_type: string | null;
    style_tags: string[];
    subject_tags: string[];
    folder_tags: string[];
    usage_rights_flags: string[];
    classification: { language?: string | null; quality_notes?: string | null; confidence?: number | null } | null;
    classified_by_model: string | null;
    score: number | null;
    score_verdict: string | null;
    score_details: {
      axes?: Array<{ axis: string; score: number; note?: string }>;
      top_pain_point?: string | null;
      recommendation?: string | { verdict?: string; reasoning?: string } | null;
      exact_edits?: Array<{ edit?: string; why?: string; effort?: string }>;
    } | null;
    scored_by_model: string | null;
    status: string;
    status_detail: string | null;
    health: string;
    audit_issues: AuditIssue[];
    last_audited_at: string | null;
    audit_acknowledged_at: string | null;
    original_storage_path: string | null;
    duplicate_of: string | null;
    listing_status: string;
    listing_note: string | null;
    listed_asset_id: string | null;
    is_private: boolean;
    client_name: string | null;
    campaign_name: string | null;
    format_tags: string[];
    created_at: string;
  };
  download_url: string | null;
  original_url: string | null;
  thumbnail_url: string | null;
  audit_events: Array<{ id: number; issue: string; severity: string; action: string; detail: string | null; created_at: string }>;
}

const VERDICT_LABELS: Record<string, string> = {
  "monetize-now": "Ready to sell",
  "monetize-with-fixes": "Sellable with fixes",
  "portfolio-only": "Portfolio piece",
  "hold-as-exploration": "Exploration — hold",
  "not-market-ready": "Not market-ready",
};

const ISSUE_LABELS: Record<string, string> = {
  unreadable: "Unreadable",
  corrupt: "Corrupt",
  truncated: "Truncated",
  bad_codec: "Won't play in browsers",
  not_streamable: "Not streamable",
  missing_metadata: "Missing metadata",
  missing_thumbnail: "Missing preview",
  duplicate: "Possible duplicate",
  wrong_aspect: "Wrong shape for where it's going",
  low_resolution: "Below the required resolution",
  loudness: "Audio loudness",
};

// Delivery-format notes: about fit, not damage, so they never flag the file.
const ADVISORY = new Set(["wrong_aspect", "low_resolution", "loudness"]);

// Formats a browser shows natively; TIFF, HEIC and the like preview from the
// JPEG thumbnail instead.
const BROWSER_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/svg+xml"]);

function duration(seconds: number | null): string | null {
  if (!seconds) return null;
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

const LIVE_REFRESH_MS = 4000;
const WATCH_AFTER_ACTION_MS = 2 * 60_000;

export function AssetDrawer({
  assetId,
  onClose,
  onChanged,
  onFilterTag,
}: {
  assetId: string;
  onClose: () => void;
  onChanged: () => void;
  onFilterTag: (tag: string) => void;
}) {
  // The library mounts one drawer per asset (keyed by id), so state starts
  // fresh for each asset.
  const { account } = useAgency();
  const [collecting, setCollecting] = useState(false);
  const [detail, setDetail] = useState<AssetDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  // After an action, keep checking for a while even if the file isn't
  // "analyzing" — an audit or a listing changes other fields.
  const [watchUntil, setWatchUntil] = useState(0);
  const lastSeen = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<AssetDetail>(`/api/agency/library/${assetId}`)
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
        setError(null);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [assetId, version]);

  // Agents work in the background: re-check every few seconds while this
  // file is queued or being analyzed, or just after an action, and refresh
  // the grid whenever something about it changed.
  useEffect(() => {
    const asset = detail?.asset;
    if (!asset) return;
    const seen = [asset.status, asset.health, asset.listing_status, asset.score, asset.last_audited_at, asset.is_private].join("|");
    if (lastSeen.current !== null && lastSeen.current !== seen) onChanged();
    lastSeen.current = seen;

    const working = asset.status === "queued" || asset.status === "processing";
    if (!working && Date.now() > watchUntil) return;
    const timer = setTimeout(() => setVersion((v) => v + 1), LIVE_REFRESH_MS);
    return () => clearTimeout(timer);
  }, [detail, watchUntil, onChanged]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    // The collection dialog handles its own Escape.
    if (collecting) return;
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, collecting]);

  const act = async (
    action: "reanalyze" | "audit" | "list" | "unlist" | "private" | "listable" | "acknowledge",
    done: string,
  ) => {
    setBusy(true);
    try {
      await postJson(`/api/agency/library/${assetId}`, { action });
      setNotice(done);
      onChanged();
      setWatchUntil(Date.now() + WATCH_AFTER_ACTION_MS);
      setVersion((v) => v + 1);
    } catch (err) {
      setNotice((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm("Delete this asset and its stored files from the library? This can't be undone.")) return;
    setBusy(true);
    try {
      await agencyFetch(`/api/agency/library/${assetId}`, { method: "DELETE" });
      onChanged();
      onClose();
    } catch (err) {
      setNotice((err as Error).message);
      setBusy(false);
    }
  };

  const asset = detail?.asset;
  // The same rules the server applies to a manual "list now" (no threshold).
  const listDecision = asset
    ? decideAutoList(
        { ...asset, modality: asset.modality as LibraryModality },
        { auto_list_enabled: true, auto_list_threshold: 0, vault_mode: account.vault_mode, manual: true },
      )
    : null;
  const listBlocked = listDecision && listDecision.action !== "list" ? listDecision.reason : null;
  const recommendation = asset?.score_details?.recommendation;
  // The engine's own edits are concrete; its recommendation often just
  // restates the biggest issue, so it is only the fallback.
  const edits = (asset?.score_details?.exact_edits ?? []).filter((edit) => edit?.edit);
  const recommendationText =
    edits[0]?.edit ??
    (typeof recommendation === "string" ? recommendation : recommendation?.reasoning ?? null);

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Asset details">
      <button type="button" className="absolute inset-0 bg-black/60" aria-label="Close" onClick={onClose} />
      <aside
        data-lenis-prevent
        className="relative h-full w-full max-w-xl overflow-y-auto border-l border-white/10 bg-[#0b0f17] p-5 text-white md:p-6"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-light">{asset?.title || asset?.file_name || "Loading…"}</h2>
            {asset && (
              <p className="mt-1 truncate text-xs text-gray-500">
                {asset.source_path ? `${asset.source_path}/` : ""}
                {asset.file_name}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="text-sm text-gray-400 hover:text-white" aria-label="Close details">
            ✕
          </button>
        </div>

        {error && <Notice tone="error">{error}</Notice>}

        {asset && (
          <div className="space-y-6">
            <div className="overflow-hidden rounded-2xl border border-white/10 bg-black">
              {asset.modality === "image" && (detail.thumbnail_url || detail.download_url) && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={
                    BROWSER_IMAGE_TYPES.has(asset.mime_type ?? "") && detail.download_url
                      ? detail.download_url
                      : (detail.thumbnail_url ?? detail.download_url!)
                  }
                  alt={asset.title ?? asset.file_name}
                  className="max-h-80 w-full object-contain"
                />
              )}
              {asset.modality === "video" && detail.download_url && (
                <video src={detail.download_url} poster={detail.thumbnail_url ?? undefined} controls preload="metadata" className="max-h-80 w-full" />
              )}
              {asset.modality === "audio" && detail.download_url && (
                <audio src={detail.download_url} controls preload="none" className="w-full p-3" />
              )}
              {!["image", "video", "audio"].includes(asset.modality) && (
                <p className="p-6 text-center text-sm text-gray-500">No preview for this file type.</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <ScoreBadge score={asset.score} />
              {asset.score_verdict && <span className="text-gray-300">{VERDICT_LABELS[asset.score_verdict] ?? asset.score_verdict}</span>}
              <span className="text-gray-600">·</span>
              <HealthBadge health={asset.health} />
            </div>

            {asset.status === "failed" && <Notice tone="error">Analysis failed: {asset.status_detail}</Notice>}
            {asset.status !== "ready" && asset.status !== "failed" && <Notice>Still being analyzed…</Notice>}

            {asset.description && <p className="text-sm text-gray-300">{asset.description}</p>}

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
              <dt className="text-gray-500">Type</dt>
              <dd className="text-gray-200">{asset.content_type || asset.modality}</dd>
              <dt className="text-gray-500">Size</dt>
              <dd className="text-gray-200">
                {formatBytes(asset.size_bytes)}
                {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ""}
                {duration(asset.duration_seconds) ? ` · ${duration(asset.duration_seconds)}` : ""}
              </dd>
              <dt className="text-gray-500">Source</dt>
              <dd className="text-gray-200">{asset.source.replace("_", " ")}</dd>
              <dt className="text-gray-500">Added</dt>
              <dd className="text-gray-200">{relativeTime(asset.created_at)}</dd>
              {asset.classification?.language && (
                <>
                  <dt className="text-gray-500">Language</dt>
                  <dd className="text-gray-200">{asset.classification.language}</dd>
                </>
              )}
            </dl>

            <ProjectSection
              key={`${asset.client_name}|${asset.campaign_name}`}
              assetId={asset.id}
              client={asset.client_name}
              campaign={asset.campaign_name}
              formatTags={asset.format_tags}
              onSaved={() => {
                onChanged();
                setVersion((v) => v + 1);
              }}
            />

            {asset.usage_rights_flags.length > 0 && (
              <section>
                <h3 className="text-xs uppercase tracking-wider text-gray-500">Usage rights to check</h3>
                <ul className="mt-2 space-y-1">
                  {asset.usage_rights_flags.map((flag) => (
                    <li key={flag} className="flex items-center gap-2 text-sm text-amber-200">
                      <span aria-hidden>!</span>
                      {USAGE_RIGHTS_FLAGS[flag as UsageRightsFlag] ?? flag}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {(asset.style_tags.length > 0 || asset.subject_tags.length > 0 || asset.folder_tags.length > 0) && (
              <section>
                <h3 className="text-xs uppercase tracking-wider text-gray-500">Tags</h3>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[...asset.subject_tags, ...asset.style_tags].map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => onFilterTag(tag)}
                      className="rounded-full border border-white/10 px-2.5 py-0.5 text-xs text-gray-300 hover:border-red-500/60 hover:text-white"
                    >
                      {tag}
                    </button>
                  ))}
                  {asset.folder_tags.map((tag) => (
                    <span key={`folder-${tag}`} className="rounded-full bg-white/5 px-2.5 py-0.5 text-xs text-gray-500" title="From the folder it came from">
                      📁 {tag}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {asset.score_details?.axes && asset.score_details.axes.length > 0 && (
              <section>
                <h3 className="text-xs uppercase tracking-wider text-gray-500">Decision Layer readiness</h3>
                <ul className="mt-3 space-y-3">
                  {asset.score_details.axes.map((axis) => (
                    <li key={axis.axis}>
                      <div className="flex justify-between text-xs">
                        <span className="text-gray-300">{axis.axis}</span>
                        <span className="text-gray-200">{axis.score}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-white/10" aria-hidden>
                        <div className="h-full rounded-full bg-[#3987e5]" style={{ width: `${axis.score}%` }} />
                      </div>
                      {axis.note && <p className="mt-1 text-xs text-gray-500">{axis.note}</p>}
                    </li>
                  ))}
                </ul>
                {asset.score_details.top_pain_point && (
                  <p className="mt-3 text-xs text-gray-400">
                    <span className="text-gray-300">Biggest issue: </span>
                    {asset.score_details.top_pain_point}
                  </p>
                )}
                {recommendationText && (
                  <p className="mt-1 text-xs text-gray-400">
                    <span className="text-gray-300">Next step: </span>
                    {recommendationText}
                  </p>
                )}
                {edits.length > 1 && (
                  <div className="mt-3">
                    <p className="text-xs text-gray-300">Top edits</p>
                    <ol className="mt-1 list-decimal space-y-1.5 pl-4 text-xs text-gray-400">
                      {edits.slice(0, 3).map((edit, index) => (
                        <li key={index}>
                          {edit.edit}
                          {edit.effort && <span className="text-gray-500"> · {edit.effort}</span>}
                          {edit.why && <span className="block text-gray-500">{edit.why}</span>}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </section>
            )}

            <section>
              <h3 className="text-xs uppercase tracking-wider text-gray-500">Audit</h3>
              <p className="mt-1 text-xs text-gray-500">Last checked {relativeTime(asset.last_audited_at)}</p>
              {asset.audit_issues.length === 0 ? (
                <p className="mt-2 text-sm text-gray-400">No problems found.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {asset.audit_issues.map((issue, index) => (
                    <li key={`${issue.issue}-${index}`} className="text-sm">
                      <span
                        className={
                          issue.repaired
                            ? "text-sky-300"
                            : ADVISORY.has(issue.issue)
                              ? "text-gray-300"
                              : issue.severity === "critical"
                                ? "text-red-300"
                                : "text-amber-200"
                        }
                      >
                        {issue.repaired
                          ? "↻ Repaired"
                          : ADVISORY.has(issue.issue)
                            ? "ⓘ Format note"
                            : issue.severity === "critical"
                              ? "✕ Critical"
                              : "! Flagged"}{" "}
                        · {ISSUE_LABELS[issue.issue] ?? issue.issue}
                      </span>
                      <p className="text-xs text-gray-500">{issue.detail}</p>
                    </li>
                  ))}
                </ul>
              )}
              {detail.audit_events.length > 0 && (
                <details className="mt-3 text-xs text-gray-500">
                  <summary className="cursor-pointer text-gray-400">History ({detail.audit_events.length})</summary>
                  <ul className="mt-2 space-y-1">
                    {detail.audit_events.map((event) => (
                      <li key={event.id}>
                        {new Date(event.created_at).toLocaleString()} — {event.action} {ISSUE_LABELS[event.issue] ?? event.issue}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>

            <section>
              <h3 className="text-xs uppercase tracking-wider text-gray-500">Privacy</h3>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-gray-300">
                  {asset.is_private ? (
                    <>
                      <span aria-hidden>🔒 </span>Private: client work, never listed on the marketplace.
                    </>
                  ) : account.vault_mode ? (
                    "Private Vault is on, so nothing on this account is listed."
                  ) : (
                    "Listable: follows your auto-list rules."
                  )}
                </p>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  disabled={busy}
                  onClick={() =>
                    asset.is_private
                      ? act("listable", "No longer private. It follows your auto-list rules again.")
                      : act(
                          "private",
                          asset.listing_status === "listed"
                            ? "Marked private and taken off the marketplace."
                            : "Marked private. It will never be listed.",
                        )
                  }
                >
                  {asset.is_private ? "Make listable" : "Mark private"}
                </button>
              </div>
            </section>

            <section>
              <h3 className="text-xs uppercase tracking-wider text-gray-500">Marketplace</h3>
              <p className="mt-1 text-sm text-gray-300">
                {asset.listing_status === "listed"
                  ? "Listed"
                  : asset.listing_status === "unlisted"
                    ? "Unlisted"
                    : asset.listing_status === "blocked"
                      ? "Held for review"
                      : asset.listing_status === "failed"
                        ? "Listing failed"
                        : "Not listed"}
                {asset.listing_note && <span className="text-gray-500"> — {asset.listing_note}</span>}
              </p>
              {asset.listed_asset_id && (
                <Link href={`/assets/${asset.listed_asset_id}`} className="mt-1 inline-block text-xs text-red-300 hover:text-red-200">
                  View listing →
                </Link>
              )}
            </section>

            {notice && <Notice>{notice}</Notice>}

            <div className="flex flex-wrap gap-2 border-t border-white/10 pt-4">
              {asset.listing_status === "listed" ? (
                <button
                  type="button"
                  className={secondaryButtonClass}
                  disabled={busy}
                  onClick={() => act("unlist", "Taken off the marketplace. List it again any time.")}
                >
                  Unlist
                </button>
              ) : (
                <button
                  type="button"
                  className={primaryButtonClass}
                  disabled={busy || Boolean(listBlocked)}
                  title={listBlocked ?? undefined}
                  onClick={() =>
                    act(
                      "list",
                      asset.listed_asset_id
                        ? "Putting it back on the marketplace now."
                        : "Listing queued. The Commerce Intake Agent is writing it now.",
                    )
                  }
                >
                  {asset.listing_status === "unlisted" ? "List again" : "List on marketplace"}
                </button>
              )}
              <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => setCollecting(true)}>
                Add to collection
              </button>
              <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => act("reanalyze", "Queued for re-analysis.")}>
                Re-analyze
              </button>
              <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => act("audit", "Queued for an audit.")}>
                Audit now
              </button>
              {asset.health === "flagged" && !asset.audit_acknowledged_at && (
                <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => act("acknowledge", "Flags accepted.")}>
                  Accept flags
                </button>
              )}
              {detail.download_url && (
                <a href={detail.download_url} className={secondaryButtonClass} download>
                  Download
                </a>
              )}
              {detail.original_url && (
                <a href={detail.original_url} className={secondaryButtonClass} download>
                  Original (before repair)
                </a>
              )}
              <button type="button" className={dangerButtonClass} disabled={busy} onClick={remove}>
                Delete
              </button>
            </div>
            {listBlocked && asset.listing_status !== "listed" && <p className="text-xs text-gray-500">{listBlocked}</p>}
          </div>
        )}
      </aside>
      {collecting && (
        <AddToCollectionDialog assetIds={[assetId]} onClose={() => setCollecting(false)} onDone={setNotice} />
      )}
    </div>
  );
}

/** Client, campaign and format: how the library is organized, and editable by hand. */
function ProjectSection({
  assetId,
  client,
  campaign,
  formatTags,
  onSaved,
}: {
  assetId: string;
  client: string | null;
  campaign: string | null;
  formatTags: string[];
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ client: client ?? "", campaign: campaign ?? "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await postJson(`/api/agency/library/${assetId}`, {
        action: "set_project",
        client_name: form.client,
        campaign_name: form.campaign,
      });
      setEditing(false);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section>
      <div className="flex items-center justify-between">
        <h3 className="text-xs uppercase tracking-wider text-gray-500">Client &amp; format</h3>
        {!editing && (
          <button type="button" className="text-xs text-gray-400 hover:text-white" onClick={() => setEditing(true)}>
            Edit
          </button>
        )}
      </div>
      {editing ? (
        <form onSubmit={save} className="mt-2 space-y-2">
          <input
            value={form.client}
            onChange={(e) => setForm({ ...form, client: e.target.value })}
            placeholder="Client or brand"
            aria-label="Client or brand"
            className={inputClass}
            maxLength={80}
          />
          <input
            value={form.campaign}
            onChange={(e) => setForm({ ...form, campaign: e.target.value })}
            placeholder="Campaign or project"
            aria-label="Campaign or project"
            className={inputClass}
            maxLength={80}
          />
          {error && <p className="text-xs text-red-300">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" className={primaryButtonClass} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </button>
            <button type="button" className={secondaryButtonClass} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <p className="mt-2 text-sm text-gray-200">
          {client ?? <span className="text-gray-500">No client</span>}
          <span className="text-gray-500"> › </span>
          {campaign ?? <span className="text-gray-500">No campaign</span>}
        </p>
      )}
      {formatTags.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {formatTags.map((tag) => (
            <span key={tag} className="rounded-full bg-white/5 px-2.5 py-0.5 text-xs text-gray-300">
              {FORMAT_LABELS[tag] ?? tag}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
