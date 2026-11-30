"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { postJson } from "@/lib/agency/client";
import { useAgency, type AgencyAccountView } from "../context";
import { inputClass, Notice, Panel, primaryButtonClass } from "../ui";

const AUDIT_INTERVALS: Array<[number, string]> = [
  [6, "Every 6 hours"],
  [12, "Every 12 hours"],
  [24, "Every day"],
  [72, "Every 3 days"],
  [168, "Every week"],
];

function AccountSettings() {
  const { account, setAccount } = useAgency();
  const [form, setForm] = useState({
    organization_name: account.organization_name ?? "",
    auto_list_enabled: account.auto_list_enabled,
    auto_list_threshold: account.auto_list_threshold,
    audit_interval_hours: account.audit_interval_hours,
    min_resolution: account.min_resolution,
    loudness_target: account.loudness_target,
  });
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const result = await postJson<{ account: AgencyAccountView; queued_for_listing?: number; warning?: string }>(
        "/api/agency/settings",
        form,
        "PATCH",
      );
      setAccount(result.account);
      const queued = result.queued_for_listing ?? 0;
      setMessage(
        result.warning
          ? { tone: "error", text: result.warning }
          : {
              tone: "success",
              text:
                queued > 0
                  ? `Saved. ${queued.toLocaleString("en-US")} ${queued === 1 ? "file" : "files"} already in your library qualify and are being listed now.`
                  : "Saved.",
            },
      );
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel title="Workspace settings" description="Everything in your Enterprise workspace stays private to your team and the clients you share it with.">
      <form onSubmit={save} className="space-y-5">
        <label className="block text-xs text-gray-400">
          Organization name
          <input
            className={`${inputClass} mt-1`}
            value={form.organization_name}
            maxLength={160}
            onChange={(e) => setForm({ ...form, organization_name: e.target.value })}
          />
        </label>

        <label className="block text-xs text-gray-400">
          How often the audit agent re-checks each asset
          <select
            className={`${inputClass} mt-1`}
            value={form.audit_interval_hours}
            onChange={(e) => setForm({ ...form, audit_interval_hours: Number(e.target.value) })}
          >
            {AUDIT_INTERVALS.map(([hours, text]) => (
              <option key={hours} value={hours}>
                {text}
              </option>
            ))}
          </select>
        </label>

        <div className="rounded-2xl border border-white/10 p-4 bg-[#121214]">
          <p className="text-sm text-white">Delivery specs</p>
          <p className="mt-1 text-xs text-gray-400">
            The audit agent checks every file against these, and against what its folder and file names say it&apos;s
            for: a 16:9 video in a &ldquo;Reels&rdquo; folder, or a 1080p still named &ldquo;4K&rdquo;. These are
            reported as notes.
          </p>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <label className="block text-xs text-gray-400">
              Minimum resolution
              <select
                className={`${inputClass} mt-1`}
                value={form.min_resolution}
                onChange={(e) => setForm({ ...form, min_resolution: e.target.value as typeof form.min_resolution })}
              >
                <option value="none">No minimum</option>
                <option value="hd">1080p (1920 px)</option>
                <option value="4k">4K (3840 px)</option>
              </select>
            </label>
            <label className="block text-xs text-gray-400">
              Audio loudness
              <select
                className={`${inputClass} mt-1`}
                value={form.loudness_target}
                onChange={(e) => setForm({ ...form, loudness_target: e.target.value as typeof form.loudness_target })}
              >
                <option value="social">Social and streaming (-14 LUFS)</option>
                <option value="broadcast">Broadcast, EBU R128 (-23 LUFS)</option>
                <option value="off">Don&apos;t check</option>
              </select>
            </label>
          </div>
        </div>

        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        <button type="submit" className={primaryButtonClass} disabled={saving}>
          {saving ? "Saving…" : "Save settings"}
        </button>
      </form>
    </Panel>
  );
}

export default function AgencySettingsPage() {
  return (
    <div className="space-y-4 lg:space-y-6">
      <div className="max-w-3xl">
        <AccountSettings />
      </div>
      <Notice>
        Your own AI model, MCP keys and the command line are in{" "}
        <Link href="/connections" className="text-red-300 hover:text-red-200">
          MCP &amp; CLI
        </Link>
        .
      </Notice>
    </div>
  );
}
