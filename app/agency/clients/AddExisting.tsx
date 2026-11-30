"use client";

import { useEffect, useRef, useState } from "react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { EmptyState, Notice, primaryButtonClass, relativeTime, secondaryButtonClass } from "../ui";

type Kind = "files" | "projects" | "decisions" | "links";

interface Item {
  id: string;
  title: string;
  at: string;
  detail: string;
  preview: { media_type: string; preview_url: string | null } | null;
}

const COPY: Record<Kind, { title: string; empty: string }> = {
  files: { title: "Add library files", empty: "Every file in your library already belongs to a client. Import new files on the Import page." },
  projects: { title: "Add Remix Studio projects", empty: "Every Studio project with a result already belongs to a client." },
  decisions: { title: "Add Decision Layer runs", empty: "Every Decision Layer run already belongs to a client." },
  links: { title: "Add client links", empty: "Every client link already belongs to a client." },
};

/** Work filed under no client yet; tick some and file them under this one. */
export function AddExisting({
  clientId,
  clientName,
  kind,
  campaign,
  onClose,
  onFiled,
}: {
  clientId: string;
  clientName: string;
  kind: Kind;
  campaign: string | null;
  onClose: () => void;
  onFiled: (count: number) => void;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ items: Item[] }>(`/api/agency/clients/${clientId}/items?kind=${kind}`)
      .then((data) => !cancelled && setItems(data.items))
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [clientId, kind]);

  useEffect(() => {
    dialog.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggle = (id: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const file = async () => {
    setSaving(true);
    setError(null);
    try {
      const { changed } = await postJson<{ changed: number }>(`/api/agency/clients/${clientId}/items`, {
        kind,
        ids: [...chosen],
        ...((kind === "projects" || kind === "files") && campaign ? { campaign } : {}),
      });
      onFiled(changed);
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 md:items-center" onClick={onClose}>
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={COPY[kind].title}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-2xl border border-white/[0.08] bg-[#121214] outline-none"
      >
        <div className="border-b border-white/[0.06] px-5 py-4">
          <p className="text-[15px] font-semibold text-white">{COPY[kind].title}</p>
          <p className="mt-1 text-[13px] text-gray-400">
            They&apos;ll belong to {clientName}
            {(kind === "projects" || kind === "files") && campaign ? `, in the ${campaign} campaign` : ""}. Only work that doesn&apos;t belong to a client yet is listed.
          </p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
          {error && <Notice tone="error">{error}</Notice>}
          {!items && !error && <p className="py-6 text-center text-[13px] text-gray-400">Loading…</p>}
          {items && items.length === 0 && <EmptyState title="Nothing to add">{COPY[kind].empty}</EmptyState>}
          {items && items.length > 0 && (
            <ul className="divide-y divide-white/[0.06]">
              {items.map((item) => (
                <li key={item.id}>
                  <label className="flex cursor-pointer items-center gap-3 py-2.5">
                    <input type="checkbox" className="h-4 w-4 accent-rose-500" checked={chosen.has(item.id)} onChange={() => toggle(item.id)} />
                    {item.preview?.preview_url && item.preview.media_type === "image" && (
                      // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL
                      <img src={item.preview.preview_url} alt="" className="h-10 w-10 rounded-lg object-cover" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-white">{item.title}</span>
                      <span className="block text-[12px] text-gray-400">
                        {item.detail} · {relativeTime(item.at)}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-white/[0.06] px-5 py-4">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            Cancel
          </button>
          <button type="button" onClick={file} disabled={saving || chosen.size === 0} className={primaryButtonClass}>
            {saving ? "Adding…" : chosen.size ? `Add ${chosen.size} to ${clientName}` : "Choose some"}
          </button>
        </div>
      </div>
    </div>
  );
}
