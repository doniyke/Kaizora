"use client";

// What the Enterprise page shows as proof: clients, success stories, numbers and finished campaign videos
// (lib/enterprise/showcaseRules.ts). Only real ones: each client, story and video needs the client's OK, each
// number a source; the live counts come from the platform itself.

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { CheckCircle2, ExternalLink, Loader2, Plus, Save, Trash2, Upload } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import {
  EMPTY_SHOWCASE,
  LIVE_METRICS,
  LIVE_METRIC_KEYS,
  SHOWCASE_LIMITS,
  liveValue,
  type LiveCounts,
  type Showcase,
} from "@/lib/enterprise/showcaseRules";

const field = "w-full rounded-lg border border-white/10 bg-[#0d0d0f] px-3 py-2 text-sm text-white placeholder-gray-600 focus:border-white/30 focus:outline-none";
const card = "rounded-2xl border border-white/[0.06] bg-[#121214] p-5";
const newId = () => Math.random().toString(36).slice(2, 10);

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  return data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {};
}

/** Uploads a file to the public bucket through a signed link; gives back its public link. */
async function upload(file: File): Promise<string> {
  const res = await fetch("/api/admin/enterprise-showcase", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await authHeaders()) },
    body: JSON.stringify({ file_name: file.name }),
  });
  const target = await res.json();
  if (!res.ok) throw new Error(target.error || "Upload failed.");
  const { error } = await supabase.storage.from("assets").uploadToSignedUrl(target.path, target.token, file, { contentType: file.type || undefined });
  if (error) throw new Error(error.message);
  return target.publicUrl as string;
}

function UploadButton({ accept, onDone, label }: { accept: string; onDone: (url: string) => void; label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs text-gray-200 hover:border-white/30">
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
        {label}
        <input
          type="file"
          accept={accept}
          className="hidden"
          disabled={busy}
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setBusy(true);
            setError(null);
            try {
              onDone(await upload(file));
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {error && <span className="text-xs text-red-300">{error}</span>}
    </span>
  );
}

function Permission({ checked, onChange, what }: { checked: boolean; onChange: (v: boolean) => void; what: string }) {
  return (
    <label className="flex items-start gap-2 text-xs text-gray-300">
      <input type="checkbox" className="mt-0.5 accent-rose-500" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        The client agreed to {what}. <span className="text-gray-500">Not shown until this is ticked.</span>
      </span>
    </label>
  );
}

function Section({ title, hint, children, onAdd, addLabel, full }: { title: string; hint: string; children: ReactNode; onAdd?: () => void; addLabel?: string; full?: boolean }) {
  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="mt-1 max-w-2xl text-xs text-gray-400">{hint}</p>
        </div>
        {onAdd && (
          <button onClick={onAdd} disabled={full} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-gray-200 hover:border-white/30 disabled:opacity-40">
            <Plus className="h-3.5 w-3.5" /> {addLabel}
          </button>
        )}
      </div>
      <div className="mt-4 space-y-3">{children}</div>
    </section>
  );
}

function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-red-300" aria-label="Remove">
      <Trash2 className="h-3.5 w-3.5" /> Remove
    </button>
  );
}

