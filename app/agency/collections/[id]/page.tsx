"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch, postJson } from "@/lib/agency/client";
import {
  dangerButtonClass,
  EmptyState,
  inputClass,
  Notice,
  Panel,
  primaryButtonClass,
  relativeTime,
  ScoreBadge,
  secondaryButtonClass,
} from "../../ui";

interface ShareLink {
  id: string;
  label: string;
  url: string | null;
  has_password: boolean;
  allow_download: boolean;
  expires_at: string | null;
  revoked_at: string | null;
  state: "active" | "revoked" | "expired";
  view_count: number;
  last_viewed_at: string | null;
  created_at: string;
}

interface CollectionDetail {
  collection: { id: string; name: string; description: string | null; updated_at: string };
  items: Array<{
    id: string;
    title: string | null;
    file_name: string;
    modality: string;
    score: number | null;
    is_private: boolean;
    listing_status: string;
    status: string;
    thumbnail_url: string | null;
  }>;
  links: ShareLink[];
  events: Array<{
    id: number;
    event: "view" | "download" | "password_failed";
    link_label: string | null;
    asset_name: string | null;
    visitor: string | null;
    created_at: string;
  }>;
  /** What clients said on links that take feedback. */
  feedback?: Array<{
    id: string;
    kind: "comment" | "approved" | "changes_requested";
    name: string;
    email: string | null;
    body: string | null;
    link_label: string | null;
    asset_name: string | null;
    created_at: string;
  }>;
}

const EXPIRY_OPTIONS: Array<[string, string]> = [
  ["30", "Expires in 30 days"],
  ["7", "Expires in 7 days"],
  ["90", "Expires in 90 days"],
  ["", "Never expires"],
];

const MODALITY_ICONS: Record<string, string> = {
  image: "🖼",
  video: "🎬",
  audio: "🎧",
  text: "📝",
  document: "📄",
  other: "📦",
};

const STATE_STYLES: Record<ShareLink["state"], string> = {
  active: "border-emerald-400/50 text-emerald-200",
  expired: "border-amber-400/50 text-amber-200",
  revoked: "border-white/15 text-gray-500",
};

