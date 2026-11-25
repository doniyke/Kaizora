"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { postJson } from "@/lib/agency/client";
import { useAgency, type AgencyAccountView } from "../context";
import { inputClass, Notice, Panel, primaryButtonClass, secondaryButtonClass } from "../ui";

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
    <Panel title="Library settings">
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

        <div className={`rounded-2xl border border-white/10 p-4 ${account.vault_mode ? "opacity-60" : ""}`}>
          {account.vault_mode && (
            <p className="mb-3 text-xs text-sky-200">
              <span aria-hidden>🔒 </span>Private Vault is on, so auto-list is off. Turn the vault off to use it.
            </p>
          )}
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 accent-red-500"
              checked={form.auto_list_enabled}
              disabled={account.vault_mode}
              onChange={(e) => setForm({ ...form, auto_list_enabled: e.target.checked })}
            />
            <span>
              <span className="text-sm text-white">Auto-list high-scoring assets on the marketplace</span>
              <span className="mt-1 block text-xs text-gray-400">
                The Commerce Intake Agent writes the title, description and price, and the listing goes through
                moderation like any upload. Assets with usage-rights flags, unresolved audit problems or likely
                duplicates are never auto-listed — they wait for you. Turning it on also lists the files already in
                your library that qualify.
              </span>
            </span>
          </label>
          <label className="mt-4 block text-xs text-gray-400">
            List assets scoring at least <span className="text-white">{form.auto_list_threshold}</span>/100
            <input
              type="range"
              min={50}
              max={100}
              step={1}
              value={form.auto_list_threshold}
              disabled={!form.auto_list_enabled || account.vault_mode}
              onChange={(e) => setForm({ ...form, auto_list_threshold: Number(e.target.value) })}
              className="mt-2 w-full accent-red-500 disabled:opacity-40"
            />
          </label>
        </div>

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
            reported as notes; they never hold a file back from listing.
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

function VaultSettings() {
  const { account, setAccount } = useAgency();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const toggle = async () => {
    const turningOn = !account.vault_mode;
    if (
      turningOn &&
      !window.confirm(
        "Turn on Private Vault?\n\nAuto-list turns off, and anything you've listed is taken off the marketplace. The listings are kept hidden, so you can bring them back later.",
      )
    ) {
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const result = await postJson<{ account: AgencyAccountView; unlisted?: number; warning?: string }>(
        "/api/agency/settings",
        { vault_mode: turningOn },
        "PATCH",
      );
      setAccount(result.account);
      const unlisted = result.unlisted ?? 0;
      setMessage(
        result.warning
          ? { tone: "error", text: result.warning }
          : {
              tone: "success",
              text: turningOn
                ? `Private Vault is on.${unlisted > 0 ? ` ${unlisted.toLocaleString("en-US")} ${unlisted === 1 ? "listing was" : "listings were"} taken off the marketplace.` : ""}`
                : "Private Vault is off. Nothing is listed until you turn auto-list on or list a file yourself.",
            },
      );
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div id="vault" className="scroll-mt-24">
      <Panel
        title={
          <span className="flex items-center gap-2">
            Private Vault
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] ${
                account.vault_mode ? "border-sky-400/50 text-sky-100" : "border-white/15 text-gray-400"
              }`}
            >
              {account.vault_mode ? "On" : "Off"}
            </span>
          </span>
        }
        description="For confidential client work: evaluate and manage the whole library without anything appearing on the marketplace."
      >
        <ul className="space-y-2 text-sm text-gray-300">
          <li className="flex gap-2">
            <span className="text-sky-300" aria-hidden>✓</span>
            Nothing on this account is listed, by the agents or by hand. Anything listed now comes off.
          </li>
          <li className="flex gap-2">
            <span className="text-sky-300" aria-hidden>✓</span>
            Files are still tagged, scored and audited around the clock.
          </li>
          <li className="flex gap-2">
            <span className="text-sky-300" aria-hidden>✓</span>
            Audio and video are scored by one AI provider (your own model if you&apos;ve connected one, otherwise
            KAIZORA&apos;s) rather than also going to the specialist audio tools.
          </li>
          <li className="flex gap-2">
            <span className="text-sky-300" aria-hidden>✓</span>
            Share selected files with clients through private links instead.
          </li>
        </ul>
        <p className="mt-3 text-xs text-gray-500">
          Only some files are confidential? Leave the vault off and mark those files (or a whole import) private instead.
        </p>
        {message && (
          <div className="mt-3">
            <Notice tone={message.tone}>{message.text}</Notice>
          </div>
        )}
        <button
          type="button"
          className={`${account.vault_mode ? secondaryButtonClass : primaryButtonClass} mt-4`}
          disabled={busy}
          onClick={toggle}
        >
          {busy ? "Saving…" : account.vault_mode ? "Turn off Private Vault" : "Turn on Private Vault"}
        </button>
      </Panel>
    </div>
  );
}

export default function AgencySettingsPage() {
  const { account } = useAgency();
  return (
    <div className="space-y-4 lg:space-y-6">
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <VaultSettings />
        {/* Remounts when the vault changes auto-list underneath it. */}
        <AccountSettings key={String(account.vault_mode)} />
      </div>
      <Notice>
        Your own AI model, MCP keys and the command line are in{" "}
        <Link href="/agency/connections" className="text-red-300 hover:text-red-200">
          Connections
        </Link>
        .
      </Notice>
    </div>
  );
}
