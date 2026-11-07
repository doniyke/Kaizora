"use client";

import { useState } from "react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { EmptyState, inputClass, Notice, Panel, primaryButtonClass, secondaryButtonClass, useLiveData } from "../ui";

interface Brand {
  id: string;
  name: string;
  website: string | null;
  industry: string | null;
  description: string | null;
  audience: string | null;
  voice: string | null;
}

const EMPTY = { name: "", website: "", industry: "", description: "", audience: "", voice: "" };

export default function BrandsPage() {
  const live = useLiveData<{ brands: Brand[]; is_agency: boolean }>("/api/campaigns/brands", () => null);
  const brands = live.data?.brands ?? null;
  const isAgency = live.data?.is_agency ?? false;
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? live.error;
  const [saving, setSaving] = useState(false);

  function edit(brand: Brand | null) {
    setEditing(brand?.id ?? "new");
    setForm(
      brand
        ? {
            name: brand.name,
            website: brand.website ?? "",
            industry: brand.industry ?? "",
            description: brand.description ?? "",
            audience: brand.audience ?? "",
            voice: brand.voice ?? "",
          }
        : EMPTY,
    );
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      if (editing === "new") await postJson("/api/campaigns/brands", form);
      else await postJson(`/api/campaigns/brands/${editing}`, form, "PATCH");
      setEditing(null);
      live.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove(brand: Brand) {
    if (!confirm(`Remove ${brand.name}?`)) return;
    setError(null);
    try {
      await agencyFetch(`/api/campaigns/brands/${brand.id}`, { method: "DELETE" });
      live.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const who = isAgency ? "client" : "brand";

  return (
    <div className="space-y-4 md:space-y-6">
      <Panel
        title={isAgency ? "Clients" : "Brands"}
        description={`The brief agent writes in each ${who}'s voice, and the posting agent captions in it.${isAgency ? " Deliveries are filed in your library under the client's name." : ""}`}
        actions={
          <button className={primaryButtonClass} onClick={() => edit(null)}>
            Add a {who}
          </button>
        }
      >
        {error && <div className="mb-3"><Notice tone="error">{error}</Notice></div>}
        {brands && brands.length === 0 && editing === null && (
          <EmptyState title={`No ${who}s yet`}>Add one here, or when you create your first campaign.</EmptyState>
        )}
        <ul className="divide-y divide-white/5">
          {(brands ?? []).map((brand) => (
            <li key={brand.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm text-white">{brand.name}</p>
                <p className="mt-0.5 text-xs text-gray-500">{[brand.industry, brand.website].filter(Boolean).join(" · ") || "No details yet"}</p>
                {brand.voice && <p className="mt-1 text-xs text-gray-400">Voice: {brand.voice}</p>}
              </div>
              <div className="flex gap-2">
                <button className={secondaryButtonClass} onClick={() => edit(brand)}>
                  Edit
                </button>
                <button className="text-xs text-gray-500 hover:text-red-300" onClick={() => remove(brand)}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      {editing && (
        <Panel title={editing === "new" ? `New ${who}` : `Edit ${form.name || who}`}>
          <div className="grid gap-3 md:grid-cols-2">
            {(
              [
                ["name", "Name", ""],
                ["website", "Website", "example.com"],
                ["industry", "Industry", "Skincare"],
                ["audience", "Audience", "Who they want to reach"],
              ] as const
            ).map(([key, label, placeholder]) => (
              <label key={key} className="text-sm">
                <span className="text-gray-300">{label}</span>
                <input className={`${inputClass} mt-1`} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} placeholder={placeholder} />
              </label>
            ))}
            <label className="text-sm md:col-span-2">
              <span className="text-gray-300">About</span>
              <textarea className={`${inputClass} mt-1 min-h-20`} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </label>
            <label className="text-sm md:col-span-2">
              <span className="text-gray-300">Voice</span>
              <input className={`${inputClass} mt-1`} value={form.voice} onChange={(e) => setForm({ ...form, voice: e.target.value })} placeholder="Tone, words to use and avoid" />
            </label>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button className={secondaryButtonClass} onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button className={primaryButtonClass} disabled={saving || !form.name.trim()} onClick={save}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </Panel>
      )}
    </div>
  );
}