function NewLinkForm({ collectionId, onCreated }: { collectionId: string; onCreated: (link: ShareLink) => void }) {
  const [form, setForm] = useState({ label: "", password: "", allow_download: false, allow_feedback: true, expires: "30" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { link } = await postJson<{ link: ShareLink }>(`/api/agency/collections/${collectionId}/links`, {
        label: form.label,
        password: form.password || null,
        allow_download: form.allow_download,
        allow_feedback: form.allow_feedback,
        expires_in_days: form.expires ? Number(form.expires) : null,
      });
      setForm({ label: "", password: "", allow_download: false, allow_feedback: true, expires: "30" });
      onCreated(link);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-2xl border border-white/10 p-4 md:grid-cols-2">
      <label className="text-xs text-gray-400 md:col-span-2">
        Who is it for?
        <input
          value={form.label}
          onChange={(event) => setForm({ ...form, label: event.target.value })}
          placeholder="e.g. Acme brand team"
          className={`${inputClass} mt-1`}
          maxLength={120}
          required
        />
      </label>
      <label className="text-xs text-gray-400">
        Password (optional)
        <input
          type="text"
          value={form.password}
          onChange={(event) => setForm({ ...form, password: event.target.value })}
          placeholder="At least 6 characters"
          className={`${inputClass} mt-1`}
          autoComplete="off"
          maxLength={200}
        />
      </label>
      <label className="text-xs text-gray-400">
        Expiry
        <select
          value={form.expires}
          onChange={(event) => setForm({ ...form, expires: event.target.value })}
          className={`${inputClass} mt-1`}
        >
          {EXPIRY_OPTIONS.map(([value, label]) => (
            <option key={label} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-start gap-3 md:col-span-2">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-red-500"
          checked={form.allow_download}
          onChange={(event) => setForm({ ...form, allow_download: event.target.checked })}
        />
        <span>
          <span className="text-sm text-white">Allow downloads of the original files</span>
          <span className="block text-xs text-gray-400">
            Off: the client can view previews only. On: they can download each file at full quality.
          </span>
        </span>
      </label>
      <label className="flex items-start gap-3 md:col-span-2">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-red-500"
          checked={form.allow_feedback}
          onChange={(event) => setForm({ ...form, allow_feedback: event.target.checked })}
        />
        <span>
          <span className="text-sm text-white">Let the client comment and approve</span>
          <span className="block text-xs text-gray-400">They leave notes on each file, then approve the set or ask for changes. You see it here and get notified.</span>
        </span>
      </label>
      {error && (
        <div className="md:col-span-2">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      <div className="md:col-span-2">
        <button type="submit" className={primaryButtonClass} disabled={busy || !form.label.trim()}>
          {busy ? "Creating…" : "Create private link"}
        </button>
      </div>
    </form>
  );
}

export default function AgencyCollectionPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params.id;
  const [detail, setDetail] = useState<CollectionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);
  const [version, setVersion] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const reload = () => setVersion((v) => v + 1);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<CollectionDetail>(`/api/agency/collections/${id}`)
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
  }, [id, version]);

  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((current) => (current === key ? null : current)), 2000);
    } catch {
      setNotice({ tone: "error", text: "Couldn't copy. Select the link and copy it by hand." });
    }
  };

  const revoke = async (link: ShareLink) => {
    if (!window.confirm(`Revoke the link for ${link.label}? Anyone who opens it will see that it's no longer available.`)) return;
    try {
      await agencyFetch(`/api/agency/collections/${id}/links`, {
        method: "DELETE",
        body: JSON.stringify({ link_id: link.id }),
      });
      setNotice({ tone: "success", text: `Revoked the link for ${link.label}.` });
      reload();
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    }
  };

  const removeItem = async (assetId: string) => {
    try {
      await agencyFetch(`/api/agency/collections/${id}/items`, {
        method: "DELETE",
        body: JSON.stringify({ ids: [assetId] }),
      });
      reload();
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    }
  };

  const rename = async (event: FormEvent) => {
    event.preventDefault();
    if (renaming == null) return;
    try {
      await postJson(`/api/agency/collections/${id}`, { name: renaming }, "PATCH");
      setRenaming(null);
      reload();
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    }
  };

  const remove = async () => {
    if (!window.confirm("Delete this collection? Every link to it stops working. The files stay in your library.")) return;
    try {
      await agencyFetch(`/api/agency/collections/${id}`, { method: "DELETE" });
      router.push("/agency/collections");
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    }
  };

  const makeAllPrivate = async (ids: string[]) => {
    try {
      await postJson("/api/agency/library/bulk", { action: "private", ids });
      setNotice({ tone: "success", text: "Marked private and taken off the marketplace." });
      reload();
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    }
  };

  if (error && !detail) {
    return (
      <div className="space-y-3">
        <Link href="/agency/collections" className="text-xs text-gray-400 hover:text-white">
          ← All collections
        </Link>
        <Notice tone="error">{error}</Notice>
      </div>
    );
  }
  if (!detail) return <Skeleton className="h-96 w-full bg-white/10" />;

  const publiclyListed = detail.items.filter((item) => item.listing_status === "listed");
  const activeLinks = detail.links.filter((link) => link.state === "active");
  const pastLinks = detail.links.filter((link) => link.state !== "active");

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/agency/collections" className="text-xs text-gray-400 hover:text-white">
            ← All collections
          </Link>
          {renaming == null ? (
            <h2 className="mt-1 flex flex-wrap items-baseline gap-3 text-xl font-light">
              {detail.collection.name}
              <button type="button" className="text-xs text-gray-500 hover:text-white" onClick={() => setRenaming(detail.collection.name)}>
                Rename
              </button>
            </h2>
          ) : (
            <form onSubmit={rename} className="mt-1 flex flex-wrap gap-2">
              <input
                value={renaming}
                onChange={(event) => setRenaming(event.target.value)}
                className={`${inputClass} w-72`}
                maxLength={120}
                aria-label="Collection name"
                autoFocus
              />
              <button type="submit" className={primaryButtonClass} disabled={!renaming.trim()}>
                Save
              </button>
              <button type="button" className={secondaryButtonClass} onClick={() => setRenaming(null)}>
                Cancel
              </button>
            </form>
          )}
        </div>
        <button type="button" className={dangerButtonClass} onClick={remove}>
          Delete collection
        </button>
      </div>

      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}

      {publiclyListed.length > 0 && (
        <Notice>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {publiclyListed.length} {publiclyListed.length === 1 ? "file in this collection is" : "files in this collection are"} also
              listed on the public marketplace. If this is confidential client work, make them private.
            </span>
            <button type="button" className={secondaryButtonClass} onClick={() => makeAllPrivate(publiclyListed.map((item) => item.id))}>
              Make {publiclyListed.length === 1 ? "it" : "them"} private
            </button>
          </div>
        </Notice>
      )}

      <div className="grid gap-4 lg:grid-cols-[2fr_3fr] lg:gap-6">
        <div className="space-y-4 lg:space-y-6">
          <Panel title="Private links" description="Each link can have its own password, expiry and download setting, and can be revoked on its own.">
            <div className="space-y-4">
              {activeLinks.length > 0 && (
                <ul className="space-y-3">
                  {activeLinks.map((link) => (
                    <li
                      key={link.id}
                      className={`rounded-2xl border p-3 ${fresh === link.id ? "border-emerald-500/50 bg-emerald-500/5" : "border-white/10"}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm text-white">{link.label}</p>
                        <span className={`rounded-full border px-2 py-0.5 text-[11px] ${STATE_STYLES[link.state]}`}>Active</span>
                      </div>
                      {link.url ? (
                        <div className="mt-2 flex gap-2">
                          <code className="flex-1 truncate rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-gray-200">
                            {link.url}
                          </code>
                          <button type="button" className={secondaryButtonClass} onClick={() => copy(link.url!, link.id)}>
                            {copied === link.id ? "Copied" : "Copy"}
                          </button>
                        </div>
                      ) : (
                        <p className="mt-2 text-xs text-amber-200">This link still works but can&apos;t be shown again. Create a new one to copy.</p>
                      )}
                      <p className="mt-2 text-[11px] text-gray-500">
                        {link.has_password ? "Password protected" : "No password"} ·{" "}
                        {link.allow_download ? "Downloads allowed" : "View only"} ·{" "}
                        {link.expires_at ? `Expires ${new Date(link.expires_at).toLocaleDateString("en-US")}` : "Never expires"}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] text-gray-500">
                          {link.view_count.toLocaleString("en-US")} {link.view_count === 1 ? "view" : "views"}
                          {link.last_viewed_at && ` · last ${relativeTime(link.last_viewed_at)}`}
                        </p>
                        <button type="button" className="text-xs text-red-300 hover:text-red-200" onClick={() => revoke(link)}>
                          Revoke
                        </button>
                      </div>
                      {fresh === link.id && link.has_password && (
                        <p className="mt-2 text-[11px] text-emerald-200">Send the password separately from the link.</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              <NewLinkForm
                collectionId={id}
                onCreated={(link) => {
                  setFresh(link.id);
                  setNotice({ tone: "success", text: `Link for ${link.label} created. Copy it below and send it to them.` });
                  reload();
                }}
              />

              {pastLinks.length > 0 && (
                <details className="text-xs text-gray-400">
                  <summary className="cursor-pointer">Revoked and expired links ({pastLinks.length})</summary>
                  <ul className="mt-2 space-y-1">
                    {pastLinks.map((link) => (
                      <li key={link.id} className="flex justify-between gap-2">
                        <span>{link.label}</span>
                        <span className="text-gray-500">
                          {link.state === "revoked" ? "Revoked" : "Expired"} · {link.view_count} views
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </Panel>

          {(detail.feedback?.length ?? 0) > 0 && (
            <Panel title="Client feedback" description="Comments, approvals and change requests left on your links.">
              <ul className="space-y-3">
                {detail.feedback!.map((note) => (
                  <li key={note.id} className="text-[13px]">
                    <p className="text-gray-300">
                      <span className="text-white">{note.name}</span>
                      {note.email ? <span className="text-gray-400"> ({note.email})</span> : null}{" "}
                      {note.kind === "approved" ? (
                        <span className="text-emerald-300">approved</span>
                      ) : note.kind === "changes_requested" ? (
                        <span className="text-rose-300">asked for changes</span>
                      ) : (
                        "commented"
                      )}
                      {note.asset_name ? ` on ${note.asset_name}` : ""}
                      <span className="text-gray-500">
                        {" "}
                        · {note.link_label} · {relativeTime(note.created_at)}
                      </span>
                    </p>
                    {note.body && <p className="mt-1 whitespace-pre-wrap rounded-lg bg-white/[0.03] px-3 py-2 text-gray-200">{note.body}</p>}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          <Panel title="Link activity" description="Views and downloads by your clients. Visitors are shown as a short code, not their IP address.">
            {detail.events.length === 0 ? (
              <EmptyState title="No visits yet" />
            ) : (
              <ul className="space-y-2 text-xs">
                {detail.events.map((event) => (
                  <li key={event.id} className="flex flex-wrap justify-between gap-2">
                    <span className={event.event === "password_failed" ? "text-amber-200" : "text-gray-300"}>
                      {event.link_label ?? "A link"}{" "}
                      {event.event === "view"
                        ? "opened the collection"
                        : event.event === "download"
                          ? `downloaded ${event.asset_name ?? "a file"}`
                          : "entered a wrong password"}
                    </span>
                    <span className="text-gray-500">
                      {event.visitor && `visitor ${event.visitor} · `}
                      {relativeTime(event.created_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <Panel
          title={`Files (${detail.items.length.toLocaleString("en-US")})`}
          description="What your client sees, in this order."
          actions={
            <Link href="/agency/library" className={secondaryButtonClass}>
              Add from library
            </Link>
          }
        >
          {detail.items.length === 0 ? (
            <EmptyState title="No files yet">
              Select files in the library and choose “Add to collection”.
            </EmptyState>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {detail.items.map((item) => (
                <div key={item.id} className="overflow-hidden rounded-2xl border border-white/10 bg-[#121214]">
                  <div className="relative flex aspect-square items-center justify-center bg-black/50">
                    {item.thumbnail_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={item.thumbnail_url} alt="" loading="lazy" className="h-full w-full object-cover" />
                    ) : (
                      <span className="text-3xl opacity-60" aria-hidden>
                        {MODALITY_ICONS[item.modality] ?? "📦"}
                      </span>
                    )}
                    {item.is_private && (
                      <span className="absolute right-2 top-2 rounded-full bg-sky-950/90 px-2 py-0.5 text-[11px] text-sky-100">
                        <span aria-hidden>🔒 </span>Private
                      </span>
                    )}
                  </div>
                  <div className="space-y-1.5 p-2.5">
                    <p className="truncate text-xs text-white">{item.title || item.file_name}</p>
                    <div className="flex items-center justify-between gap-2">
                      <ScoreBadge score={item.score} />
                      <button
                        type="button"
                        className="text-[11px] text-gray-500 hover:text-red-300"
                        onClick={() => removeItem(item.id)}
                        aria-label={`Remove ${item.title || item.file_name} from the collection`}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
