"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X, Search, Film, Music4, ImageIcon, Check } from "lucide-react";
import Dots from "./Dots";
import { supabase } from "@/lib/supabaseClient";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { MAX_REFERENCES_PER_PROJECT } from "@/lib/remix/projectRules";
import { MAX_PROJECT_PICTURES, pictureLimitProblem } from "@/lib/remix/elementLimitRules";
import type { Reference } from "./types";

/**
 * My Vault inside the studio (Charles 2026-11-11: purchased assets "go to the
 * vault page for remixing" and the flow must stay "within the remix studio
 * page"). The creator's originals, remixes and purchased assets, added to the
 * open ad in one click. Remix rights are checked by the server when adding.
 */
export const OPEN_VAULT_EVENT = "kaizora-open-vault";

type VaultAsset = {
  id: string;
  title: string | null;
  content_type: string | null;
  storage_path: string | null;
  thumbnail_path: string | null;
  is_remix: boolean | null;
  purchased: boolean;
};
const FIELDS = "id, title, content_type, storage_path, thumbnail_path, is_remix, created_at";
const FILTERS = [
  { value: "all", label: "All assets" },
  { value: "original", label: "Originals" },
  { value: "remix", label: "Remixes" },
  { value: "purchased", label: "Purchased" },
] as const;
type Filter = (typeof FILTERS)[number]["value"];

const fileUrl = (path: string | null) => (path ? `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/assets/${path}` : null);

type Props = { projectId: string; userId: string; references: Reference[]; onChange: () => Promise<void> | void };

export default function VaultPicker(props: Props) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_VAULT_EVENT, show);
    return () => window.removeEventListener(OPEN_VAULT_EVENT, show);
  }, []);
  if (!open || typeof document === "undefined") return null;
  return <VaultDialog {...props} onClose={() => setOpen(false)} />;
}

