"use client";

// Company sign-in (SAML SSO) requests from Enterprise workspaces. Activating creates the provider in
// Supabase Auth (automatically with SUPABASE_ACCESS_TOKEN set; otherwise paste the id from `supabase sso add`).

import { useCallback, useEffect, useState } from "react";
import { adminFetch } from "@/lib/adminFetch";

interface SsoRequest {
  owner_id: string;
  organization: string | null;
  metadata_url: string | null;
  provider_id: string | null;
  status: "requested" | "active" | "disabled";
  jit_role: string | null;
  domains: string[];
  created_at: string;
}

export function SsoRequests() {
  const [data, setData] = useState<{ automatic: boolean; requests: SsoRequest[] } | null>(null);
  const [providerIds, setProviderIds] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const load = useCallback(() => {
    adminFetch("/api/admin/enterprise/sso")
      .then((r) => r.json())
      .then(setData)
      .catch(() => setMessage("Couldn't load SSO requests."));
  }, []);
  useEffect(load, [load]);

  const act = async (ownerId: string, action: "activate" | "disable") => {
    setMessage(null);
    const response = await adminFetch("/api/admin/enterprise/sso", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner_id: ownerId, action, provider_id: providerIds[ownerId] || null }),
    });
    const body = await response.json().catch(() => ({}));
    setMessage(response.ok ? (action === "activate" ? "SSO is active." : "SSO switched off.") : body.error ?? "That didn't work.");
    load();
  };

  if (!data || data.requests.length === 0) return message ? <p className="text-sm text-red-300">{message}</p> : null;
  return (
    <section className="rounded-2xl border border-white/[0.06] bg-[#121214] p-5">
      <h2 className="text-base font-semibold text-white">Company sign-in (SSO)</h2>
      <p className="mt-1 text-xs text-gray-400">
        {data.automatic
          ? "Activate creates the SAML provider in Supabase Auth from the workspace's metadata URL."
          : "SUPABASE_ACCESS_TOKEN isn't set: run `supabase sso add --type saml --metadata-url <url> --domains <domains>`, then paste the provider id and activate."}
      </p>
      <ul className="mt-4 divide-y divide-white/[0.06]">
        {data.requests.map((r) => (
          <li key={r.owner_id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
            <span className="min-w-0 flex-1">
              <span className="block text-white">{r.organization ?? r.owner_id}</span>
              <span className="block break-all text-xs text-gray-400">
                {r.domains.join(", ")} · {r.status}
                {r.jit_role ? ` · joins as ${r.jit_role}` : " · invite only"} · {r.metadata_url}
              </span>
            </span>
            {r.status !== "active" && !data.automatic && (
              <input
                value={providerIds[r.owner_id] ?? ""}
                onChange={(e) => setProviderIds({ ...providerIds, [r.owner_id]: e.target.value })}
                placeholder="Provider id"
                className="w-56 rounded-lg border border-white/10 bg-transparent px-2 py-1.5 text-xs text-white"
              />
            )}
            {r.status !== "active" ? (
              <button type="button" onClick={() => act(r.owner_id, "activate")} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500">
                Activate
              </button>
            ) : (
              <button type="button" onClick={() => act(r.owner_id, "disable")} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-gray-200">
                Switch off
              </button>
            )}
          </li>
        ))}
      </ul>
      {message && <p className="mt-2 text-xs text-gray-300">{message}</p>}
    </section>
  );
}
