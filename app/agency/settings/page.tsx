"use client";

import { useEffect, useState, type FormEvent } from "react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { useAgency, type AgencyAccountView } from "../context";
import {
  dangerButtonClass,
  inputClass,
  Notice,
  Panel,
  primaryButtonClass,
  relativeTime,
  secondaryButtonClass,
} from "../ui";

type Provider = "gemini" | "openai" | "anthropic" | "azure_openai" | "openai_compatible";

interface ModelState {
  connection: {
    provider: Provider;
    model: string;
    base_url: string | null;
    enabled: boolean;
    key_hint: string;
    last_verified_at: string | null;
    last_error: string | null;
  } | null;
  providers: Record<Provider, { label: string; modelPlaceholder: string; needsBaseUrl: boolean }>;
}

interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  /** Clients the key is limited to; null or missing: every client. */
  client_names?: string[] | null;
  last_used_at: string | null;
  created_at: string;
}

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

function ModelSettings() {
  const [state, setState] = useState<ModelState | null>(null);
  const [form, setForm] = useState({ provider: "openai" as Provider, model: "", base_url: "", api_key: "" });
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);
  const load = () => setVersion((v) => v + 1);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<ModelState>("/api/agency/model")
      .then((data) => {
        if (cancelled) return;
        setState(data);
        if (data.connection) {
          setForm({
            provider: data.connection.provider,
            model: data.connection.model,
            base_url: data.connection.base_url ?? "",
            api_key: "",
          });
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setMessage({ tone: "error", text: err.message });
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      await postJson("/api/agency/model", form, "PUT");
      setMessage({ tone: "success", text: "Connected and tested. New analysis runs on your model from now on." });
      setForm((current) => ({ ...current, api_key: "" }));
      load();
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const disconnect = async () => {
    if (!window.confirm("Stop using your own model and go back to KAIZORA's default models?")) return;
    try {
      await agencyFetch("/api/agency/model", { method: "DELETE" });
      setForm({ provider: "openai", model: "", base_url: "", api_key: "" });
      setMessage({ tone: "success", text: "Back on KAIZORA's default models." });
      load();
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    }
  };

  const provider = state?.providers[form.provider];

  return (
    <Panel
      title="Your own AI model"
      description="By default KAIZORA uses its own models. Connect your own frontier model and your library's tagging, rights checks, scoring and listing copy run through it — on your key, under your agreement with the provider."
    >
      {!state ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : (
        <div className="space-y-4">
          <Notice>
            {state.connection ? (
              <>
                Using <span className="text-white">{state.providers[state.connection.provider]?.label}</span> ·{" "}
                <span className="text-white">{state.connection.model}</span> (key {state.connection.key_hint}), last
                tested {relativeTime(state.connection.last_verified_at)}.
              </>
            ) : (
<>Using KAIZORA&apos;s default models.</>
            )}
          </Notice>

          <form onSubmit={save} className="grid gap-3 md:grid-cols-2">
            <label className="text-xs text-gray-400">
              Provider
              <select
                className={`${inputClass} mt-1`}
                value={form.provider}
                onChange={(e) => setForm({ ...form, provider: e.target.value as Provider })}
              >
                {Object.entries(state.providers).map(([key, value]) => (
                  <option key={key} value={key}>
                    {value.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-gray-400">
              Model ID {form.provider === "azure_openai" && "(deployment name)"}
              <input
                required
                className={`${inputClass} mt-1`}
                placeholder={provider?.modelPlaceholder}
                value={form.model}
                onChange={(e) => setForm({ ...form, model: e.target.value })}
              />
            </label>
            {provider?.needsBaseUrl && (
              <label className="text-xs text-gray-400 md:col-span-2">
                Endpoint URL
                <input
                  required
                  className={`${inputClass} mt-1`}
                  placeholder={form.provider === "azure_openai" ? "https://your-resource.openai.azure.com" : "https://gateway.example.com/v1"}
                  value={form.base_url}
                  onChange={(e) => setForm({ ...form, base_url: e.target.value })}
                />
              </label>
            )}
            <label className="text-xs text-gray-400 md:col-span-2">
              API key {state.connection && "(leave empty to keep the saved key)"}
              <input
                type="password"
                autoComplete="new-password"
                required={!state.connection}
                className={`${inputClass} mt-1`}
                value={form.api_key}
                onChange={(e) => setForm({ ...form, api_key: e.target.value })}
              />
            </label>
            <p className="text-xs text-gray-500 md:col-span-2">
              The key is encrypted before it is stored and is never shown again. We make one small test call before
              saving. Audio is sent only to models that accept it (Gemini); others work from frames, file names and
              technical facts.
            </p>
            {message && (
              <div className="md:col-span-2">
                <Notice tone={message.tone}>{message.text}</Notice>
              </div>
            )}
            <div className="flex flex-wrap gap-2 md:col-span-2">
              <button type="submit" className={primaryButtonClass} disabled={saving}>
                {saving ? "Testing…" : state.connection ? "Save and test" : "Connect and test"}
              </button>
              {state.connection && (
                <button type="button" className={dangerButtonClass} onClick={disconnect}>
                  Use KAIZORA&apos;s default
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </Panel>
  );
}

function McpSettings() {
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [scopes, setScopes] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string[]>(["library:read", "decision:run"]);
  const [clients, setClients] = useState<string[]>([]);
  const [chosenClients, setChosenClients] = useState<string[]>([]);
  const [secret, setSecret] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const endpoint = typeof window !== "undefined" ? `${window.location.origin}/api/mcp` : "/api/mcp";

  const [version, setVersion] = useState(0);
  const load = () => setVersion((v) => v + 1);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ keys: ApiKeyRow[]; scopes: Record<string, string>; clients?: string[] }>("/api/agency/api-keys")
      .then((data) => {
        if (cancelled) return;
        setKeys(data.keys);
        setScopes(data.scopes);
        setClients(data.clients ?? []);
      })
      .catch((err: Error) => {
        if (!cancelled) setMessage(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setMessage(null);
    try {
      const data = await postJson<{ secret: string }>("/api/agency/api-keys", {
        name: name || "MCP key",
        scopes: chosen,
        ...(chosenClients.length ? { clients: chosenClients } : {}),
      });
      setSecret(data.secret);
      setName("");
      setChosenClients([]);
      load();
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  const revoke = async (key: ApiKeyRow) => {
    if (!window.confirm(`Revoke "${key.name}"? Anything using it stops working immediately.`)) return;
    try {
      await agencyFetch(`/api/agency/api-keys?id=${key.id}`, { method: "DELETE" });
      load();
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopied(null);
    }
  };

  const config = JSON.stringify(
    {
      mcpServers: {
        kaizora: {
          type: "http",
          url: endpoint,
          headers: { Authorization: `Bearer ${secret ?? "kz_live_…"}` },
        },
      },
    },
    null,
    2,
  );

  return (
    <Panel
      title="MCP access for your agents"
      description="Let your own AI agents (Claude, ChatGPT, Gemini or in-house) search the library, read audit reports, start imports, re-score and list assets over the Model Context Protocol."
    >
      <div className="space-y-4">
        <div>
          <p className="text-xs text-gray-400">Endpoint</p>
          <div className="mt-1 flex gap-2">
            <code className="flex-1 truncate rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-gray-200">{endpoint}</code>
            <button type="button" className={secondaryButtonClass} onClick={() => copy(endpoint, "endpoint")}>
              {copied === "endpoint" ? "Copied" : "Copy"}
            </button>
          </div>
        </div>

        {secret && (
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4">
            <p className="text-sm text-emerald-100">Your new key — copy it now, it won&apos;t be shown again.</p>
            <div className="mt-2 flex gap-2">
              <code className="flex-1 truncate rounded-xl bg-black/50 px-3 py-2 text-xs text-white">{secret}</code>
              <button type="button" className={secondaryButtonClass} onClick={() => copy(secret, "secret")}>
                {copied === "secret" ? "Copied" : "Copy"}
              </button>
            </div>
            <button type="button" className="mt-2 text-xs text-gray-400 underline" onClick={() => setSecret(null)}>
              I&apos;ve saved it
            </button>
          </div>
        )}

        <form onSubmit={create} className="space-y-3 rounded-2xl border border-white/10 p-4">
          <input className={inputClass} placeholder="Key name, e.g. Claude for the brand team" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-1 text-xs text-gray-400">What this key may do</legend>
            {Object.entries(scopes).map(([scope, description]) => (
              <label key={scope} className="flex items-start gap-2 text-xs text-gray-300">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-red-500"
                  checked={chosen.includes(scope)}
                  onChange={(e) =>
                    setChosen((current) => (e.target.checked ? [...current, scope] : current.filter((s) => s !== scope)))
                  }
                />
                <span>
                  <span className="text-white">{scope}</span> — {description}
                </span>
              </label>
            ))}
          </fieldset>
          {clients.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs text-gray-400">Limit to clients (optional)</legend>
              <p className="text-xs text-gray-500">
                Leave all unticked for every client. A limited key only reaches those clients&apos; files and Remix projects, and can&apos;t use account-wide tools (overview, audit report, imports, saved cast).
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {clients.map((client) => (
                  <label key={client} className="flex items-center gap-2 text-xs text-gray-300">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-red-500"
                      checked={chosenClients.includes(client)}
                      onChange={(e) =>
                        setChosenClients((current) => (e.target.checked ? [...current, client] : current.filter((c) => c !== client)))
                      }
                    />
                    <span className="text-white">{client}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <button type="submit" className={primaryButtonClass} disabled={chosen.length === 0}>
            Create key
          </button>
        </form>

        {message && <Notice tone="error">{message}</Notice>}

        {keys.length > 0 && (
          <ul className="divide-y divide-white/10 rounded-2xl border border-white/10">
            {keys.map((key) => (
              <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div>
                  <p className="text-sm text-white">
                    {key.name} <span className="text-xs text-gray-500">{key.key_prefix}…</span>
                  </p>
                  <p className="text-xs text-gray-500">
                    {key.scopes.join(", ")} · {key.client_names?.length ? `clients: ${key.client_names.join(", ")}` : "all clients"} · last used {relativeTime(key.last_used_at)}
                  </p>
                </div>
                <button type="button" className={dangerButtonClass} onClick={() => revoke(key)}>
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}

        <details className="text-xs text-gray-400">
          <summary className="cursor-pointer">Client configuration example</summary>
          <pre className="mt-2 overflow-x-auto rounded-xl bg-black/50 p-3 text-[11px] text-gray-200">{config}</pre>
          <button type="button" className={`${secondaryButtonClass} mt-2`} onClick={() => copy(config, "config")}>
            {copied === "config" ? "Copied" : "Copy configuration"}
          </button>
        </details>
      </div>
    </Panel>
  );
}

export default function AgencySettingsPage() {
  const { account } = useAgency();
  return (
    <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
      <div className="space-y-4 lg:space-y-6">
        <VaultSettings />
        {/* Remounts when the vault changes auto-list underneath it. */}
        <AccountSettings key={String(account.vault_mode)} />
        <div id="api" className="scroll-mt-24">
          <McpSettings />
        </div>
      </div>
      <ModelSettings />
    </div>
  );
}
