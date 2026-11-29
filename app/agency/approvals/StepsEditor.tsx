"use client";

import { useEffect, useState } from "react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { MAX_STEPS, type ApprovalStep, type StepRole } from "@/lib/enterprise/approvalRules";
import { inputClass, Notice, primaryButtonClass, secondaryButtonClass } from "../ui";

const ROLE_CHOICES: Array<{ role: StepRole; label: string }> = [
  { role: "admin", label: "Admins" },
  { role: "producer", label: "Producers" },
  { role: "reviewer", label: "Reviewers" },
];

/** The approval chain: the workspace's, or (with `client`) one client's own. */
export function StepsEditor({ client, onSaved }: { client?: string; onSaved?: () => void }) {
  const [steps, setSteps] = useState<ApprovalStep[] | null>(null);
  const [ownSteps, setOwnSteps] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    agencyFetch<{ steps: ApprovalStep[] | null; workspace?: ApprovalStep[] }>(`/api/agency/approvals/steps${client ? `?client=${encodeURIComponent(client)}` : ""}`)
      .then((data) => {
        setOwnSteps(Boolean(client && data.steps));
        setSteps(data.steps ?? data.workspace ?? []);
      })
      .catch((err: Error) => setNotice({ tone: "error", text: err.message }));
  }, [client]);

  if (!steps) return notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null;

  const update = (index: number, change: Partial<ApprovalStep>) => setSteps(steps.map((s, i) => (i === index ? { ...s, ...change } : s)));
  const move = (index: number, by: number) => {
    const next = [...steps];
    const [step] = next.splice(index, 1);
    next.splice(index + by, 0, step);
    setSteps(next);
  };
  const save = async (useWorkspace = false) => {
    setBusy(true);
    setNotice(null);
    try {
      await postJson("/api/agency/approvals/steps", { steps: useWorkspace ? null : steps, ...(client ? { client } : {}) }, "PUT");
      setNotice({ tone: "success", text: "Saved. New approvals follow these steps." });
      if (useWorkspace) setOwnSteps(false);
      onSaved?.();
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-gray-300">
        {client ? (ownSteps ? `${client} has its own steps.` : `${client} uses the workspace's steps. Change them here to give ${client} its own.`) : "The steps every approval goes through, in order. A client can have its own."}
      </p>
      <ol className="space-y-2">
        {steps.map((step, index) => (
          <li key={index} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] p-3">
            <span className="w-6 text-[13px] text-gray-400">{index + 1}.</span>
            <input value={step.name} onChange={(e) => update(index, { name: e.target.value })} className={`${inputClass} w-48`} aria-label={`Step ${index + 1} name`} maxLength={60} />
            <select
              value={step.kind}
              onChange={(e) => update(index, { kind: e.target.value as ApprovalStep["kind"], roles: e.target.value === "client" ? [] : step.roles.length ? step.roles : ["admin"] })}
              className={`${inputClass} w-44`}
              aria-label={`Step ${index + 1}: who`}
            >
              <option value="team">Your team decides</option>
              <option value="client">The client decides</option>
            </select>
            {step.kind === "team" &&
              ROLE_CHOICES.map(({ role, label }) => (
                <label key={role} className="flex items-center gap-1 text-[12px] text-gray-300">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-rose-500"
                    checked={step.roles.includes(role)}
                    onChange={(e) => update(index, { roles: e.target.checked ? [...step.roles, role] : step.roles.filter((r) => r !== role) })}
                  />
                  {label}
                </label>
              ))}
            {step.kind === "client" && <span className="text-[12px] text-gray-400">on a private review link</span>}
            <span className="ml-auto flex gap-1">
              <button type="button" disabled={index === 0} onClick={() => move(index, -1)} className="px-1.5 text-gray-400 hover:text-white disabled:opacity-30" aria-label="Move up">
                ↑
              </button>
              <button type="button" disabled={index === steps.length - 1} onClick={() => move(index, 1)} className="px-1.5 text-gray-400 hover:text-white disabled:opacity-30" aria-label="Move down">
                ↓
              </button>
              <button type="button" disabled={steps.length === 1} onClick={() => setSteps(steps.filter((_, i) => i !== index))} className="px-1.5 text-gray-400 hover:text-white disabled:opacity-30" aria-label="Remove step">
                ×
              </button>
            </span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        {steps.length < MAX_STEPS && (
          <button type="button" onClick={() => setSteps([...steps, { name: "", kind: "team", roles: ["admin"] }])} className={secondaryButtonClass}>
            Add a step
          </button>
        )}
        <button type="button" onClick={() => save()} disabled={busy} className={primaryButtonClass}>
          {busy ? "Saving…" : "Save steps"}
        </button>
        {client && ownSteps && (
          <button type="button" onClick={() => save(true)} disabled={busy} className={secondaryButtonClass}>
            Use the workspace&apos;s steps
          </button>
        )}
      </div>
      <p className="text-[12px] text-gray-400">The owner can decide any team step. Nobody else approves work they sent themselves.</p>
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
    </div>
  );
}
