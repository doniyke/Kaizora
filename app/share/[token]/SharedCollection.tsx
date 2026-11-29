"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ClientFeedback, type FeedbackDecision, type FeedbackNote } from "./ClientFeedback";

interface SharedItem {
  id: string;
  title: string;
  modality: string;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  size_bytes: number | null;
  thumbnail_url: string | null;
  stream_url: string | null;
}

interface SharedPayload {
  status: "ok";
  collection: {
    name: string;
    description: string | null;
    organization: string | null;
    shared_with: string;
    allow_download: boolean;
    allow_feedback?: boolean;
    expires_at: string | null;
  };
  items: SharedItem[];
  feedback?: FeedbackNote[];
  decision?: FeedbackDecision | null;
}

type ShareState =
  | { kind: "loading" }
  | { kind: "password"; wrong: boolean; limited: boolean }
  | { kind: "closed"; reason: "not_found" | "revoked" | "expired" | "error" }
  | { kind: "ready"; data: SharedPayload; password: string | null };

const MODALITY_ICONS: Record<string, string> = {
  image: "🖼",
  video: "🎬",
  audio: "🎧",
  text: "📝",
  document: "📄",
  other: "📦",
};

const CLOSED_COPY: Record<string, { title: string; text: string }> = {
  not_found: { title: "This link doesn't work", text: "Check that you copied the whole link, or ask whoever sent it for a new one." },
  revoked: { title: "This link is no longer available", text: "Whoever shared it has turned it off. Ask them for a new link if you still need the files." },
  expired: { title: "This link has expired", text: "Ask whoever shared it for a new link." },
  error: { title: "Something went wrong", text: "Reload the page to try again." },
};

