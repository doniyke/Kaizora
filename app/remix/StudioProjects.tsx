"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FolderOpen, Loader2, Music, Plus } from "lucide-react";
import { remixFetch } from "@/lib/remix/clientApi";
import { firstFrameSrc, useHoverVideo, useRefreshBeforeExpiry } from "./HoverVideo";

type StudioProject = {
  id: string;
  title: string;
  updated_at: string;
  versions: number;
  active_job: { id: string; status: string } | null;
  latest: { media_type: string; preview_url: string | null } | null;
};

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

type HoverVideo = ReturnType<typeof useHoverVideo>;

function Preview({ latest, videoRef, videoHandlers }: { latest: StudioProject["latest"]; videoRef: HoverVideo["ref"]; videoHandlers: HoverVideo["videoHandlers"] }) {
  if (!latest?.preview_url) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#141417]">
        <FolderOpen className="w-8 h-8 text-gray-400" aria-hidden />
      </div>
    );
  }
  if (latest.media_type === "video") {
    // Plays while the pointer is on the card, like a feed; still frame otherwise (HoverVideo.tsx).
    return (
      <video
        ref={videoRef}
        src={firstFrameSrc(latest.preview_url)}
        muted
        loop
        playsInline
        preload="metadata"
        {...videoHandlers}
        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
      />
    );
  }
  if (latest.media_type === "audio") {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#141417]">
        <Music className="w-8 h-8 text-rose-300" aria-hidden />
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, not optimisable
  return <img src={latest.preview_url} alt="" className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" />;
}

function ProjectCard({ p, onBroken }: { p: StudioProject; onBroken: () => void }) {
  const { ref, cardHandlers, videoHandlers, loading } = useHoverVideo(onBroken);
  return (
    <Link href={`/remix/studio/${p.id}`} className="group block" {...(p.latest?.media_type === "video" ? cardHandlers : {})}>
      <div className="relative aspect-[4/5] rounded-xl overflow-hidden bg-[#151517] border border-white/[0.08] group-hover:border-white/20 transition-colors duration-200">
        {loading && (
          <span className="absolute right-2 top-2 z-10 grid place-items-center w-6 h-6 rounded-full bg-black/60" role="status" aria-label="Loading the video">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-white" aria-hidden />
          </span>
        )}
        <Preview latest={p.latest} videoRef={ref} videoHandlers={videoHandlers} />
      </div>
      <p className="mt-2 text-[13px] text-white line-clamp-1">{p.title || "Untitled remix"}</p>
      <p className="text-[11px] text-gray-400">
        {p.active_job ? (
          <span className="text-amber-300">Working: {p.active_job.status}</span>
        ) : (
          `${p.versions} version${p.versions === 1 ? "" : "s"}`
        )}{" "}
        · {ago(p.updated_at)}
      </p>
    </Link>
  );
}

/** The creator's Remix Studio projects, so a project can always be reopened, plus a blank start. */
export default function StudioProjects() {
  const [projects, setProjects] = useState<StudioProject[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDrafts, setShowDrafts] = useState(false);
  // Preview links are signed for an hour: a card whose link has expired asks for fresh ones (at most every 30 s).
  const [round, setRound] = useState(0);
  const lastRefresh = useRef(0);
  const refresh = useCallback(() => {
    if (Date.now() - lastRefresh.current < 30_000) return;
    lastRefresh.current = Date.now();
    setRound((n) => n + 1);
  }, []);
  useRefreshBeforeExpiry(refresh);

  useEffect(() => {
    let cancelled = false;
    remixFetch<{ projects: StudioProject[] }>("/api/remix/projects")
      .then((res) => !cancelled && setProjects(res.projects))
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : "Could not load your projects."));
    return () => {
      cancelled = true;
    };
  }, [round]);

  // Projects with nothing made yet wait under "Drafts" instead of filling the grid with empty cards.
  const made = projects?.filter((p) => p.versions > 0 || p.active_job) ?? [];
  const drafts = projects?.filter((p) => p.versions === 0 && !p.active_job) ?? [];

  return (
    <div className="mb-8 md:mb-16">
      <div className="flex items-center justify-between gap-3 mb-4 md:mb-6">
        <h2 className="text-lg font-medium text-white">Your projects</h2>
        <Link
          href="/remix/studio/new"
          className="flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-[13px] font-medium text-white bg-rose-600 hover:bg-rose-500 transition-colors duration-200"
        >
          <Plus className="w-4 h-4" aria-hidden /> New project
        </Link>
      </div>

      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      {!error && projects === null && (
        <p className="flex items-center gap-2 text-xs text-gray-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> Loading your projects…
        </p>
      )}
      {projects && (
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-5 gap-3 md:gap-4">
          <Link
            href="/remix/studio/new"
            className="group aspect-[4/5] rounded-xl flex flex-col items-center justify-center gap-2 border border-dashed border-white/15 hover:border-white/30 hover:bg-white/[0.02] transition-colors duration-200"
          >
            <Plus className="w-6 h-6 text-gray-300 group-hover:text-white transition-colors duration-200" aria-hidden />
            <span className="text-[13px] font-medium text-white">New project</span>
            <span className="px-4 text-center text-[11px] text-gray-400">Add your elements &amp; characters, say what to make</span>
          </Link>
          {made.map((p) => (
            <ProjectCard key={p.id} p={p} onBroken={refresh} />
          ))}
        </div>
      )}
      {drafts.length > 0 && (
        <div className="mt-4">
          <button
            type="button"
            aria-expanded={showDrafts}
            onClick={() => setShowDrafts((v) => !v)}
            className="text-[12px] text-gray-300 hover:text-white underline-offset-4 hover:underline"
          >
            {showDrafts ? "Hide" : "Show"} drafts ({drafts.length}) · nothing made yet
          </button>
          {showDrafts && (
            <div className="mt-3 grid grid-cols-3 md:grid-cols-6 xl:grid-cols-8 gap-2">
              {drafts.map((p) => (
                <ProjectCard key={p.id} p={p} onBroken={refresh} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
