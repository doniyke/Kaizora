"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, ROLES, type Role } from "@/lib/enterprise/teamRules";
import { useAgency } from "../context";
import { dangerButtonClass, EmptyState, inputClass, Notice, Panel, primaryButtonClass, relativeTime, secondaryButtonClass } from "../ui";

interface Member {
  id: string;
  user_id: string | null;
  email: string;
  role: Role;
  client_names: string[] | null;
  status: "invited" | "active";
  joined_via: "invite" | "sso";
  created_at: string;
  accepted_at: string | null;
  last_seen_at: string | null;
  expired: boolean;
}

interface Team {
  owner: { email: string | null };
  members: Member[];
  seats: { used: number; limit: number };
  me: { user_id: string; role: string };
}

function ClientPicker({ clients, value, onChange }: { clients: string[]; value: string[]; onChange: (next: string[]) => void }) {
  if (clients.length === 0) return <p className="text-[12px] text-gray-400">No clients yet: they get every client.</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {clients.map((name) => {
        const on = value.includes(name);
        return (
          <button
            key={name}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((c) => c !== name) : [...value, name])}
            className={`rounded-full border px-2.5 py-1 text-[12px] ${on ? "border-rose-500 bg-rose-500/15 text-white" : "border-white/10 text-gray-300 hover:border-white/30"}`}
          >
            {name}
          </button>
        );
      })}
    </div>
  );
}