export default function EnterpriseShowcaseAdmin() {
  const [showcase, setShowcase] = useState<Showcase>(EMPTY_SHOWCASE);
  const [counts, setCounts] = useState<LiveCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/admin/enterprise-showcase", { headers: await authHeaders() });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || "Couldn't load.");
        setShowcase(body.showcase);
        setCounts(body.counts);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const set = <K extends keyof Showcase>(key: K, value: Showcase[K]) => {
    setSaved(false);
    setShowcase((current) => ({ ...current, [key]: value }));
  };
  const patch = <K extends "clients" | "stories" | "metrics" | "videos">(key: K, index: number, changes: Partial<Showcase[K][number]>) =>
    set(key, showcase[key].map((item, i) => (i === index ? { ...item, ...changes } : item)) as Showcase[K]);
  const remove = (key: "clients" | "stories" | "metrics" | "videos", index: number) =>
    set(key, showcase[key].filter((_, i) => i !== index) as never);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/enterprise-showcase", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(await authHeaders()) },
        body: JSON.stringify(showcase),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Couldn't save.");
      setShowcase(body.showcase);
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-gray-400">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-24">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-rose-300">Enterprise page</p>
          <h1 className="mt-1 text-2xl font-semibold">Clients, stories and results</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-400">
            What the Enterprise page shows as proof. Only real ones: a client, story or video appears once the client has agreed to it,
            and every number says where it comes from. Each section stays hidden until it has something in it.
          </p>
        </div>
        <Link href="/enterprise" target="_blank" className="inline-flex items-center gap-1.5 text-sm text-gray-300 hover:text-white">
          Open the page <ExternalLink className="h-3.5 w-3.5" />
        </Link>
      </header>

      {error && <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</p>}

      <Section
        title="Clients"
        hint="Brands and agencies that use KAIZORA, shown as a row of logos. Upload a logo (PNG or WebP, ideally white on transparent), or leave it out and the name is shown."
        onAdd={() => set("clients", [...showcase.clients, { id: newId(), name: "", logo_url: null, permission: false }])}
        addLabel="Add a client"
        full={showcase.clients.length >= SHOWCASE_LIMITS.clients}
      >
        {showcase.clients.length === 0 && <p className="text-xs text-gray-500">None yet.</p>}
        {showcase.clients.map((client, i) => (
          <div key={client.id} className="grid gap-3 rounded-xl border border-white/[0.06] p-3 md:grid-cols-[1fr_auto] md:items-center">
            <div className="grid gap-2 md:grid-cols-2">
              <input className={field} placeholder="Client name" value={client.name} onChange={(e) => patch("clients", i, { name: e.target.value })} />
              <div className="flex items-center gap-3">
                {client.logo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={client.logo_url} alt="" className="h-8 max-w-[120px] object-contain" />
                ) : (
                  <span className="text-xs text-gray-500">No logo</span>
                )}
                <UploadButton accept="image/png,image/jpeg,image/webp" label={client.logo_url ? "Replace logo" : "Upload logo"} onDone={(url) => patch("clients", i, { logo_url: url })} />
              </div>
              <div className="md:col-span-2">
                <Permission checked={client.permission} onChange={(v) => patch("clients", i, { permission: v })} what="be named on our site" />
              </div>
            </div>
            <RemoveButton onClick={() => remove("clients", i)} />
          </div>
        ))}
      </Section>

      <Section
        title="Key numbers"
        hint="Up to six, shown big under the hero. Numbers you enter need a source (e.g. “Across 14 KAIZORA campaigns, Oct–Nov 2026”). Or turn on counts the platform keeps itself."
        onAdd={() => set("metrics", [...showcase.metrics, { id: newId(), value: "", label: "", source: "" }])}
        addLabel="Add a number"
        full={showcase.metrics.length + showcase.live_metrics.length >= SHOWCASE_LIMITS.metrics}
      >
        {showcase.metrics.map((metric, i) => (
          <div key={metric.id} className="grid gap-2 rounded-xl border border-white/[0.06] p-3 md:grid-cols-[120px_1fr_1fr_auto] md:items-center">
            <input className={field} placeholder="3×" value={metric.value} onChange={(e) => patch("metrics", i, { value: e.target.value })} />
            <input className={field} placeholder="faster from brief to first cut" value={metric.label} onChange={(e) => patch("metrics", i, { label: e.target.value })} />
            <input className={field} placeholder="Source: where this number comes from" value={metric.source} onChange={(e) => patch("metrics", i, { source: e.target.value })} />
            <RemoveButton onClick={() => remove("metrics", i)} />
          </div>
        ))}
        <div className="rounded-xl border border-white/[0.06] p-3">
          <p className="text-xs font-medium text-gray-200">Live counts</p>
          <p className="mt-0.5 text-xs text-gray-500">Counted on the platform when the page loads. A count that is still zero isn&apos;t shown.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {LIVE_METRIC_KEYS.map((key) => {
              const on = showcase.live_metrics.includes(key);
              const value = counts ? liveValue(key, counts) : null;
              return (
                <label key={key} className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] px-3 py-2 text-sm">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="accent-rose-500"
                      checked={on}
                      onChange={(e) => set("live_metrics", e.target.checked ? [...showcase.live_metrics, key] : showcase.live_metrics.filter((k) => k !== key))}
                    />
                    <span className="text-gray-200">{LIVE_METRICS[key].label}</span>
                  </span>
                  <span className="text-xs text-gray-400">now: {value ?? "0"}</span>
                </label>
              );
            })}
          </div>
        </div>
      </Section>

      <Section
        title="Success stories"
        hint="What a client did with KAIZORA: the headline result, what happened, and a quote if they gave one. A video makes it stronger."
        onAdd={() =>
          set("stories", [
            ...showcase.stories,
            { id: newId(), client: "", title: "", summary: "", result_value: null, result_label: null, quote: null, quote_by: null, video_url: null, poster_url: null, permission: false },
          ])
        }
        addLabel="Add a story"
        full={showcase.stories.length >= SHOWCASE_LIMITS.stories}
      >
        {showcase.stories.length === 0 && <p className="text-xs text-gray-500">None yet.</p>}
        {showcase.stories.map((story, i) => (
          <div key={story.id} className="space-y-2 rounded-xl border border-white/[0.06] p-3">
            <div className="grid gap-2 md:grid-cols-2">
              <input className={field} placeholder="Client" value={story.client} onChange={(e) => patch("stories", i, { client: e.target.value })} />
              <input className={field} placeholder="Headline: what they achieved" value={story.title} onChange={(e) => patch("stories", i, { title: e.target.value })} />
            </div>
            <textarea className={`${field} resize-none`} rows={3} placeholder="What happened: the brief, how KAIZORA ran it, the result" value={story.summary} onChange={(e) => patch("stories", i, { summary: e.target.value })} />
            <div className="grid gap-2 md:grid-cols-[120px_1fr]">
              <input className={field} placeholder="Result: 2.4×" value={story.result_value ?? ""} onChange={(e) => patch("stories", i, { result_value: e.target.value || null })} />
              <input className={field} placeholder="What the result measures: more saves than their studio ads" value={story.result_label ?? ""} onChange={(e) => patch("stories", i, { result_label: e.target.value || null })} />
            </div>
            <div className="grid gap-2 md:grid-cols-[1fr_220px]">
              <input className={field} placeholder="Quote (optional)" value={story.quote ?? ""} onChange={(e) => patch("stories", i, { quote: e.target.value || null })} />
              <input className={field} placeholder="Who said it: name, role" value={story.quote_by ?? ""} onChange={(e) => patch("stories", i, { quote_by: e.target.value || null })} />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <UploadButton accept="video/mp4,video/webm,video/quicktime" label={story.video_url ? "Replace video" : "Upload video"} onDone={(url) => patch("stories", i, { video_url: url })} />
              <UploadButton accept="image/png,image/jpeg,image/webp" label={story.poster_url ? "Replace cover" : "Upload cover"} onDone={(url) => patch("stories", i, { poster_url: url })} />
              {story.video_url && <span className="text-xs text-emerald-300">Video added</span>}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Permission checked={story.permission} onChange={(v) => patch("stories", i, { permission: v })} what="share this story" />
              <RemoveButton onClick={() => remove("stories", i)} />
            </div>
          </div>
        ))}
      </Section>

      <Section
        title="Finished campaign videos"
        hint="Delivered campaign pieces, shown on the page. KAIZORA's own example ads are always shown next to them."
        onAdd={() => set("videos", [...showcase.videos, { id: newId(), title: "", client: null, platform: null, video_url: "", poster_url: null, permission: false }])}
        addLabel="Add a video"
        full={showcase.videos.length >= SHOWCASE_LIMITS.videos}
      >
        {showcase.videos.length === 0 && <p className="text-xs text-gray-500">None yet.</p>}
        {showcase.videos.map((video, i) => (
          <div key={video.id} className="space-y-2 rounded-xl border border-white/[0.06] p-3">
            <div className="grid gap-2 md:grid-cols-3">
              <input className={field} placeholder="Title" value={video.title} onChange={(e) => patch("videos", i, { title: e.target.value })} />
              <input className={field} placeholder="Client" value={video.client ?? ""} onChange={(e) => patch("videos", i, { client: e.target.value || null })} />
              <input className={field} placeholder="Platform: TikTok, Instagram Reel…" value={video.platform ?? ""} onChange={(e) => patch("videos", i, { platform: e.target.value || null })} />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <UploadButton accept="video/mp4,video/webm,video/quicktime" label={video.video_url ? "Replace video" : "Upload video"} onDone={(url) => patch("videos", i, { video_url: url })} />
              <UploadButton accept="image/png,image/jpeg,image/webp" label={video.poster_url ? "Replace cover" : "Upload cover"} onDone={(url) => patch("videos", i, { poster_url: url })} />
              {video.video_url && <span className="truncate text-xs text-emerald-300">Video added</span>}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Permission checked={video.permission} onChange={(v) => patch("videos", i, { permission: v })} what="show this video" />
              <RemoveButton onClick={() => remove("videos", i)} />
            </div>
          </div>
        ))}
      </Section>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-black/80 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-end gap-3">
          {saved && (
            <span className="inline-flex items-center gap-1.5 text-sm text-emerald-300">
              <CheckCircle2 className="h-4 w-4" /> Saved. The page updates within 5 minutes.
            </span>
          )}
          <button
            onClick={() => void save()}
            disabled={saving}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-rose-600 px-5 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save
          </button>
        </div>
      </div>
    </div>
  );
}
