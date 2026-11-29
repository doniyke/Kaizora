"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Lock } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { EmptyState, inputClass, Notice, Panel, primaryButtonClass, relativeTime, ScoreBadge, secondaryButtonClass } from "../ui";
import { ClientMark, Count, Swatches, websiteHost, type ClientCard } from "./shared";

function NewClientForm({ onCancel }: { onCancel: () => void }) {
  const router = useRouter();
  const [form, setForm] = useState({ name: "", industry: "", website: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const { client } = await postJson<{ client: { id: string } }>("/api/agency/clients", form);
      router.push(`/agency/clients/${client.id}?kit=1`);
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="mb-5 rounded-2xl border border-white/[0.08] bg-[#0d0d0f] p-4 md:p-5">
      <p className="text-[15px] font-semibold text-white">New client or brand</p>
      <p className="mt-1 text-[13px] text-gray-400">Next you add the brand kit: logo, colors, fonts and guidelines.</p>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <label className="block text-[12px] text-gray-400">
          Name
          <input
            required
            autoFocus
            maxLength={80}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className={`${inputClass} mt-1`}
            placeholder="e.g. Acme Beverages"
          />
        </label>
        <label className="block text-[12px] text-gray-400">
          Industry (optional)
          <input maxLength={80} value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} className={`${inputClass} mt-1`} placeholder="e.g. Drinks" />
        </label>
        <label className="block text-[12px] text-gray-400">
          Website (optional)
          <input maxLength={300} value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} className={`${inputClass} mt-1`} placeholder="acme.com" />
        </label>
      </div>
      {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="submit" disabled={saving || !form.name.trim()} className={primaryButtonClass}>
          {saving ? "Creating…" : "Create client"}
        </button>
        <button type="button" onClick={onCancel} className={secondaryButtonClass}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ClientTile({ client }: { client: ClientCard }) {
  const host = websiteHost(client.website);
  return (
    <Link
      href={`/agency/clients/${client.id}`}
      className="group flex flex-col rounded-2xl border border-white/[0.06] bg-[#121214] p-4 transition-colors hover:border-white/20 md:p-5"
    >
      <div className="flex items-start gap-3">
        <ClientMark name={client.name} logoUrl={client.logo_url} color={client.colors[0]} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-white">{client.name}</p>
          <p className="truncate text-[12px] text-gray-400">{[client.industry, host].filter(Boolean).join(" · ") || "No brand kit yet"}</p>
        </div>
        <ScoreBadge score={client.avg_score} />
      </div>
      <div className="mt-4 grid grid-cols-4 gap-2">
        <Count label="Files" value={client.files.toLocaleString("en-US")} />
        <Count label="Studio" value={client.projects} />
        <Count label="Campaigns" value={client.campaigns} />
        <Count label="Decisions" value={client.decisions} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/[0.06] pt-3 text-[12px] text-gray-400">
        <Swatches colors={client.colors.slice(0, 6)} />
        {client.ready > 0 && <span>{client.ready.toLocaleString("en-US")} ready (80+)</span>}
        {client.rights_flagged > 0 && <span className="text-amber-300">{client.rights_flagged} rights to check</span>}
        {client.active_campaigns > 0 && <span>{client.active_campaigns} running</span>}
        {client.limited_keys > 0 && (
          <span className="inline-flex items-center gap-1" title="API keys that can reach only this client's work">
            <Lock className="h-3 w-3" aria-hidden /> {client.limited_keys} {client.limited_keys === 1 ? "key" : "keys"}
          </span>
        )}
        <span className="ml-auto">{client.last_activity ? relativeTime(client.last_activity) : "No work yet"}</span>
      </div>
    </Link>
  );
}

export default function AgencyClientsPage() {
  const [clients, setClients] = useState<ClientCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ clients: ClientCard[] }>("/api/agency/clients")
      .then((data) => !cancelled && setClients(data.clients))
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!clients || !q) return clients;
    return clients.filter((c) => c.name.toLowerCase().includes(q) || (c.industry ?? "").toLowerCase().includes(q));
  }, [clients, query]);

  return (
    <Panel
      title="Clients and brands"
      description="Each client's library files, Remix Studio projects, Campaigns, Decision Layer runs and client links, in one place."
      actions={
        !creating && (
          <button type="button" onClick={() => setCreating(true)} className={primaryButtonClass}>
            New client
          </button>
        )
      }
    >
      {creating && <NewClientForm onCancel={() => setCreating(false)} />}
      {error && <Notice tone="error">{error}</Notice>}
      {!clients && !error && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-44 bg-white/10" />
          ))}
        </div>
      )}
      {clients && clients.length === 0 && !creating && (
        <EmptyState title="No clients yet">
          Add a client here, or name one when you import files. Clients in your folder names (for example Acme / Summer
          Launch / Reels) show up here on their own.
        </EmptyState>
      )}
      {clients && clients.length > 8 && (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a client"
          aria-label="Find a client"
          className={`${inputClass} mb-4 max-w-sm`}
        />
      )}
      {shown && shown.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 md:gap-4">
          {shown.map((client) => (
            <ClientTile key={client.id} client={client} />
          ))}
        </div>
      )}
      {shown && clients && clients.length > 0 && shown.length === 0 && <EmptyState title={`No client matches "${query}"`} />}
    </Panel>
  );
}