function InviteForm({ clients, onSent }: { clients: string[]; onSent: (message: string) => void }) {
  const [emails, setEmails] = useState("");
  const [role, setRole] = useState<Role>("producer");
  const [limit, setLimit] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await postJson<{ invited: string[]; skipped: Array<{ email: string; reason: string }> }>("/api/agency/team", {
        email: emails,
        role,
        clients: limit ? chosen : null,
      });
      setEmails("");
      onSent(
        [
          result.invited.length ? `Invited ${result.invited.join(", ")}.` : "",
          ...result.skipped.map((s) => `${s.email}: ${s.reason}`),
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <label className="block text-[12px] text-gray-400">
        Email addresses (separate with commas)
        <input value={emails} onChange={(e) => setEmails(e.target.value)} className={`${inputClass} mt-1`} placeholder="ana@studio.com, ben@studio.com" required />
      </label>
      <fieldset>
        <legend className="text-[12px] text-gray-400">Role</legend>
        <div className="mt-2 grid gap-2 md:grid-cols-4">
          {ROLES.map((r) => (
            <label
              key={r}
              className={`cursor-pointer rounded-xl border p-3 text-[12px] ${role === r ? "border-rose-500 bg-rose-500/10" : "border-white/[0.08] hover:border-white/20"}`}
            >
              <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} className="sr-only" />
              <span className="block text-[13px] font-medium text-white">{ROLE_LABELS[r]}</span>
              <span className="mt-1 block text-gray-400">{ROLE_DESCRIPTIONS[r]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="space-y-2">
        <label className="flex items-center gap-2 text-[13px] text-gray-300">
          <input type="checkbox" className="h-4 w-4 accent-rose-500" checked={limit} onChange={(e) => setLimit(e.target.checked)} />
          Only some clients (freelancers, client-side teams)
        </label>
        {limit && <ClientPicker clients={clients} value={chosen} onChange={setChosen} />}
        {limit && <p className="text-[12px] text-gray-400">They see those clients&apos; workspaces, files and approvals only. The Remix Studio, Campaigns and account settings stay closed to them.</p>}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <button type="submit" disabled={busy || (limit && chosen.length === 0)} className={primaryButtonClass}>
        {busy ? "Sending…" : "Send invites"}
      </button>
    </form>
  );
}

function MemberRow({ member, clients, canManage, isMe, onChanged }: { member: Member; clients: string[]; canManage: boolean; isMe: boolean; onChanged: (message?: string) => void }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [role, setRole] = useState<Role>(member.role);
  const [chosen, setChosen] = useState<string[]>(member.client_names ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>, message?: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setEditing(false);
      onChanged(message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[13px] font-medium text-gray-200" aria-hidden>
          {member.email.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] text-white">
            {member.email}
            {isMe && <span className="text-gray-400"> (you)</span>}
          </span>
          <span className="block text-[12px] text-gray-400">
            {ROLE_LABELS[member.role]}
            {member.client_names ? ` · ${member.client_names.join(", ")}` : " · every client"}
            {member.status === "invited"
              ? member.expired
                ? " · invite expired"
                : " · invited"
              : ` · ${member.joined_via === "sso" ? "joined with SSO" : "joined"} ${relativeTime(member.accepted_at)} · last seen ${relativeTime(member.last_seen_at)}`}
          </span>
        </span>
        {canManage && !isMe && (
          <div className="flex flex-wrap gap-2">
            {member.status === "invited" && (
              <button type="button" disabled={busy} className={secondaryButtonClass} onClick={() => run(() => postJson(`/api/agency/team/${member.id}/resend`, {}), `Sent ${member.email} a new invite.`)}>
                Send again
              </button>
            )}
            <button type="button" disabled={busy} className={secondaryButtonClass} onClick={() => setEditing((v) => !v)}>
              {editing ? "Close" : "Change"}
            </button>
            <button
              type="button"
              disabled={busy}
              className={dangerButtonClass}
              onClick={() => {
                if (window.confirm(`Remove ${member.email}? Their access ends straight away.`)) run(() => agencyFetch(`/api/agency/team/${member.id}`, { method: "DELETE" }), `${member.email} was removed.`);
              }}
            >
              {member.status === "invited" ? "Cancel invite" : "Remove"}
            </button>
          </div>
        )}
        {isMe && (
          <button
            type="button"
            disabled={busy}
            className={secondaryButtonClass}
            onClick={() => {
              if (window.confirm("Leave this workspace? You'll need a new invite to come back.")) {
                run(() => agencyFetch(`/api/agency/team/${member.id}`, { method: "DELETE" })).then(() => router.push("/"));
              }
            }}
          >
            Leave
          </button>
        )}
      </div>
      {editing && (
        <div className="mt-3 space-y-3 rounded-xl border border-white/[0.08] bg-[#0d0d0f] p-3">
          <div className="flex flex-wrap gap-2">
            {ROLES.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={role === r}
                onClick={() => setRole(r)}
                className={`rounded-full border px-3 py-1 text-[12px] ${role === r ? "border-rose-500 bg-rose-500/15 text-white" : "border-white/10 text-gray-300"}`}
              >
                {ROLE_LABELS[r]}
              </button>
            ))}
          </div>
          <div>
            <p className="mb-1.5 text-[12px] text-gray-400">Clients (none chosen: every client)</p>
            <ClientPicker clients={clients} value={chosen} onChange={setChosen} />
          </div>
          <button
            type="button"
            disabled={busy}
            className={primaryButtonClass}
            onClick={() => run(() => postJson(`/api/agency/team/${member.id}`, { role, clients: chosen.length ? chosen : null }, "PATCH"), `${member.email} updated.`)}
          >
            Save
          </button>
        </div>
      )}
      {error && (
        <div className="mt-2">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </li>
  );
}

export default function TeamPage() {
  const { actor } = useAgency();
  const [team, setTeam] = useState<Team | null>(null);
  const [clients, setClients] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback((message?: string) => {
    if (message) setNotice(message);
    setVersion((v) => v + 1);
  }, []);
  const canManage = actor.role === "owner" || actor.role === "admin";

  useEffect(() => {
    let cancelled = false;
    agencyFetch<Team>("/api/agency/team")
      .then((data) => !cancelled && setTeam(data))
      .catch((err: Error) => !cancelled && setError(err.message));
    agencyFetch<{ clients: Array<{ name: string }> }>("/api/agency/clients")
      .then((data) => !cancelled && setClients(data.clients.map((c) => c.name)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [version]);

  if (error && !team) return <Notice tone="error">{error}</Notice>;
  if (!team) return <Skeleton className="h-64 w-full bg-white/10" />;
  const active = team.members.filter((m) => m.status === "active");
  const invited = team.members.filter((m) => m.status === "invited");

  return (
    <div className="space-y-4 md:space-y-6">
      {notice && <Notice tone="success">{notice}</Notice>}
      <Panel
        title="Team"
        description={`${team.seats.used} of ${team.seats.limit} seats used. Everyone signs in with their own account; what they can do depends on their role.`}
      >
        <ul className="divide-y divide-white/[0.06]">
          <li className="flex items-center gap-3 py-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-rose-500/15 text-[13px] font-medium text-rose-100" aria-hidden>
              {(team.owner.email ?? "O").slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] text-white">
                {team.owner.email ?? "Account owner"}
                {actor.role === "owner" && <span className="text-gray-400"> (you)</span>}
              </span>
              <span className="block text-[12px] text-gray-400">Owner · everything, always</span>
            </span>
          </li>
          {active.map((member) => (
            <MemberRow key={member.id} member={member} clients={clients} canManage={canManage} isMe={member.user_id === actor.user_id} onChanged={refresh} />
          ))}
        </ul>
        {active.length === 0 && <p className="mt-2 text-[13px] text-gray-400">No teammates yet.</p>}
      </Panel>

      {invited.length > 0 && (
        <Panel title="Invites" description="Each invite works for 14 days, for the invited address only.">
          <ul className="divide-y divide-white/[0.06]">
            {invited.map((member) => (
              <MemberRow key={member.id} member={member} clients={clients} canManage={canManage} isMe={false} onChanged={refresh} />
            ))}
          </ul>
        </Panel>
      )}

      {canManage ? (
        <Panel title="Invite people" description="They get an email with a link that works only for their address.">
          <InviteForm clients={clients} onSent={(message) => refresh(message)} />
        </Panel>
      ) : (
        <EmptyState title="Only admins invite people">Ask the owner or an admin to add someone.</EmptyState>
      )}
    </div>
  );
}