async function openLink(token: string, password: string | null) {
  const response = await fetch(`/api/share/${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(password ? { password } : {}),
  });
  return (await response.json().catch(() => ({ status: "error" }))) as SharedPayload | { status: string };
}

function stateFrom(result: SharedPayload | { status: string }, password: string | null): ShareState {
  switch (result.status) {
    case "ok":
      return { kind: "ready", data: result as SharedPayload, password };
    case "password_required":
      return { kind: "password", wrong: false, limited: false };
    case "wrong_password":
      return { kind: "password", wrong: true, limited: false };
    case "rate_limited":
      return { kind: "password", wrong: false, limited: true };
    case "not_found":
    case "revoked":
    case "expired":
      return { kind: "closed", reason: result.status };
    default:
      return { kind: "closed", reason: "error" };
  }
}

function formatBytes(bytes: number | null): string | null {
  if (!bytes) return null;
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function duration(seconds: number | null): string | null {
  if (!seconds) return null;
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function SharedCollection({ token }: { token: string }) {
  const [state, setState] = useState<ShareState>({ kind: "loading" });
  const [password, setPassword] = useState("");
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState<SharedItem | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    openLink(token, null)
      .then((result) => {
        if (!cancelled) setState(stateFrom(result, null));
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "closed", reason: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const unlock = async (event: FormEvent) => {
    event.preventDefault();
    setChecking(true);
    try {
      setState(stateFrom(await openLink(token, password), password));
    } catch {
      setState({ kind: "closed", reason: "error" });
    } finally {
      setChecking(false);
    }
  };

  const download = async (item: SharedItem) => {
    if (state.kind !== "ready") return;
    setDownloading(item.id);
    setDownloadError(null);
    try {
      const response = await fetch(`/api/share/${encodeURIComponent(token)}/download`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ asset_id: item.id, ...(state.password ? { password: state.password } : {}) }),
      });
      const result = (await response.json().catch(() => ({}))) as { status?: string; url?: string };
      if (result.status === "ok" && result.url) {
        window.location.assign(result.url);
      } else {
        setDownloadError(
          result.status === "revoked" || result.status === "expired"
            ? "This link is no longer available."
            : "That file couldn't be downloaded. Try again in a moment.",
        );
      }
    } catch {
      setDownloadError("That file couldn't be downloaded. Try again in a moment.");
    } finally {
      setDownloading(null);
    }
  };

  return (
    <main className="relative min-h-screen text-white">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-0 h-[360px] w-[640px] -translate-x-1/2 rounded-full bg-[#121214] blur-[140px]" />
      </div>
      <div className="relative mx-auto max-w-6xl px-4 py-8 md:px-6 md:py-12">
        {state.kind === "loading" && <p className="text-sm text-gray-400">Opening…</p>}

        {state.kind === "closed" && (
          <div className="mx-auto max-w-md rounded-[24px] border border-white/10 bg-[#121214] p-8 text-center">
            <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">{CLOSED_COPY[state.reason].title}</h1>
            <p className="mt-2 text-sm text-gray-400">{CLOSED_COPY[state.reason].text}</p>
          </div>
        )}

        {state.kind === "password" && (
          <form onSubmit={unlock} className="mx-auto max-w-sm rounded-[24px] border border-white/10 bg-white/[0.03] p-6 md:p-8">
            <p className="text-xs uppercase tracking-[0.2em] text-red-400">Private collection</p>
            <h1 className="text-3xl md:text-4xl font-semibold tracking-tight mt-2">Enter the password</h1>
            <p className="mt-1 text-sm text-gray-400">Whoever shared this link will have sent you the password separately.</p>
            <label className="mt-5 block text-xs text-gray-400">
              Password
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white focus:border-white/20 focus:outline-none"
                autoComplete="current-password"
                autoFocus
                required
                aria-invalid={state.wrong}
                aria-describedby="share-password-status"
              />
            </label>
            <p id="share-password-status" className="mt-2 min-h-4 text-xs text-red-300" aria-live="polite">
              {state.limited
                ? "Too many attempts. Wait ten minutes and try again."
                : state.wrong
                  ? "That password isn't right."
                  : ""}
            </p>
            <button
              type="submit"
              disabled={checking || !password || state.limited}
              className="mt-3 w-full rounded-full bg-rose-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {checking ? "Checking…" : "Open collection"}
            </button>
          </form>
        )}

        {state.kind === "ready" && (
          <>
            <header className="mb-6 md:mb-8">
              <p className="text-xs uppercase tracking-[0.2em] text-red-400">
                {state.data.collection.organization ? `Shared by ${state.data.collection.organization}` : "Private collection"}
              </p>
              <h1 className="mt-2 text-2xl md:text-3xl font-semibold">{state.data.collection.name}</h1>
              {state.data.collection.description && (
                <p className="mt-2 max-w-2xl text-sm text-gray-400">{state.data.collection.description}</p>
              )}
              <p className="mt-3 text-xs text-gray-500">
                Prepared for {state.data.collection.shared_with} · {state.data.items.length.toLocaleString("en-US")}{" "}
                {state.data.items.length === 1 ? "file" : "files"} ·{" "}
                {state.data.collection.allow_download ? "Downloads allowed" : "Previews only"}
                {state.data.collection.expires_at &&
                  ` · Available until ${new Date(state.data.collection.expires_at).toLocaleDateString("en-US", {
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  })}`}
              </p>
            </header>

            {state.data.collection.allow_feedback && (
              <ClientFeedback
                token={token}
                password={state.password}
                items={state.data.items.map((item) => ({ id: item.id, title: item.title }))}
                feedback={state.data.feedback ?? []}
                decision={state.data.decision ?? null}
                onSent={() => {
                  const current = state.password;
                  openLink(token, current).then((result) => setState(stateFrom(result, current)));
                }}
              />
            )}

            {downloadError && (
              <p className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200" role="alert">
                {downloadError}
              </p>
            )}

            {state.data.items.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-white/10 px-6 py-10 text-center text-sm text-gray-400">
                Nothing in this collection yet.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {state.data.items.map((item) => (
                  <div key={item.id} className="overflow-hidden rounded-2xl border border-white/10 bg-[#121214]">
                    <button
                      type="button"
                      onClick={() => setOpen(item)}
                      className="relative flex aspect-square w-full items-center justify-center bg-black/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                      aria-label={`Preview ${item.title}`}
                    >
                      {item.thumbnail_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.thumbnail_url} alt="" loading="lazy" className="h-full w-full object-cover" />
                      ) : (
                        <span className="text-3xl opacity-60" aria-hidden>
                          {MODALITY_ICONS[item.modality] ?? "📦"}
                        </span>
                      )}
                      {(item.modality === "video" || item.modality === "audio") && (
                        <span className="absolute bottom-2 left-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] text-gray-200">
                          ▶ {duration(item.duration_seconds) ?? "Play"}
                        </span>
                      )}
                    </button>
                    <div className="flex items-center justify-between gap-2 p-2.5">
                      <p className="min-w-0 truncate text-xs text-white" title={item.title}>
                        {item.title}
                      </p>
                      {state.data.collection.allow_download && (
                        <button
                          type="button"
                          onClick={() => download(item)}
                          disabled={downloading === item.id}
                          className="shrink-0 text-[11px] text-red-300 hover:text-red-200 disabled:opacity-50"
                          aria-label={`Download ${item.title}`}
                        >
                          {downloading === item.id ? "…" : "Download"}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <p className="mt-10 text-center text-[11px] text-gray-400">
              Shared privately through KAIZORA. These files aren&apos;t on the public marketplace.
            </p>
          </>
        )}
      </div>

      {open && state.kind === "ready" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={open.title}>
          <button type="button" className="absolute inset-0 bg-black/85" aria-label="Close preview" onClick={() => setOpen(null)} />
          <div className="relative w-full max-w-4xl">
            <div className="mb-2 flex items-center justify-between gap-3">
              <p className="truncate text-sm text-white">{open.title}</p>
              <div className="flex shrink-0 items-center gap-3">
                {state.data.collection.allow_download && (
                  <button
                    type="button"
                    onClick={() => download(open)}
                    disabled={downloading === open.id}
                    className="rounded-full bg-rose-600 px-3 py-1 text-xs text-white hover:bg-rose-500 disabled:opacity-50"
                  >
                    {downloading === open.id ? "Preparing…" : `Download${formatBytes(open.size_bytes) ? ` (${formatBytes(open.size_bytes)})` : ""}`}
                  </button>
                )}
                <button type="button" onClick={() => setOpen(null)} className="text-sm text-gray-300 hover:text-white" aria-label="Close preview">
                  ✕
                </button>
              </div>
            </div>
            <div className="overflow-hidden rounded-2xl border border-white/10 bg-black">
              {open.modality === "video" && open.stream_url ? (
                <video
                  src={open.stream_url}
                  poster={open.thumbnail_url ?? undefined}
                  controls
                  autoPlay
                  controlsList={state.data.collection.allow_download ? undefined : "nodownload"}
                  className="max-h-[75vh] w-full"
                />
              ) : open.modality === "audio" && open.stream_url ? (
                <div className="p-6">
                  {open.thumbnail_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={open.thumbnail_url} alt="" className="mx-auto mb-4 max-h-64 rounded-xl object-contain" />
                  )}
                  <audio
                    src={open.stream_url}
                    controls
                    autoPlay
                    controlsList={state.data.collection.allow_download ? undefined : "nodownload"}
                    className="w-full"
                  />
                </div>
              ) : open.stream_url || open.thumbnail_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={open.stream_url ?? open.thumbnail_url!} alt={open.title} className="max-h-[75vh] w-full object-contain" />
              ) : (
                <p className="p-10 text-center text-sm text-gray-400">
                  No preview for this file.{state.data.collection.allow_download ? " Download it to open it." : ""}
                </p>
              )}
            </div>
            {!state.data.collection.allow_download && open.modality === "image" && (
              <p className="mt-2 text-center text-[11px] text-gray-500">Preview size. Ask whoever shared this for the full file.</p>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
