"use client";

// The "Join clips" render this creator is waiting for, on the Join clips page and in the Studio's Versions
// strip (Charles 2026-11-30: "There's no indication that work is happening other than the message"). Kept in
// the browser, so leaving the page or reloading it still shows how far the video is.

import { useCallback, useEffect, useState } from "react";
import { JOIN_GIVE_UP_MS } from "@/lib/enterprise/joinProgress";
import { remixFetch } from "@/lib/remix/clientApi";

export type JoinRun = { id: string; clips: number; startedAt: number };
export type JoinState =
  | { status: "working"; label: string; percent: number | null }
  | { status: "ready"; version: { id: string; label: string | null; preview_url: string | null } }
  | { status: "failed"; error: string };

const POLL_MS = 2000;
const keyFor = (projectId: string) => `kaizora-join:${projectId}`;

function readRun(projectId: string): JoinRun | null {
  try {
    const run = JSON.parse(localStorage.getItem(keyFor(projectId)) ?? "null") as JoinRun | null;
    return run && typeof run.id === "string" && Number.isFinite(run.startedAt) ? run : null;
  } catch {
    return null;
  }
}

export function useJoinClips(projectId: string, onEnd?: (state: JoinState) => void) {
  const [run, setRun] = useState<JoinRun | null>(null);
  const [state, setState] = useState<JoinState | null>(null);

  useEffect(() => {
    // Read after the first paint: the server has no localStorage to read it from.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRun(projectId ? readRun(projectId) : null);
    setState(null);
  }, [projectId]);

  useEffect(() => {
    if (!run) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (final: JoinState) => {
      localStorage.removeItem(keyFor(projectId));
      setState(final);
      onEnd?.(final);
    };
    const look = async () => {
      const next = await remixFetch<JoinState>(`/api/remix/projects/${projectId}/sequence?join=${run.id}`).catch(() => null);
      if (stopped) return;
      if (next && next.status !== "working") return end(next);
      if (Date.now() - run.startedAt > JOIN_GIVE_UP_MS) {
        return end({ status: "failed", error: "Joining stopped before it finished. Your clips are safe: please join them again." });
      }
      // One missed look (a dropped connection) changes nothing on screen.
      if (next) setState(next);
      timer = setTimeout(look, POLL_MS);
    };
    void look();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // onEnd is read when it ends; a new function on each render must not restart the watch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, projectId]);

  const start = useCallback((id: string, clips: number) => {
    const next = { id, clips, startedAt: Date.now() };
    try {
      localStorage.setItem(keyFor(projectId), JSON.stringify(next));
    } catch {
      // Private mode: it still shows while this page is open.
    }
    setState({ status: "working", label: "Starting", percent: 0 });
    setRun(next);
  }, [projectId]);

  const clear = useCallback(() => {
    setRun(null);
    setState(null);
  }, []);

  const working = !!run && (!state || state.status === "working");
  return { run, state, working, start, clear };
}
