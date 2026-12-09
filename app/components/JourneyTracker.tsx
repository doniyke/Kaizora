"use client";

// User journeys (lib/analytics/journeyRules.ts): each page opened, how long it was on screen, and what was clicked
// on it, sent in small batches to /api/journey. Nothing typed is ever read; ids in addresses are masked; nothing
// goes to a third party. A browser sending Global Privacy Control isn't tracked.

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { supabase } from "@/lib/supabaseClient";
import { SESSION_IDLE_MS, clickLabel, isTracked, normalizePath, referrerHost } from "@/lib/analytics/journeyRules";
import { JOURNEY_EVENT } from "@/lib/analytics/track";

type Item = Record<string, unknown> & { type: "view" | "leave" | "event" };

const VISITOR_KEY = "kz-visitor";
const SESSION_KEY = "kz-session";
const FLUSH_MS = 10_000;

function uuid(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "00000000-0000-4000-8000-000000000000".replace(/0/g, () => Math.floor(Math.random() * 16).toString(16));
}

function visitorId(): string {
  let id = localStorage.getItem(VISITOR_KEY);
  if (!id) {
    id = uuid();
    localStorage.setItem(VISITOR_KEY, id);
  }
  return id;
}

/** The visit: a new one after 30 minutes with nothing happening. */
function session(): { id: string; seq: number; fresh: boolean } {
  const now = Date.now();
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as { id: string; seq: number; last: number } | null;
    if (saved && now - saved.last < SESSION_IDLE_MS) return { id: saved.id, seq: saved.seq, fresh: false };
  } catch {
    // A broken value starts a new visit.
  }
  return { id: uuid(), seq: 0, fresh: true };
}

function saveSession(id: string, seq: number) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ id, seq, last: Date.now() }));
}

/** What a finished checkout comes back to: the funnel's "bought" steps. */
function arrivalEvents(): Array<{ name: string }> {
  const params = new URLSearchParams(window.location.search);
  const out: Array<{ name: string }> = [];
  if (params.get("credit_success") === "true") out.push({ name: "credits_bought" });
  if (window.location.pathname.startsWith("/subscription/success") || params.get("sub_success") === "true") out.push({ name: "plan_started" });
  return out;
}

export default function JourneyTracker() {
  const pathname = usePathname();
  const state = useRef<{
    queue: Item[];
    view: { id: string; path: string; shownAt: number | null; active: number } | null;
    visitor: string;
    session: string;
    seq: number;
    /** The sign-in token, kept so the last batch can go out at once when the tab closes. */
    token: string | null;
  } | null>(null);

  // One-time setup: the queue, clicks, funnel events, time on screen, and sending.
  useEffect(() => {
    const gpc = (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
    if (gpc) return;
    const s = session();
    state.current = { queue: [], view: null, visitor: visitorId(), session: s.id, seq: s.seq, token: null };

    const flush = async (leaving = false) => {
      const st = state.current;
      if (!st || st.queue.length === 0) return;
      const items = st.queue.splice(0, 50);
      // Leaving: send now with the token we have; waiting for a fresh one could lose the batch with the page.
      if (!leaving) st.token = (await supabase.auth.getSession().catch(() => null))?.data.session?.access_token ?? null;
      const token = st.token;
      void fetch("/api/journey", {
        method: "POST",
        keepalive: leaving,
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ visitor: st.visitor, session: st.session, items }),
      }).catch(() => undefined);
    };

    const onClick = (event: MouseEvent) => {
      const st = state.current;
      const el = (event.target as Element | null)?.closest?.("a,button,[role=button],[role=tab]") as HTMLElement | null;
      if (!st || !el || el.closest("[data-no-track]")) return;
      const label = clickLabel(el.getAttribute("aria-label") || el.innerText || el.getAttribute("title"));
      if (!label) return;
      saveSession(st.session, st.seq); // still here: the visit goes on
      const href = el instanceof HTMLAnchorElement ? el.getAttribute("href") : null;
      st.queue.push({ type: "event", name: "click", label, target: href && href.startsWith("/") ? href : null, path: window.location.pathname, at: new Date().toISOString() });
    };
    const onFunnel = (event: Event) => {
      const st = state.current;
      const detail = (event as CustomEvent<{ name: string; label: string | null }>).detail;
      if (!st || !detail?.name) return;
      st.queue.push({ type: "event", name: detail.name, label: detail.label, path: window.location.pathname, at: new Date().toISOString() });
      void flush();
    };
    const onVisibility = () => {
      const view = state.current?.view;
      if (!view) return;
      if (document.visibilityState === "visible") view.shownAt = Date.now();
      else if (view.shownAt !== null) {
        view.active += Date.now() - view.shownAt;
        view.shownAt = null;
      }
    };
    const onLeave = () => {
      const st = state.current;
      if (st?.view) {
        const view = st.view;
        const active = view.active + (view.shownAt !== null ? Date.now() - view.shownAt : 0);
        st.queue.push({ type: "leave", id: view.id, active_ms: active, at: new Date().toISOString() });
        view.active = active;
        view.shownAt = null;
      }
      void flush(true);
    };

    document.addEventListener("click", onClick, true);
    window.addEventListener(JOURNEY_EVENT, onFunnel);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onLeave);
    const timer = setInterval(() => void flush(), FLUSH_MS);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(JOURNEY_EVENT, onFunnel);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onLeave);
      clearInterval(timer);
    };
  }, []);

  // Each page: close the one before (its time on screen) and open this one.
  useEffect(() => {
    const st = state.current;
    if (!st || !pathname) return;
    const path = normalizePath(pathname);
    if (st.view?.path === path) return;
    const now = Date.now();
    const previous = st.view;
    if (previous) {
      const active = previous.active + (previous.shownAt !== null ? now - previous.shownAt : 0);
      st.queue.push({ type: "leave", id: previous.id, active_ms: active, at: new Date(now).toISOString() });
    }
    if (!isTracked(path)) {
      st.view = null;
      return;
    }
    // Back after 30 minutes with nothing happening (a tab left open): a new visit.
    const current = session();
    if (current.fresh || current.id !== st.session) {
      st.session = current.id;
      st.seq = current.seq;
    }
    st.seq += 1;
    saveSession(st.session, st.seq);
    const params = new URLSearchParams(window.location.search);
    const utm = Object.fromEntries(["source", "medium", "campaign"].map((key) => [key, params.get(`utm_${key}`)]).filter(([, value]) => value)) as Record<string, string>;
    const id = uuid();
    st.queue.push({
      type: "view",
      id,
      path,
      seq: st.seq,
      from_path: previous?.path ?? null,
      at: new Date(now).toISOString(),
      // Where the visit came from: only on its first page.
      referrer_host: st.seq === 1 ? referrerHost(document.referrer, window.location.hostname) : null,
      utm: st.seq === 1 && Object.keys(utm).length > 0 ? utm : null,
    });
    for (const event of arrivalEvents()) st.queue.push({ type: "event", name: event.name, path, at: new Date(now).toISOString() });
    st.view = { id, path, shownAt: document.visibilityState === "visible" ? now : null, active: 0 };
  }, [pathname]);

  return null;
}
