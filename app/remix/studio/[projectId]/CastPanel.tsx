"use client";

import { useCallback, useEffect, useState } from "react";
import { Bookmark, Plus, Trash2 } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import Hint from "./Hint";

export type SavedSubject = { id: string; name: string; kind: string; photos: number; thumbnail_url: string | null };

/** The creator's saved characters and products; one click adds one to this project. */
export function CastPicker({ projectId, onAdded }: { projectId: string; onAdded: () => void | Promise<void> }) {
  const [subjects, setSubjects] = useState<SavedSubject[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback(() => {
    remixFetch<{ subjects: SavedSubject[] }>("/api/remix/subjects")
      .then((res) => setSubjects(res.subjects))
      .catch(() => setSubjects([]));
  }, []);
  useEffect(load, [load]);
  // Saving elsewhere on the page announces itself so this list stays current.
  useEffect(() => {
    window.addEventListener("kaizora:cast-changed", load);
    return () => window.removeEventListener("kaizora:cast-changed", load);
  }, [load]);

  if (!subjects || subjects.length === 0) return null;

  async function add(subject: SavedSubject) {
    setBusy(subject.id);
    try {
      const res = await remixFetch<{ added: number; name: string }>(`/api/remix/projects/${projectId}/subjects`, { body: { subjectId: subject.id } });
      showGlobalToast("success", `Added ${res.name} (${res.added} photo${res.added === 1 ? "" : "s"}).`);
      await onAdded();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not add it.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(subject: SavedSubject) {
    setBusy(subject.id);
    try {
      await remixFetch(`/api/remix/subjects/${subject.id}`, { method: "DELETE" });
      showGlobalToast("success", `Deleted ${subject.name} from your saved elements & characters. Projects that used it keep their photos.`);
      setConfirming(null);
      load();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not delete it.");
    } finally {
      setBusy(null);
    }
  }

  // One tap adds a saved character or element; × asks once before deleting it.
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-gray-400">
        <Bookmark className="w-3 h-3" aria-hidden /> Saved
        <Hint label="About saved characters">Tap one to add its saved photos, with their analysis, to this project. Your rights confirmation from when you first added them still applies.</Hint>
      </div>
      <ul className="flex gap-1.5 overflow-x-auto pb-1">
        {subjects.map((s) => (
          <li key={s.id} className="group relative flex-shrink-0">
            {confirming === s.id ? (
              <div className="flex items-center gap-1 h-9 px-2 rounded-lg bg-red-500/15 text-[11px] text-red-200">
                Delete {s.name}?
                <button type="button" onClick={() => remove(s)} disabled={busy !== null} className="px-1.5 font-semibold hover:text-white">Yes</button>
                <button type="button" onClick={() => setConfirming(null)} className="px-1.5 text-gray-300 hover:text-white">No</button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => add(s)}
                  disabled={busy !== null}
                  title={`${s.kind} · ${s.photos} photo${s.photos === 1 ? "" : "s"}`}
                  aria-label={`Add saved ${s.name} to this project`}
                  className="flex items-center gap-1.5 h-9 pl-1 pr-3 rounded-lg border border-white/10 hover:border-white/20 text-[11px] text-gray-100 transition-colors disabled:opacity-50"
                >
                  {s.thumbnail_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={s.thumbnail_url} alt="" className="w-7 h-7 rounded-md object-cover" />
                  ) : (
                    <span className="grid place-items-center w-7 h-7 rounded-full bg-white/10"><Plus className="w-3 h-3" aria-hidden /></span>
                  )}
                  {busy === s.id ? <Dots /> : <span title={s.name} className="max-w-[180px] truncate">{s.name}</span>}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(s.id)}
                  aria-label={`Delete ${s.name} from saved elements & characters`}
                  className="absolute -top-1 -right-1 hidden group-hover:grid group-focus-within:grid place-items-center w-4 h-4 rounded-full bg-black ring-1 ring-white/20 text-gray-300 hover:text-red-400"
                >
                  <Trash2 className="w-2.5 h-2.5" aria-hidden />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Saves one image reference as a new character or product, or as another angle of a saved one. */
export function SaveToCast({ projectId, referenceId, role }: { projectId: string; referenceId: string; role: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [subjects, setSubjects] = useState<SavedSubject[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    remixFetch<{ subjects: SavedSubject[] }>("/api/remix/subjects")
      .then((res) => setSubjects(res.subjects))
      .catch(() => setSubjects([]));
  }, [open]);

  async function save() {
    setBusy(true);
    try {
      const res = target
        ? await remixFetch<{ subject: SavedSubject }>(`/api/remix/subjects/${target}`, { method: "PATCH", body: { projectId, referenceIds: [referenceId] } })
        : await remixFetch<{ subject: SavedSubject }>("/api/remix/subjects", { body: { projectId, referenceIds: [referenceId], name: name.trim() } });
      showGlobalToast("success", target ? `Added another angle to ${res.subject.name}.` : `Saved ${res.subject.name} to your saved elements & characters.`);
      window.dispatchEvent(new Event("kaizora:cast-changed"));
      setOpen(false);
      setName("");
      setTarget("");
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not save it.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Save as a reusable element or character"
        title="Save as a reusable element or character for other projects"
        className="px-2 py-1.5 text-gray-400 hover:text-gray-200 hover:bg-white/5"
      >
        <Bookmark className="w-3 h-3" />
      </button>
    );
  }
  return (
    <div className="basis-full p-2 space-y-1.5">
      <select
        aria-label="Save as"
        value={target}
        onChange={(e) => setTarget(e.target.value)}
        className="w-full bg-black text-xs px-2 py-1"
      >
        <option value="">New saved {role === "product" ? "product" : "character"}</option>
        {subjects.map((s) => (
          <option key={s.id} value={s.id}>Another angle of {s.name}</option>
        ))}
      </select>
      {!target && (
        <input
          aria-label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          placeholder={role === "product" ? "e.g. KAIZO bottle" : "e.g. Maya"}
          className="w-full bg-black text-xs px-2 py-1 placeholder-gray-500"
        />
      )}
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={save}
          disabled={busy || (!target && !name.trim())}
          className="px-2 py-1 text-[11px] text-emerald-300 disabled:opacity-40"
        >
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="px-2 py-1 text-[11px] text-gray-400 hover:text-gray-200">
          Cancel
        </button>
      </div>
    </div>
  );
}
