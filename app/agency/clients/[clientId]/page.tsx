"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { BrainCircuit, Clapperboard, FileImage, Link2, Lock, Megaphone } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { CAMPAIGN_STATUS, formatUsd, type CampaignStatus } from "@/lib/campaigns/catalog";
import { EmptyState, Notice, Panel, primaryButtonClass, relativeTime, ScoreBadge, secondaryButtonClass, StatTile, compactNumber } from "../../ui";
import { AddExisting } from "../AddExisting";
import { BrandKitEditor, type ClientProfile } from "../BrandKitEditor";
import { ClientMark, Swatches, websiteHost } from "../shared";
import { StepsEditor } from "../../approvals/StepsEditor";
import { CreativeTests } from "./CreativeTests";
import { Localize } from "./Localize";

interface Workspace {
  client: ClientProfile & { created_at: string; updated_at: string };
  campaign: string | null;
  campaigns: Array<{ name: string; files: number; projects: number; campaigns: number }>;
  totals: {
    files: number;
    scored: number;
    avg_score: number | null;
    ready: number;
    close: number;
    not_yet: number;
    unscored: number;
    rights_flagged: number;
    health_flagged: number;
    listed: number;
    private_files: number;
    projects: number;
    decisions: number;
    links: number;
    campaigns: number;
    active_campaigns: number;
  };
  files: Array<{ id: string; title: string | null; file_name: string | null; modality: string; score: number | null; thumbnail_url: string | null; campaign_name: string | null; usage_rights_flags: string[]; is_private: boolean }>;
  files_total: number;
  projects: Array<{ id: string; title: string; campaign_name: string | null; updated_at: string; versions: number; latest: { media_type: string; preview_url: string | null } | null }>;
  campaigns_run: Array<{ id: string; name: string; status: CampaignStatus; budget_cents: number; due_date: string | null; updated_at: string }>;
  decisions: Array<{ id: string; media_type: string; content_name: string; decision: string | null; readiness_score: number | null; top_pain_point: string | null; created_at: string }>;
  links: Array<{ id: string; name: string; updated_at: string; items: number; active_links: number; protected_links: number; views: number }>;
  limited_keys: number;
}

type PickerKind = "files" | "projects" | "decisions" | "links";

const enc = encodeURIComponent;

const DECISION_LABEL: Record<string, string> = { yes: "Ready", "not-yet": "Not yet", no: "No" };

function Section({ icon, title, description, actions, children }: { icon: ReactNode; title: string; description?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.06] text-gray-300" aria-hidden>
            {icon}
          </span>
          {title}
        </span>
      }
      description={description}
      actions={actions}
    >
      {children}
    </Panel>
  );
}

function TakeOut({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="text-[12px] text-gray-400 hover:text-white" title="Removes it from this client. Nothing is deleted.">
      Remove
    </button>
  );
}