function VaultDialog({ projectId, userId, references, onChange, onClose }: Props & { onClose: () => void }) {
  const [assets, setAssets] = useState<VaultAsset[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([
      supabase.from("assets").select(FIELDS).eq("owner_id", userId).order("created_at", { ascending: false }),
      supabase.from("purchased_assets").select(`purchased_at, asset:assets(${FIELDS})`).eq("buyer_id", userId).order("purchased_at", { ascending: false }),
    ]).then(([own, bought]) => {
      if (!live) return;
      const mine = ((own.data || []) as unknown as VaultAsset[]).map((a) => ({ ...a, purchased: false }));
      const theirs = ((bought.data || []) as unknown as Array<{ asset: VaultAsset | VaultAsset[] | null }>)
        .map((p) => (Array.isArray(p.asset) ? p.asset[0] : p.asset))
        .filter((a): a is VaultAsset => Boolean(a?.id))
        .map((a) => ({ ...a, purchased: true }));
      const seen = new Set<string>();
      setAssets([...mine, ...theirs].filter((a) => (seen.has(a.id) ? false : (seen.add(a.id), true))));
    });
    return () => {
      live = false;
    };
  }, [userId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const inAd = useMemo(() => new Set(references.map((r) => r.source_asset_id).filter(Boolean)), [references]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (assets ?? []).filter(
      (a) =>
        (filter === "all" || (filter === "purchased" ? a.purchased : filter === "remix" ? Boolean(a.is_remix) : !a.is_remix && !a.purchased)) &&
        (!q || (a.title || "").toLowerCase().includes(q)),
    );
  }, [assets, filter, query]);
  const full = references.length >= MAX_REFERENCES_PER_PROJECT;
  // No more pictures than a video can use (counted as the model gets them), so a request never fails on "too many".
  const picturesFull = useMemo(
    () => pictureLimitProblem(references, [{ id: "new", role: "other", position: references.length, media_type: "image", dna: null }]) !== null,
    [references],
  );

  async function add(a: VaultAsset) {
    setBusy(a.id);
    try {
      await remixFetch(`/api/remix/projects/${projectId}/references`, { body: { assetId: a.id } });
      showGlobalToast("success", `${a.title || "Asset"} is in this ad.`);
      await onChange();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not add it.");
    } finally {
      setBusy(null);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/75 p-3 sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="vault-title"
        data-vault-picker
        onClick={(e) => e.stopPropagation()}
        className="kz-rise flex flex-col w-full max-w-5xl h-[min(88vh,820px)] rounded-2xl bg-[#131315] border border-white/10 overflow-hidden"
      >
        <header className="flex items-center gap-3 px-5 h-14 flex-shrink-0 border-b border-white/[0.06]">
          <h2 id="vault-title" className="text-[15px] font-medium text-white">My Vault</h2>
          <span className="hidden sm:inline text-[12px] text-gray-400">· your originals, remixes and purchased assets</span>
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto p-1 text-gray-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-6" data-lenis-prevent>
          <div className="sticky top-0 z-10 -mx-5 px-5 pt-4 pb-3 bg-[#131315] flex flex-wrap items-center gap-2">
            <div role="tablist" aria-label="Filter your vault" className="flex flex-wrap gap-1">
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  role="tab"
                  type="button"
                  aria-selected={filter === f.value}
                  onClick={() => setFilter(f.value)}
                  className={`h-8 px-3 rounded-lg text-[12px] transition-colors duration-200 ${filter === f.value ? "bg-white text-black font-medium" : "text-gray-300 hover:text-white hover:bg-white/[0.06]"}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <label className="relative ml-auto">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" aria-hidden />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search"
                aria-label="Search your vault"
                className="h-8 w-40 rounded-lg bg-[#1a1a1d] border border-white/10 focus:border-white/25 pl-8 pr-2 text-[12px] text-white placeholder:text-gray-400 focus:outline-none"
              />
            </label>
          </div>

          {assets === null ? (
            <div className="grid place-items-center py-16"><Dots size="lg" /></div>
          ) : shown.length === 0 ? (
            <p className="py-16 text-center text-[13px] text-gray-400">
              {filter === "purchased" ? "No purchased assets yet." : assets.length === 0 ? "Your vault is empty. Everything you make or buy shows up here." : "Nothing here."}
            </p>
          ) : (
            <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {shown.map((a) => {
                const added = inAd.has(a.id);
                const noRoom = full || (a.content_type === "image" && picturesFull);
                const Icon = a.content_type === "video" ? Film : a.content_type === "audio" ? Music4 : ImageIcon;
                const thumb = fileUrl(a.thumbnail_path || (a.content_type === "image" ? a.storage_path : null));
                const clip = !thumb && a.content_type === "video" ? fileUrl(a.storage_path) : null;
                return (
                  <li key={a.id}>
                    <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-[#1a1a1d] border border-white/[0.06]">
                      {thumb ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={thumb} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
                      ) : clip ? (
                        <video src={clip} muted playsInline preload="metadata" className="absolute inset-0 w-full h-full object-cover" />
                      ) : (
                        <span className="absolute inset-0 grid place-items-center text-gray-400"><Icon className="w-8 h-8" aria-hidden /></span>
                      )}
                      <span className="absolute left-2 top-2 flex gap-1">
                        {a.purchased && <span className="rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] text-emerald-300">Purchased</span>}
                        {a.is_remix && <span className="rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] text-rose-300">Remix</span>}
                      </span>
                    </div>
                    <p className="mt-1.5 flex items-center gap-1 text-[12px] text-white truncate">
                      <Icon className="w-3 h-3 flex-shrink-0 text-gray-400" aria-hidden />
                      <span className="truncate">{a.title || "Untitled"}</span>
                    </p>
                    <button
                      type="button"
                      disabled={added || noRoom || busy !== null}
                      title={!added && noRoom && !full ? `A video can use up to ${MAX_PROJECT_PICTURES} pictures. Remove one with the bin on its element first.` : undefined}
                      onClick={() => add(a)}
                      className="mt-1.5 flex items-center justify-center gap-1 w-full h-8 rounded-lg border border-white/10 text-[12px] text-gray-200 hover:border-white/25 hover:text-white disabled:opacity-50 disabled:hover:border-white/10 transition-colors duration-200"
                    >
                      {busy === a.id ? <Dots /> : added ? <><Check className="w-3.5 h-3.5" aria-hidden /> In this ad</> : noRoom ? (full ? "Ad is full" : `${MAX_PROJECT_PICTURES} pictures is the most`) : "Use in this ad"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
