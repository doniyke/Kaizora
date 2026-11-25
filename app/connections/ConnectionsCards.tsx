"use client";

// The cards of MCP & CLI (/connections), every account's one place to connect its own tools to KAIZORA
// (Charles 2026-10-28: models and agents connected in one place; 2026-11-25: "Can't find the MCP and CLI
// connection"; 2026-11-26: "For the other platforms even regular users have access to MCP or CLI"):
// MCP keys and the command line for everyone (Remix Studio), plus the library permissions, client limits and
// own AI model for agency accounts. The page renders them only in the browser, after the sign-in check.

import { useEffect, useState, type FormEvent } from "react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import {
  dangerButtonClass,
  inputClass,
  Notice,
  Panel,
  primaryButtonClass,
  relativeTime,
  secondaryButtonClass,
} from "@/app/agency/ui";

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

export function ModelSettings() {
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
      description="By default KAIZORA uses its own models. Connect your own frontier model and your library's tagging, rights checks, scoring and listing copy, and your Campaigns agents, run through it — on your key, under your agreement with the provider."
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

export function McpSettings({ agency }: { agency: boolean }) {
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [scopes, setScopes] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  // Filled from the account's defaults once loaded (library scopes for agencies, remix:read for everyone else).
  const [chosen, setChosen] = useState<string[]>([]);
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
    agencyFetch<{ keys: ApiKeyRow[]; scopes: Record<string, string>; default_scopes?: string[]; clients?: string[] }>("/api/agency/api-keys")
      .then((data) => {
        if (cancelled) return;
        setKeys(data.keys);
        setScopes(data.scopes);
        setChosen((current) => (current.length ? current : (data.default_scopes ?? [])));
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
      description={
        agency
          ? "Let your own AI agents (Claude, ChatGPT, Gemini or in-house) work in KAIZORA over the Model Context Protocol: search and manage the library, and plan, make and fetch Remix Studio work. The command line below uses the same keys."
          : "Let your own AI agents (Claude, ChatGPT, Gemini or in-house) plan, make and fetch Remix Studio work over the Model Context Protocol. The command line below uses the same keys."
      }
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

/** One command with a Copy button. */
function CommandLine({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="mt-1 flex gap-2">
      <code className="flex-1 overflow-x-auto whitespace-nowrap rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-gray-200">{command}</code>
      <button type="button" className={secondaryButtonClass} onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function CliSettings({ agency }: { agency: boolean }) {
  // Rendered only in the browser, after the sign-in check (as McpSettings' endpoint).
  const origin = typeof window !== "undefined" ? window.location.origin : "https://kaizora.ai";
  const download = `${origin}/cli/kaizora.tgz`;
  // The CLI talks to kaizora.ai unless told otherwise (staging, a local server).
  const auth = origin === "https://kaizora.ai" ? "kaizora auth" : `kaizora auth --url ${origin}`;

  return (
    <Panel
      title="Command line (CLI)"
      description={`Run Remix Studio${agency ? " and search your library" : ""} from a terminal or a script, with one of your API keys. Needs Node 18 or newer, on Windows, macOS or Linux.`}
    >
      <ol className="space-y-4 text-sm text-gray-300">
        <li>
          <p>
            <span className="text-white">1. Install it</span>
          </p>
          <CommandLine command={`npm install -g ${download}`} />
          <p className="mt-2 text-xs text-gray-500">
            Also on npm as <code className="text-gray-300">kaizora</code> (<code className="text-gray-300">npm install -g kaizora</code>), or{" "}
            <a href="/cli/kaizora.tgz" download className="text-red-300 hover:text-red-200">
              download the package
            </a>
            .
          </p>
        </li>
        <li>
          <p>
            <span className="text-white">2. Connect it</span> with a key from MCP access above. Tick{" "}
            <code className="text-gray-300">remix:read</code> and <code className="text-gray-300">remix:write</code> for Remix
            Studio{agency ? (
              <>
                , <code className="text-gray-300">library:read</code> to search the library
              </>
            ) : null}
            .
          </p>
          <CommandLine command={auth} />
          <p className="mt-2 text-xs text-gray-500">
            It asks for the key without showing it, checks it, and saves it where only your user can read it.
          </p>
        </li>
        <li>
          <p>
            <span className="text-white">3. Use it</span>
          </p>
          <CommandLine command="kaizora remix projects" />
          <p className="mt-2 text-xs text-gray-500">
            <code className="text-gray-300">kaizora --help</code> lists every command. It always shows the price and asks
            before spending credits.
          </p>
        </li>
      </ol>
    </Panel>
  );
}