/** Ready / close / not yet / not scored, to scale. */
function ScoreBands({ totals }: { totals: Workspace["totals"] }) {
  const bands = [
    { label: "Ready (80+)", value: totals.ready, className: "bg-emerald-400" },
    { label: "Close (60–79)", value: totals.close, className: "bg-amber-400" },
    { label: "Not yet (under 60)", value: totals.not_yet, className: "bg-gray-500" },
    { label: "Not scored yet", value: totals.unscored, className: "bg-white/10" },
  ];
  const total = Math.max(1, totals.files);
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-white/[0.06]" role="img" aria-label={bands.map((b) => `${b.label}: ${b.value}`).join(", ")}>
        {bands.map((b) => (b.value > 0 ? <span key={b.label} className={b.className} style={{ width: `${(b.value / total) * 100}%` }} /> : null))}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-[12px] md:grid-cols-4">
        {bands.map((b) => (
          <div key={b.label} className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${b.className}`} aria-hidden />
            <dt className="text-gray-400">{b.label}</dt>
            <dd className="ml-auto text-white">{b.value.toLocaleString("en-US")}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ClientWorkspace() {
  const { clientId } = useParams<{ clientId: string }>();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const campaign = searchParams.get("campaign");
  const [data, setData] = useState<Workspace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(searchParams.get("kit") === "1");
  const [picker, setPicker] = useState<PickerKind | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [starting, setStarting] = useState<null | "project" | "link">(null);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<Workspace>(`/api/agency/clients/${clientId}${campaign ? `?campaign=${enc(campaign)}` : ""}`)
      .then((workspace) => {
        if (cancelled) return;
        setData(workspace);
        setError(null);
      })
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [clientId, campaign, version]);

  const setCampaign = (name: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("kit");
    if (name) params.set("campaign", name);
    else params.delete("campaign");
    const query = params.toString();
    router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
  };

  const takeOut = async (kind: "projects" | "decisions" | "links", id: string) => {
    try {
      await postJson(`/api/agency/clients/${clientId}/items`, { kind, ids: [id] }, "DELETE");
      setNotice({ tone: "success", text: "Removed from this client. Nothing was deleted." });
      refresh();
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    }
  };

  const startProject = async () => {
    setStarting("project");
    try {
      const { project } = await postJson<{ project: { id: string } }>(`/api/agency/clients/${clientId}/projects`, campaign ? { campaign } : {});
      router.push(`/remix/studio/${project.id}`);
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
      setStarting(null);
    }
  };

  const startLink = async () => {
    setStarting("link");
    try {
      const { collection } = await postJson<{ collection: { id: string } }>(`/api/agency/clients/${clientId}/links`, {});
      router.push(`/agency/collections/${collection.id}`);
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
      setStarting(null);
    }
  };

  if (error && !data) {
    return (
      <div className="space-y-4">
        <Link href="/agency/clients" className="text-[13px] text-gray-400 hover:text-white">
          ← All clients
        </Link>
        <Notice tone="error">{error}</Notice>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32 w-full bg-white/10" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 bg-white/10" />
          ))}
        </div>
        <Skeleton className="h-64 w-full bg-white/10" />
      </div>
    );
  }

  const { client, totals } = data;
  const name = client.name;
  const host = websiteHost(client.website);
  const campaignQuery = campaign ? `&campaign=${enc(campaign)}` : "";

  return (
    <div className="space-y-4 md:space-y-6">
      <Link href="/agency/clients" className="inline-block text-[13px] text-gray-400 hover:text-white">
        ← All clients
      </Link>

      {/* The client */}
      <section className="rounded-2xl border border-white/[0.06] bg-[#121214] p-4 md:p-6">
        <div className="flex flex-wrap items-start gap-4">
          <ClientMark name={name} logoUrl={client.logo_url} color={client.colors[0]} size={64} />
          <div className="min-w-0 flex-1">
            <p className="text-[12px] uppercase tracking-[0.2em] text-gray-400">Client workspace</p>
            <h2 className="mt-1 truncate text-2xl font-semibold text-white md:text-3xl">{name}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-gray-400">
              {client.industry && <span>{client.industry}</span>}
              {host && (
                <a href={client.website!} target="_blank" rel="noopener noreferrer" className="hover:text-white">
                  {host}
                </a>
              )}
              <Swatches colors={client.colors} />
              {client.fonts.length > 0 && <span>{client.fonts.join(" · ")}</span>}
              {data.limited_keys > 0 && (
                <Link href="/connections#api" className="inline-flex items-center gap-1 hover:text-white" title="API keys that reach only this client's work">
                  <Lock className="h-3.5 w-3.5" aria-hidden /> {data.limited_keys} API {data.limited_keys === 1 ? "key" : "keys"} limited to {name}
                </Link>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={startProject} disabled={starting !== null} className={primaryButtonClass}>
              {starting === "project" ? "Opening the studio…" : "New Studio project"}
            </button>
            <Link href={`/agency/import?client=${enc(name)}${campaignQuery}`} className={secondaryButtonClass}>
              Import files
            </Link>
            <Link href={`/campaigns/new?brand=${client.id}${campaign ? `&name=${enc(campaign)}` : ""}`} className={secondaryButtonClass}>
              New campaign
            </Link>
            <button type="button" onClick={() => setEditing((v) => !v)} className={secondaryButtonClass} aria-expanded={editing}>
              {editing ? "Close brand kit" : "Brand kit"}
            </button>
          </div>
        </div>
        {!editing && !client.guidelines && client.colors.length === 0 && !client.logo_url && (
          <p className="mt-4 rounded-xl border border-white/[0.06] bg-white/[0.03] px-3 py-2 text-[13px] text-gray-300">
            Add {name}&apos;s brand kit (logo, colors, fonts and guidelines) and the Remix Studio agent and the Campaigns brief agent
            keep the work on brand.{" "}
            <button type="button" onClick={() => setEditing(true)} className="text-white underline underline-offset-2">
              Add the brand kit
            </button>
          </p>
        )}
      </section>

      {editing && (
        <Panel title="Brand kit" description={`What the agents follow on ${name}'s work.`}>
          <BrandKitEditor client={client} limitedKeys={data.limited_keys} onSaved={refresh} onClose={() => setEditing(false)} />
        </Panel>
      )}

      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}

      {/* Campaigns of this client: one view of each */}
      {data.campaigns.length > 0 && (
        <nav className="flex items-center gap-2 overflow-x-auto pb-1" aria-label={`${name}'s campaigns`}>
          <span className="shrink-0 text-[12px] uppercase tracking-wider text-gray-400">Show</span>
          {[{ name: null as string | null, label: "All work" }, ...data.campaigns.map((c) => ({ name: c.name as string | null, label: c.name }))].map((chip) => {
            const active = (chip.name ?? null) === (campaign ?? null);
            return (
              <button
                key={chip.label}
                type="button"
                onClick={() => setCampaign(chip.name)}
                aria-pressed={active}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-[13px] transition-colors ${
                  active ? "border-rose-500 bg-rose-500/15 text-white" : "border-white/10 text-gray-300 hover:border-white/30"
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </nav>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
        <StatTile label="Library files" value={compactNumber(totals.files)} note={`${compactNumber(totals.ready)} ready · ${compactNumber(totals.rights_flagged)} with rights to check`} />
        <StatTile label="Average readiness" value={totals.avg_score != null ? `${totals.avg_score}/100` : "—"} note={`${compactNumber(totals.scored)} scored by the Decision Layer`} />
        <StatTile label="Studio projects" value={compactNumber(totals.projects)} note={`${compactNumber(totals.decisions)} Decision Layer runs filed`} />
        <StatTile label="Campaigns" value={compactNumber(totals.campaigns)} note={`${totals.active_campaigns} running · ${compactNumber(totals.links)} client links`} />
      </div>
      {campaign && <p className="text-[12px] text-gray-400">The totals cover all of {name}. The lists below show the {campaign} campaign.</p>}

      <Section
        icon={<FileImage className="h-4 w-4" />}
        title="Library files"
        description={campaign ? `${data.files_total.toLocaleString("en-US")} files in ${campaign}` : `${data.files_total.toLocaleString("en-US")} files`}
        actions={
          <>
            <button type="button" onClick={() => setPicker("files")} className={secondaryButtonClass}>
              Add files
            </button>
            <Link href={`/agency/library?client=${enc(name)}${campaignQuery}`} className={secondaryButtonClass}>
              Open in library
            </Link>
          </>
        }
      >
        {data.files.length === 0 ? (
          <EmptyState title="No files for this client yet">
            Press Add files to bring in files from your library, or Import new ones for {name}.
          </EmptyState>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {data.files.map((file) => (
              <Link
                key={file.id}
                href={`/agency/library?client=${enc(name)}&asset=${file.id}`}
                className="group overflow-hidden rounded-xl border border-white/[0.06] bg-[#0d0d0f] transition-colors hover:border-white/20"
              >
                <div className="flex aspect-square items-center justify-center bg-white/[0.03]">
                  {file.thumbnail_url ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL
                    <img src={file.thumbnail_url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="text-[12px] uppercase tracking-wider text-gray-500">{file.modality}</span>
                  )}
                </div>
                <div className="space-y-1 p-2">
                  <p className="truncate text-[12px] text-white">{file.title || file.file_name}</p>
                  <div className="flex items-center gap-1.5">
                    <ScoreBadge score={file.score} />
                    {file.usage_rights_flags.length > 0 && <span className="text-[11px] text-amber-300">Rights</span>}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </Section>

      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <Section
          icon={<Clapperboard className="h-4 w-4" />}
          title="Remix Studio projects"
          description="Made on brand: the Studio agent follows this client's brand kit."
          actions={
            <button type="button" onClick={() => setPicker("projects")} className={secondaryButtonClass}>
              Add projects
            </button>
          }
        >
          {data.projects.length === 0 ? (
            <EmptyState title="No Studio projects yet">Start one with New Studio project, or Add projects you already made.</EmptyState>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {data.projects.map((project) => (
                <li key={project.id} className="flex items-center gap-3 py-2.5">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/[0.04]">
                    {project.latest?.preview_url && project.latest.media_type === "image" ? (
                      // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL
                      <img src={project.latest.preview_url} alt="" className="h-full w-full object-cover" />
                    ) : project.latest?.preview_url && project.latest.media_type === "video" ? (
                      <video src={project.latest.preview_url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                    ) : (
                      <Clapperboard className="h-4 w-4 text-gray-500" aria-hidden />
                    )}
                  </span>
                  <Link href={`/remix/studio/${project.id}`} className="min-w-0 flex-1 hover:text-white">
                    <span className="block truncate text-[13px] text-white">{project.title}</span>
                    <span className="block text-[12px] text-gray-400">
                      {[project.campaign_name, `${project.versions} ${project.versions === 1 ? "result" : "results"}`, relativeTime(project.updated_at)].filter(Boolean).join(" · ")}
                    </span>
                  </Link>
                  {project.versions > 1 && (
                    <Link href={`/remix/sequence?project=${project.id}`} className="text-[12px] text-gray-400 hover:text-white" title="Join this project's videos into one longer video">
                      Join clips
                    </Link>
                  )}
                  <TakeOut onClick={() => takeOut("projects", project.id)} />
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section
          icon={<Megaphone className="h-4 w-4" />}
          title="Campaigns"
          description="Briefs, creators, approvals and payouts. Approved deliveries are filed in this client's library."
          actions={
            <Link href={`/campaigns/new?brand=${client.id}${campaign ? `&name=${enc(campaign)}` : ""}`} className={secondaryButtonClass}>
              New campaign
            </Link>
          }
        >
          {data.campaigns_run.length === 0 ? (
            <EmptyState title={campaign ? `No campaign called ${campaign} in Campaigns` : "No campaigns yet"}>
              Run one and the brief agent writes it in {name}&apos;s voice.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {data.campaigns_run.map((row) => (
                <li key={row.id}>
                  <Link href={`/campaigns/${row.id}`} className="flex items-center gap-3 py-2.5 hover:text-white">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-white">{row.name}</span>
                      <span className="block text-[12px] text-gray-400">
                        {formatUsd(row.budget_cents)}
                        {row.due_date ? ` · due ${new Date(`${row.due_date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 rounded-full border border-white/10 px-2 py-0.5 text-[12px] text-gray-300">{CAMPAIGN_STATUS[row.status]?.label ?? row.status}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section
          icon={<BrainCircuit className="h-4 w-4" />}
          title="Decision Layer"
          description="Scores on this client's library files, and Decision Layer runs filed here."
          actions={
            <>
              <button type="button" onClick={() => setPicker("decisions")} className={secondaryButtonClass}>
                Add a run
              </button>
              <Link href={`/decision-layer?client=${client.id}`} className={secondaryButtonClass} title="Charged to the workspace, filed here, and checked against the brand kit">
                Run the Decision Layer
              </Link>
            </>
          }
        >
          <ScoreBands totals={totals} />
          {totals.rights_flagged + totals.health_flagged > 0 && (
            <p className="mt-3 text-[12px] text-amber-300">
              {totals.rights_flagged > 0 && `${totals.rights_flagged} files have usage rights to check. `}
              {totals.health_flagged > 0 && `${totals.health_flagged} files need attention from the audit.`}{" "}
              <Link href={`/agency/library?client=${enc(name)}&rights=any`} className="underline underline-offset-2">
                Review them
              </Link>
            </p>
          )}
          <div className="mt-4">
            {data.decisions.length === 0 ? (
              <p className="text-[13px] text-gray-400">No Decision Layer runs for this client yet. Run one from here, or Add a run you made before.</p>
            ) : (
              <ul className="divide-y divide-white/[0.06]">
                {data.decisions.map((run) => (
                  <li key={run.id} className="flex items-center gap-3 py-2.5">
                    <Link href={`/decision-layer/history/${run.id}`} className="min-w-0 flex-1 hover:text-white">
                      <span className="block truncate text-[13px] text-white">{run.content_name}</span>
                      <span className="block truncate text-[12px] text-gray-400">
                        {[run.media_type, run.decision ? DECISION_LABEL[run.decision] ?? run.decision : null, relativeTime(run.created_at)].filter(Boolean).join(" · ")}
                      </span>
                    </Link>
                    <ScoreBadge score={run.readiness_score} />
                    <TakeOut onClick={() => takeOut("decisions", run.id)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Section>

        <Section
          icon={<Link2 className="h-4 w-4" />}
          title="Client links"
          description="Private review links for the client: password, expiry, downloads and a view log."
          actions={
            <>
              <button type="button" onClick={() => setPicker("links")} className={secondaryButtonClass}>
                Add links
              </button>
              <button type="button" onClick={startLink} disabled={starting !== null} className={secondaryButtonClass}>
                {starting === "link" ? "Creating…" : "New client link"}
              </button>
            </>
          }
        >
          {data.links.length === 0 ? (
            <EmptyState title="No client links yet">Put files in a collection and send {name} a private link. No account needed.</EmptyState>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {data.links.map((link) => (
                <li key={link.id} className="flex items-center gap-3 py-2.5">
                  <Link href={`/agency/collections/${link.id}`} className="min-w-0 flex-1 hover:text-white">
                    <span className="block truncate text-[13px] text-white">{link.name}</span>
                    <span className="block text-[12px] text-gray-400">
                      {link.items} files · {link.active_links} live {link.active_links === 1 ? "link" : "links"}
                      {link.active_links > 0 && ` (${link.protected_links} with a password)`} · {link.views} views
                    </span>
                  </Link>
                  <TakeOut onClick={() => takeOut("links", link.id)} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <Localize clientId={client.id} clientName={name} campaign={campaign} />
        <CreativeTests clientId={client.id} clientName={name} files={data.files} />
      </div>

      <Panel title="Approval steps" description={`How ${name}'s work is approved. Send files from the library: select them, then Send for approval.`}>
        <StepsEditor client={name} />
      </Panel>

      {picker && (
        <AddExisting
          clientId={client.id}
          clientName={name}
          kind={picker}
          campaign={campaign}
          onClose={() => setPicker(null)}
          onFiled={(count) => {
            setPicker(null);
            setNotice({ tone: "success", text: `${count} added to ${name}.` });
            refresh();
          }}
        />
      )}
    </div>
  );
}

export default function ClientWorkspacePage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full bg-white/10" />}>
      <ClientWorkspace />
    </Suspense>
  );
}
