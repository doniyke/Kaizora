"use client";

import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { accessToken, agencyFetch } from "@/lib/agency/client";
import { workspaceHeaders } from "@/lib/enterprise/workspaceClient";
import { ACTIVITY_GROUPS, actionGroup, describeActivity, type ActivityRow } from "@/lib/enterprise/activityRules";
import { EmptyState, inputClass, Notice, Panel, secondaryButtonClass } from "../ui";

interface Page {
  rows: Array<ActivityRow & { actor_id: string | null }>;
  next: number | null;
}

export default function ActivityPage() {
  const [filters, setFilters] = useState({ group: "", actor: "", client: "", from: "", to: "" });
  const [rows, setRows] = useState<Page["rows"] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [people, setPeople] = useState<Array<{ id: string; email: string }>>([]);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, key === "to" ? `${value}T23:59:59` : value);
    return params;
  }, [filters]);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<Page>(`/api/agency/activity?${query.toString()}`)
      .then((page) => {
        if (cancelled) return;
        setRows(page.rows);
        setNext(page.next);
        setError(null);
      })
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [query]);

  useEffect(() => {
    agencyFetch<{ owner: { email: string | null }; members: Array<{ user_id: string | null; email: string }> }>("/api/agency/team")
      .then((team) => setPeople(team.members.filter((m) => m.user_id).map((m) => ({ id: m.user_id as string, email: m.email }))))
      .catch(() => undefined);
  }, []);

  const more = async () => {
    if (!next) return;
    setLoadingMore(true);
    const params = new URLSearchParams(query);
    params.set("before", String(next));
    try {
      const page = await agencyFetch<Page>(`/api/agency/activity?${params.toString()}`);
      setRows((current) => [...(current ?? []), ...page.rows]);
      setNext(page.next);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingMore(false);
    }
  };

  const exportCsv = async () => {
    const token = await accessToken();
    const params = new URLSearchParams(query);
    params.set("format", "csv");
    const response = await fetch(`/api/agency/activity?${params.toString()}`, {
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...workspaceHeaders() },
    });
    if (!response.ok) return setError("The export didn't work. Try again.");
    const url = URL.createObjectURL(await response.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `kaizora-activity-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const set = (key: keyof typeof filters) => (event: { target: { value: string } }) => setFilters({ ...filters, [key]: event.target.value });

  return (
    <Panel
      title="Activity log"
      description="Who did what in the workspace: people, API keys, client links and KAIZORA's agents. It can't be edited or deleted."
      actions={
        <button type="button" onClick={exportCsv} className={secondaryButtonClass}>
          <Download className="h-4 w-4" aria-hidden /> Export CSV
        </button>
      }
    >
      <div className="mb-4 grid gap-2 md:grid-cols-5">
        <select value={filters.group} onChange={set("group")} className={inputClass} aria-label="What">
          <option value="">Everything</option>
          {Object.entries(ACTIVITY_GROUPS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <select value={filters.actor} onChange={set("actor")} className={inputClass} aria-label="Who">
          <option value="">Everyone</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.email}
            </option>
          ))}
        </select>
        <input value={filters.client} onChange={set("client")} className={inputClass} placeholder="Client" aria-label="Client" />
        <input type="date" value={filters.from} onChange={set("from")} className={inputClass} aria-label="From" />
        <input type="date" value={filters.to} onChange={set("to")} className={inputClass} aria-label="To" />
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {!rows && !error && <Skeleton className="h-64 w-full bg-white/10" />}
      {rows && rows.length === 0 && <EmptyState title="Nothing here yet">Changes show up here as people work.</EmptyState>}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-white/[0.06] text-[12px] uppercase tracking-wider text-gray-400">
                <th className="py-2 pr-4 font-normal">When</th>
                <th className="py-2 pr-4 font-normal">Who</th>
                <th className="py-2 pr-4 font-normal">What</th>
                <th className="py-2 font-normal">Client</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {rows.map((row) => (
                <tr key={row.id} className="align-top">
                  <td className="whitespace-nowrap py-2.5 pr-4 text-gray-400">
                    {new Date(row.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  </td>
                  <td className="py-2.5 pr-4 text-gray-200">{row.actor_label}</td>
                  <td className="py-2.5 pr-4">
                    <span className="mr-2 rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-gray-400">{actionGroup(row.action)}</span>
                    <span className="text-white">{describeActivity(row)}</span>
                  </td>
                  <td className="py-2.5 text-gray-400">{row.client_name ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <button type="button" onClick={more} disabled={loadingMore} className={`${secondaryButtonClass} mt-4`}>
          {loadingMore ? "Loading…" : "Show older"}
        </button>
      )}
    </Panel>
  );
}
