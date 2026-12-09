"use client";

import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabaseClient";
import { SsoRequests } from "./SsoRequests";

interface Lead {
  id: string;
  name: string;
  email: string;
  company: string;
  job_title: string | null;
  company_size: string | null;
  library_size: string | null;
  interests: string[];
  message: string | null;
  user_id: string | null;
  status: "new" | "contacted" | "qualified" | "won" | "lost";
  created_at: string;
}

interface Account {
  user_id: string;
  email: string | null;
  tier: "agency" | "enterprise";
  status: "active" | "suspended";
  organization_name: string | null;
  auto_list_enabled: boolean;
  /** A paid pilot (20261209): its tier and end; granting the account here makes it permanent. */
  pilot_tier?: string | null;
  pilot_ends_at?: string | null;
  created_at: string;
  library: { total?: number; listed?: number; bytes?: number; health_flagged?: number } | null;
}

const LEAD_STATUSES: Lead["status"][] = ["new", "contacted", "qualified", "won", "lost"];

async function call<T>(method: string, body?: unknown): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const response = await fetch("/api/admin/enterprise", {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      Authorization: `Bearer ${session?.access_token ?? ""}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data as T;
}

function gigabytes(bytes: number | undefined): string {
  return `${((bytes ?? 0) / 1024 ** 3).toFixed(1)} GB`;
}

export default function SuperadminEnterprisePage() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [grant, setGrant] = useState({ email: "", organization_name: "", tier: "enterprise" });
  const [expanded, setExpanded] = useState<string | null>(null);

  const [version, setVersion] = useState(0);
  const load = () => setVersion((v) => v + 1);

  useEffect(() => {
    let cancelled = false;
    call<{ leads: Lead[]; accounts: Account[] }>("GET")
      .then((data) => {
        if (cancelled) return;
        setLeads(data.leads);
        setAccounts(data.accounts);
      })
      .catch((err: Error) => {
        if (!cancelled) setMessage({ tone: "error", text: err.message });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  const grantAccess = async (payload: Record<string, unknown>) => {
    setMessage(null);
    try {
      await call("POST", payload);
      setMessage({ tone: "ok", text: "Agency access granted." });
      setGrant({ email: "", organization_name: "", tier: "enterprise" });
      load();
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    }
  };

  const patch = async (payload: Record<string, unknown>) => {
    try {
      await call("PATCH", payload);
      load();
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    }
  };

  const submitGrant = (event: FormEvent) => {
    event.preventDefault();
    grantAccess(grant);
  };

  const cell = "px-3 py-2 align-top";

  return (
    <div className="space-y-8 text-white">
      <div>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Enterprise</h1>
        <p className="mt-1 text-sm text-gray-400">
          Leads from /enterprise, and the accounts with agency library access.
        </p>
      </div>

      {message && (
        <div
          className={`rounded-lg border px-4 py-2 text-sm ${
            message.tone === "ok" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200" : "border-red-500/40 bg-red-500/10 text-red-200"
          }`}
        >
          {message.text}
        </div>
      )}

      <section className="rounded-xl border border-white/10 p-5 bg-[#121214]">
        <h2 className="text-sm font-medium">Grant agency access</h2>
        <p className="mt-1 text-xs text-gray-500">The person must already have a KAIZORA account.</p>
        <form onSubmit={submitGrant} className="mt-4 flex flex-wrap gap-3">
          <input
            required
            type="email"
            placeholder="Account email"
            value={grant.email}
            onChange={(e) => setGrant({ ...grant, email: e.target.value })}
            className="min-w-64 flex-1 rounded-md border border-white/10 bg-black px-3 py-2 text-sm"
          />
          <input
            placeholder="Organization name"
            value={grant.organization_name}
            onChange={(e) => setGrant({ ...grant, organization_name: e.target.value })}
            className="min-w-48 flex-1 rounded-md border border-white/10 bg-black px-3 py-2 text-sm"
          />
          <select
            value={grant.tier}
            onChange={(e) => setGrant({ ...grant, tier: e.target.value })}
            className="rounded-md border border-white/10 bg-black px-3 py-2 text-sm"
          >
            <option value="enterprise">Enterprise</option>
            <option value="agency">Agency</option>
          </select>
          <button type="submit" className="rounded-md bg-red-500 px-4 py-2 text-sm hover:bg-red-600">
            Grant access
          </button>
        </form>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium">Agency accounts ({accounts.length})</h2>
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#121214]">
          <table className="w-full text-left text-sm">
            <thead className="bg-white/5 text-xs text-gray-400">
              <tr>
                <th className={cell}>Organization</th>
                <th className={cell}>Tier</th>
                <th className={cell}>Library</th>
                <th className={cell}>Auto-list</th>
                <th className={cell}>Since</th>
                <th className={cell}>Status</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((account) => (
                <tr key={account.user_id} className="border-t border-white/5">
                  <td className={cell}>
                    <p>{account.organization_name || "—"}</p>
                    <p className="text-xs text-gray-500">{account.email}</p>
                    {account.pilot_tier && account.pilot_ends_at && (
                      <p className="mt-1 text-xs text-amber-200">
                        Paid pilot ({account.pilot_tier}) until {new Date(account.pilot_ends_at).toLocaleDateString()}. Grant it above to make it permanent.
                      </p>
                    )}
                  </td>
                  <td className={cell}>
                    <select
                      value={account.tier}
                      onChange={(e) => patch({ kind: "account", user_id: account.user_id, tier: e.target.value })}
                      className="rounded border border-white/10 bg-black px-2 py-1 text-xs"
                    >
                      <option value="enterprise">Enterprise</option>
                      <option value="agency">Agency</option>
                    </select>
                  </td>
                  <td className={`${cell} text-xs text-gray-300`}>
                    {(account.library?.total ?? 0).toLocaleString()} assets · {gigabytes(account.library?.bytes)}
                    <br />
                    {(account.library?.listed ?? 0).toLocaleString()} listed · {(account.library?.health_flagged ?? 0).toLocaleString()} flagged
                  </td>
                  <td className={`${cell} text-xs`}>{account.auto_list_enabled ? "On" : "Off"}</td>
                  <td className={`${cell} text-xs text-gray-400`}>{new Date(account.created_at).toLocaleDateString()}</td>
                  <td className={cell}>
                    <button
                      type="button"
                      onClick={() =>
                        patch({
                          kind: "account",
                          user_id: account.user_id,
                          status: account.status === "active" ? "suspended" : "active",
                        })
                      }
                      className={`rounded px-2 py-1 text-xs ${
                        account.status === "active" ? "bg-emerald-500/15 text-emerald-200" : "bg-gray-500/20 text-gray-300"
                      }`}
                    >
                      {account.status === "active" ? "Active — suspend" : "Suspended — reactivate"}
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && accounts.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-xs text-gray-500">
                    No agency accounts yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium">Leads ({leads.length})</h2>
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#121214]">
          <table className="w-full text-left text-sm">
            <thead className="bg-white/5 text-xs text-gray-400">
              <tr>
                <th className={cell}>Received</th>
                <th className={cell}>Contact</th>
                <th className={cell}>Company</th>
                <th className={cell}>Interested in</th>
                <th className={cell}>Status</th>
                <th className={cell}></th>
              </tr>
            </thead>
            <tbody>
              {leads.map((lead) => (
                <tr key={lead.id} className="border-t border-white/5">
                  <td className={`${cell} text-xs text-gray-400`}>{new Date(lead.created_at).toLocaleDateString()}</td>
                  <td className={cell}>
                    <p>{lead.name}</p>
                    <a href={`mailto:${lead.email}`} className="text-xs text-red-300 hover:text-red-200">
                      {lead.email}
                    </a>
                    {lead.job_title && <p className="text-xs text-gray-500">{lead.job_title}</p>}
                  </td>
                  <td className={cell}>
                    <p>{lead.company}</p>
                    <p className="text-xs text-gray-500">
                      {lead.company_size ? `${lead.company_size} people` : "Size not given"} ·{" "}
                      {lead.library_size ? `${lead.library_size} assets` : "library size not given"}
                    </p>
                    {lead.message && (
                      <button
                        type="button"
                        className="mt-1 text-xs text-gray-400 underline"
                        onClick={() => setExpanded(expanded === lead.id ? null : lead.id)}
                      >
                        {expanded === lead.id ? "Hide message" : "Read message"}
                      </button>
                    )}
                    {expanded === lead.id && <p className="mt-1 whitespace-pre-wrap text-xs text-gray-300">{lead.message}</p>}
                  </td>
                  <td className={`${cell} text-xs text-gray-300`}>{lead.interests.join(", ").replace(/_/g, " ") || "—"}</td>
                  <td className={cell}>
                    <select
                      value={lead.status}
                      onChange={(e) => patch({ kind: "lead", id: lead.id, status: e.target.value })}
                      className="rounded border border-white/10 bg-black px-2 py-1 text-xs"
                    >
                      {LEAD_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {status}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className={cell}>
                    {lead.status !== "won" && (
                      <button
                        type="button"
                        onClick={() => grantAccess({ lead_id: lead.id, tier: "enterprise" })}
                        className="rounded border border-red-500/40 px-2 py-1 text-xs text-red-200 hover:bg-red-500/10"
                      >
                        Grant access
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && leads.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-xs text-gray-500">
                    No inquiries yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <SsoRequests />
    </div>
  );
}
