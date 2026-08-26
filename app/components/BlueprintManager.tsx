"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { Loader2 } from "lucide-react";
import BlueprintEditor from "@/app/components/BlueprintEditor";
import {
  blueprintDraftToPayload,
  blueprintToDraft,
  validateBlueprintDraft,
  type BlueprintDraft,
  type BlueprintPayload,
} from "@/lib/blueprints";

/**
 * Load / save wrapper around BlueprintEditor for surfaces where the listing
 * already exists — the asset edit page and a creator's own bundle page.
 *
 * The upload form uses the bare editor instead: there is no listing to hang a
 * blueprint off until the asset row is inserted.
 */
export default function BlueprintManager({
  assetId,
  bundleId,
  userId,
  parentLabel = "asset",
  onSaved,
}: {
  assetId?: string;
  bundleId?: string;
  userId: string;
  parentLabel?: "asset" | "bundle";
  onSaved?: (blueprint: BlueprintPayload | null) => void;
}) {
  const [draft, setDraft] = useState<BlueprintDraft | null>(null);
  const [blueprintId, setBlueprintId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  async function authHeaders(): Promise<Record<string, string>> {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (session?.access_token) {
      headers.Authorization = `Bearer ${session.access_token}`;
    }
    return headers;
  }

  useEffect(() => {
    if (!assetId && !bundleId) return;
    let cancelled = false;

    async function load() {
      const query = assetId ? `asset_id=${assetId}` : `bundle_id=${bundleId}`;
      const res = await fetch(`/api/blueprints?${query}`, {
        headers: await authHeaders(),
        cache: "no-store",
      });

      const data = await res.json().catch(() => ({}));
      if (cancelled) return;

      if (data.blueprint) {
        setBlueprintId(data.blueprint.id);
        setDraft(blueprintToDraft(data.blueprint));
      }
      setLoading(false);
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [assetId, bundleId]);

  async function save() {
    setMessage(null);

    // Clearing the editor on a saved blueprint is a delete — anything else
    // would leave the listing advertising a blueprint the creator removed.
    if (!draft) {
      if (!blueprintId) return;

      setSaving(true);
      const res = await fetch(`/api/blueprints/${blueprintId}`, {
        method: "DELETE",
        headers: await authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      setSaving(false);

      if (!res.ok) {
        setMessage({ type: "error", text: data.error || "Could not remove" });
        return;
      }

      setBlueprintId(null);
      setMessage({
        type: "success",
        text: data.unpublished
          ? "Blueprint hidden — buyers who already paid keep their copy."
          : "Blueprint removed",
      });
      onSaved?.(null);
      return;
    }

    const problem = validateBlueprintDraft(draft);
    if (problem) {
      setMessage({ type: "error", text: problem });
      return;
    }

    setSaving(true);
    const payload = blueprintDraftToPayload(draft);

    const res = await fetch(
      blueprintId ? `/api/blueprints/${blueprintId}` : "/api/blueprints",
      {
        method: blueprintId ? "PATCH" : "POST",
        headers: await authHeaders(),
        body: JSON.stringify(
          blueprintId
            ? payload
            : { ...payload, asset_id: assetId, bundle_id: bundleId },
        ),
      },
    );

    const data = await res.json().catch(() => ({}));
    setSaving(false);

    if (!res.ok || data.error) {
      setMessage({ type: "error", text: data.error || "Could not save" });
      return;
    }

    setBlueprintId(data.blueprint.id);
    setDraft(blueprintToDraft(data.blueprint));
    setMessage({ type: "success", text: "Blueprint saved" });
    onSaved?.(data.blueprint);
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4 flex items-center gap-2 text-[12px] text-gray-500">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        Loading blueprint…
      </div>
    );
  }

  const dirtyEnough = draft !== null || blueprintId !== null;

  return (
    <div className="space-y-3">
      <BlueprintEditor
        value={draft}
        onChange={setDraft}
        userId={userId}
        parentLabel={parentLabel}
        disabled={saving}
      />

      {dirtyEnough && (
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-white/[0.08] border border-white/[0.12] text-[12.5px] font-medium text-white hover:bg-white/[0.14] disabled:opacity-60 inline-flex items-center gap-2 transition-colors"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {draft === null ? "Remove blueprint" : "Save blueprint"}
          </button>
          {message && (
            <span
              className={`text-[11.5px] ${
                message.type === "success" ? "text-emerald-400" : "text-red-400"
              }`}
            >
              {message.text}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
