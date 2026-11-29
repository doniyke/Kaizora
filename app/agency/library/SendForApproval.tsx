"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { postJson } from "@/lib/agency/client";
import { inputClass, Notice, primaryButtonClass, secondaryButtonClass } from "../ui";

/** Send the chosen library files along the client's (or the workspace's) approval steps. */
export function SendForApproval({ assetIds, onClose }: { assetIds: string[]; onClose: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { id } = await postJson<{ id: string }>("/api/agency/approvals", { title, note, asset_ids: assetIds });
      router.push(`/agency/approvals/${id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 md:items-center" onClick={onClose}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Send for approval"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl border border-white/[0.08] bg-[#121214] p-5"
      >
        <form onSubmit={submit} className="space-y-3">
          <p className="text-[15px] font-semibold text-white">Send {assetIds.length} files for approval</p>
          <p className="text-[13px] text-gray-400">They go through the client&apos;s approval steps (or the workspace&apos;s), one after another. Everyone who decides the first step is told.</p>
          <label className="block text-[12px] text-gray-400">
            Title
            <input autoFocus required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} className={`${inputClass} mt-1`} placeholder="e.g. Summer launch: final cuts" />
          </label>
          <label className="block text-[12px] text-gray-400">
            Note for the reviewers (optional)
            <textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} className={`${inputClass} mt-1 resize-y`} />
          </label>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={onClose} className={secondaryButtonClass}>
              Cancel
            </button>
            <button type="submit" disabled={busy || !title.trim()} className={primaryButtonClass}>
              {busy ? "Sending…" : "Send for approval"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
