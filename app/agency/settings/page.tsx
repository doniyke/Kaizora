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
  default: { fast: string; deep: string };
  providers: Record<Provider, { label: string; modelPlaceholder: string; needsBaseUrl: boolean }>;
}

interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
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
  });
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const { account: updated } = await postJson<{ account: AgencyAccountView }>("/api/agency/settings", form, "PATCH");
      setAccount(updated);
      setMessage({ tone: "success", text: "Saved." });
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
          Organisation name
          <input
            className={`${inputClass} mt-1`}
            value={form.organization_name}
            maxLength={160}
            onChange={(e) => setForm({ ...form, organization_name: e.target.value })}
          />
        </label>

        <div className="rounded-2xl border border-white/10 p-4">
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 accent-red-500"
              checked={form.auto_list_enabled}
              onChange={(e) => setForm({ ...form, auto_list_enabled: e.target.checked })}
            />
            <span>
              <span className="text-sm text-white">Auto-list high-scoring assets on the marketplace</span>
              <span className="mt-1 block text-xs text-gray-400">
                The Commerce Intake Agent writes the title, description and price, and the listing goes through
                moderation like any upload. Assets with usage-rights flags, unresolved audit problems or likely
                duplicates are never auto-listed — they wait for you.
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
              disabled={!form.auto_list_enabled}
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

        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        <button type="submit" className={primaryButtonClass} disabled={saving}>
          {saving ? "Saving…" : "Save settings"}
        </button>
      </form>
    </Panel>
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
    if (!window.confirm("Stop using your own model and go back to KAIZORA's default (Gemini)?")) return;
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
      description="By default KAIZORA uses Gemini. Connect your own frontier model and your library's tagging, rights checks, scoring and listing copy run through it — on your key, under your agreement with the provider."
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
              <>
                Using KAIZORA&apos;s default: <span className="text-white">{state.default.fast}</span> for tagging and{" "}
                <span className="text-white">{state.default.deep}</span> for decisions.
              </>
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
  const [secret, setSecret] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const endpoint = typeof window !== "undefined" ? `${window.location.origin}/api/mcp` : "/api/mcp";

  const [version, setVersion] = useState(0);
  const load = () => setVersion((v) => v + 1);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ keys: ApiKeyRow[]; scopes: Record<string, string> }>("/api/agency/api-keys")
      .then((data) => {
        if (cancelled) return;
        setKeys(data.keys);
        setScopes(data.scopes);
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
      const data = await postJson<{ secret: string }>("/api/agency/api-keys", { name: name || "MCP key", scopes: chosen });
      setSecret(data.secret);
      setName("");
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
                    {key.scopes.join(", ")} · last used {relativeTime(key.last_used_at)}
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
  return (
    <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
      <div className="space-y-4 lg:space-y-6">
        <AccountSettings />
        <McpSettings />
      </div>
      <ModelSettings />
    </div>
  );
}
