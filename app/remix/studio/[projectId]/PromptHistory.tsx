"use client";

// Prompt history (Charles 2026-11-14: "some type of prompt history where the prompts get a short
// label and we can revisit them"): every prompt the creator sent to the agent or used in Manual
// settings, with a short name they can change. Picking one puts it back in the prompt box.

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { History, Pencil, Search, Trash2, X } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";

type Item = {
  id: string;
  label: string;
  prompt: string;
  source: "agent" | "manual";
  use_count: number;
  project_id: string | null;
  last_used_at: string;
};

function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 60) return minutes <= 1 ? "just now" : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days} d ago` : new Date(iso).toLocaleDateString();
}

/**
 * The button for the prompt bar; the panel opens over the studio. Stays mounted while the bar is
 * folded (`hidden` hides only the button): in a project with a result, a click in the panel folds
 * the bar, and the panel used to vanish with it (Charles 2026-11-14).
 */
export function PromptHistoryButton({ projectId, onPick, hidden = false }: { projectId: string; onPick: (prompt: string) => void; hidden?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        hidden={hidden}
        onClick={() => setOpen(true)}
        aria-label="Prompt history"
        title="Your earlier prompts"
        className="grid place-items-center w-9 h-9 rounded-lg border border-white/10 text-gray-300 hover:text-white hover:border-white/20 transition-colors duration-200"
      >
        <History className="w-4 h-4" aria-hidden />
      </button>
      {open && (
        <PromptHistoryPanel
          projectId={projectId}
          onClose={() => setOpen(false)}
          onPick={(prompt) => {
            onPick(prompt);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function PromptHistoryPanel({ projectId, onClose, onPick }: { projectId: string; onClose: () => void; onPick: (prompt: string) => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; label: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    remixFetch<{ prompts: Item[] }>("/api/remix/prompts")
      .then((data) => !cancelled && setItems(data.prompts))
      .catch(() => !cancelled && setItems([]));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (items ?? []).filter((i) => !q || i.label.toLowerCase().includes(q) || i.prompt.toLowerCase().includes(q));
  }, [items, query]);

  async function rename(id: string, label: string) {
    setBusy(id);
    try {
      const res = await remixFetch<{ prompt: Item }>(`/api/remix/prompts/${id}`, { method: "PATCH", body: { label } });
      setItems((list) => (list ?? []).map((i) => (i.id === id ? { ...i, label: res.prompt.label } : i)));
      setRenaming(null);
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not rename it.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: string) {
    setBusy(id);
    try {
      await remixFetch(`/api/remix/prompts/${id}`, { method: "DELETE" });
      setItems((list) => (list ?? []).filter((i) => i.id !== id));
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not remove it.");
    } finally {
      setBusy(null);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/75 p-3 sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="prompt-history-title"
        onClick={(e) => e.stopPropagation()}
        className="kz-rise flex flex-col w-full max-w-2xl h-[min(80vh,720px)] rounded-2xl bg-[#131315] border border-white/10 overflow-hidden"
      >
        <header className="flex items-center gap-3 px-5 h-14 flex-shrink-0 border-b border-white/[0.06]">
          <h2 id="prompt-history-title" className="text-[15px] font-medium text-white">Prompt history</h2>
          <span className="hidden sm:inline text-[12px] text-gray-400">· pick one to use it again</span>
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto p-1 text-gray-400 hover:text-white">
            <X className="w-4 h-4" aria-hidden />
          </button>
        </header>
        <div className="px-5 py-3 border-b border-white/[0.06]">
          <label className="flex items-center gap-2 h-9 px-3 rounded-lg bg-white/[0.05] text-gray-400 focus-within:text-white">
            <Search className="w-4 h-4 flex-shrink-0" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your prompts"
              aria-label="Search your prompts"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-white placeholder:text-gray-400 focus:outline-none"
            />
          </label>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-3" data-lenis-prevent>
          {items === null ? (
            <div className="grid place-items-center py-16"><Dots /></div>
          ) : shown.length === 0 ? (
            <p className="py-16 text-center text-[13px] text-gray-400">
              {items.length === 0 ? "No prompts yet. Everything you ask the agent, or write in Manual settings, shows up here." : "No prompt matches that."}
            </p>
          ) : (
            <ul className="space-y-2">
              {shown.map((item) => (
                <li key={item.id} className="group rounded-xl border border-white/[0.06] hover:border-white/15 bg-white/[0.02] transition-colors duration-200">
                  {renaming?.id === item.id ? (
                    <form
                      className="flex items-center gap-2 p-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void rename(item.id, renaming.label);
                      }}
                    >
                      <input
                        autoFocus
                        value={renaming.label}
                        maxLength={80}
                        onChange={(e) => setRenaming({ id: item.id, label: e.target.value })}
                        aria-label="Name for this prompt"
                        className="min-w-0 flex-1 h-8 px-2 rounded-md bg-white/[0.06] text-[13px] text-white focus:outline-none"
                      />
                      <button type="submit" disabled={busy === item.id || !renaming.label.trim()} className="h-8 px-3 rounded-md bg-white text-black text-[12px] disabled:opacity-50">
                        {busy === item.id ? <Dots /> : "Save"}
                      </button>
                      <button type="button" onClick={() => setRenaming(null)} className="h-8 px-2 text-[12px] text-gray-400 hover:text-white">
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-start gap-2 p-3">
                      <button type="button" onClick={() => onPick(item.prompt)} className="min-w-0 flex-1 text-left" title="Put this prompt back in the box">
                        <p className="text-[13px] font-medium text-white truncate">{item.label}</p>
                        <p className="mt-0.5 text-[12px] text-gray-400 line-clamp-2">{item.prompt}</p>
                        <p className="mt-1 text-[11px] text-gray-400">
                          {ago(item.last_used_at)}
                          {item.use_count > 1 ? ` · used ${item.use_count}×` : ""}
                          {item.source === "manual" ? " · Manual settings" : ""}
                          {item.project_id === projectId ? " · this project" : ""}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenaming({ id: item.id, label: item.label })}
                        aria-label={`Rename ${item.label}`}
                        className="p-1.5 rounded-md text-gray-400 hover:text-white hover:bg-white/[0.06]"
                      >
                        <Pencil className="w-3.5 h-3.5" aria-hidden />
                      </button>
                      <button
                        type="button"
                        disabled={busy === item.id}
                        onClick={() => void remove(item.id)}
                        aria-label={`Remove ${item.label}`}
                        className="p-1.5 rounded-md text-gray-400 hover:text-red-300 hover:bg-white/[0.06] disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
