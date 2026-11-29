"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { MAX_PICKED_FILES, type PickedDriveFile } from "@/lib/agency/connectors/pickedFiles";
import { formatBytes } from "@/lib/agency/media";
import { inputClass, Notice, Panel, primaryButtonClass, relativeTime, secondaryButtonClass, dangerButtonClass } from "../ui";
import { pickDriveFiles } from "./googlePicker";
import { ClientCampaign } from "./ClientCampaign";
import { KeepPrivate } from "./KeepPrivate";

export interface Connector {
  id: string;
  provider: "google_drive" | "dropbox" | "s3" | "figma";
  label: string;
  config: Record<string, unknown>;
  status: "active" | "error" | "revoked";
  last_error: string | null;
  created_at: string;
}

const PROVIDER_LABELS: Record<Connector["provider"], string> = {
  google_drive: "Google Drive",
  dropbox: "Dropbox",
  s3: "Amazon S3",
  figma: "Figma",
};

// Google Drive has no location field: the client picks files in Google's Picker.
const LOCATION_HINTS: Record<"dropbox" | "s3" | "figma", { label: string; placeholder: string }> = {
  figma: { label: "Figma file link", placeholder: "https://www.figma.com/design/… (each top-level frame becomes a PNG)" },
  dropbox: { label: "Folder path", placeholder: "/Clients/Acme (empty = whole Dropbox)" },
  s3: { label: "Key prefix", placeholder: "campaigns/2025/ (empty = whole bucket)" },
};

type Message = { tone: "success" | "error"; text: string };

/** What Google or Dropbox sent back in the URL after the consent screen. */
function messageFromRedirect(): Message | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const connected = params.get("connected");
  const connectError = params.get("connect_error");
  if (connected) {
    return {
      tone: "success",
      text: `${PROVIDER_LABELS[connected as Connector["provider"]] ?? "Storage"} connected. Choose a folder below to import.`,
    };
  }
  return connectError ? { tone: "error", text: connectError } : null;
}

export function ConnectionsPanel({
  available,
  onImportChanged,
  initialProject,
}: {
  available: { google_drive: boolean; dropbox: boolean; s3: boolean };
  onImportChanged: () => void;
  /** The client and campaign to start with (from a client's workspace). */
  initialProject?: { client: string; campaign: string };
}) {
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [message, setMessage] = useState<Message | null>(messageFromRedirect);
  const [busy, setBusy] = useState(false);
  const [showS3, setShowS3] = useState(false);
  const [showFigma, setShowFigma] = useState(false);
  const [figmaToken, setFigmaToken] = useState("");
  const [s3, setS3] = useState({ bucket: "", region: "us-east-1", endpoint: "", access_key_id: "", secret_access_key: "" });
  const [importForm, setImportForm] = useState({ connector_id: "", location: "", label: "" });
  const [keepPrivate, setKeepPrivate] = useState(false);
  const [project, setProject] = useState(initialProject ?? { client: "", campaign: "" });
  // Files chosen in Google's Picker for the selected Drive connection.
  const [picked, setPicked] = useState<PickedDriveFile[]>([]);
  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ connectors: Connector[] }>("/api/agency/connectors")
      .then((data) => {
        if (cancelled) return;
        setConnectors(data.connectors);
        setImportForm((current) =>
          current.connector_id || data.connectors.length === 0
            ? current
            : { ...current, connector_id: data.connectors.find((c) => c.status === "active")?.id ?? "" },
        );
      })
      .catch((err: Error) => {
        if (!cancelled) setMessage({ tone: "error", text: err.message });
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  // Tidy the redirect's query string away once its message is showing.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("connected") || params.has("connect_error")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  const connectOAuth = async (provider: "google" | "dropbox") => {
    setBusy(true);
    try {
      const { url } = await postJson<{ url: string }>(`/api/agency/connectors/${provider}/start`, {});
      window.location.href = url;
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
      setBusy(false);
    }
  };

  const saveS3 = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await postJson("/api/agency/connectors", s3);
      setS3({ bucket: "", region: "us-east-1", endpoint: "", access_key_id: "", secret_access_key: "" });
      setShowS3(false);
      setMessage({ tone: "success", text: "Bucket connected. Choose a prefix below to import." });
      load();
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const saveFigma = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await postJson("/api/agency/connectors", { provider: "figma", token: figmaToken });
      setFigmaToken("");
      setShowFigma(false);
      setMessage({ tone: "success", text: "Figma connected. Paste a file link below to import its frames." });
      load();
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async (connector: Connector) => {
    if (!window.confirm(`Disconnect ${connector.label}? Files already imported stay in your library.`)) return;
    try {
      await agencyFetch(`/api/agency/connectors?id=${connector.id}`, { method: "DELETE" });
      load();
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    }
  };

  /** Open Google's Picker on this connection's Drive; picks add up across rounds. */
  const chooseDriveFiles = async (connectorId: string) => {
    setBusy(true);
    setMessage(null);
    try {
      const token = await postJson<{ access_token: string; developer_key: string; app_id: string }>(
        "/api/agency/connectors/google/picker-token",
        { connector_id: connectorId },
      );
      const chosen = await pickDriveFiles({
        accessToken: token.access_token,
        developerKey: token.developer_key,
        appId: token.app_id,
        maxItems: MAX_PICKED_FILES - picked.length,
      });
      if (chosen) {
        setPicked((current) => {
          const seen = new Set(current.map((file) => file.id));
          return [...current, ...chosen.filter((file) => !seen.has(file.id))].slice(0, MAX_PICKED_FILES);
        });
      }
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const startImport = async (event: FormEvent) => {
    event.preventDefault();
    const connector = connectors.find((c) => c.id === importForm.connector_id);
    if (!connector) return;
    setBusy(true);
    setMessage(null);
    try {
      await postJson("/api/agency/imports", {
        source: connector.provider,
        connector_id: connector.id,
        ...(connector.provider === "google_drive" ? { files: picked } : { location: importForm.location }),
        label: importForm.label || null,
        keep_private: keepPrivate,
        client_name: project.client,
        campaign_name: project.campaign,
      });
      setImportForm((current) => ({ ...current, location: "", label: "" }));
      setPicked([]);
      setKeepPrivate(false);
      setProject({ client: "", campaign: "" });
      setMessage({
        tone: "success",
        text: "Import started. The import agent is copying the files in now; follow along below or on the Agents tab.",
      });
      onImportChanged();
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const selected = connectors.find((c) => c.id === importForm.connector_id);
  const activeConnectors = connectors.filter((c) => c.status === "active");
  const pickedBytes = picked.reduce((sum, file) => sum + (file.sizeBytes ?? 0), 0);

  return (
    <Panel
      title="Import from cloud storage"
      description="Connect Google Drive, Dropbox or S3 and import straight from it — no downloading and re-uploading. Dropbox and S3 import whole folders; for Google Drive you choose the files."
    >
      <div className="space-y-4">
        {message && <Notice tone={message.tone}>{message.text}</Notice>}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={busy || !available.google_drive}
            onClick={() => connectOAuth("google")}
            title={available.google_drive ? undefined : "Not set up on this server yet"}
          >
            Connect Google Drive
          </button>
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={busy || !available.dropbox}
            onClick={() => connectOAuth("dropbox")}
            title={available.dropbox ? undefined : "Not set up on this server yet"}
          >
            Connect Dropbox
          </button>
          <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => setShowS3((v) => !v)}>
            {showS3 ? "Cancel" : "Connect an S3 bucket"}
          </button>
          <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => setShowFigma((v) => !v)}>
            {showFigma ? "Cancel" : "Connect Figma"}
          </button>
        </div>

        {showFigma && (
          <form onSubmit={saveFigma} className="grid gap-3 rounded-2xl border border-white/10 p-4">
            <p className="text-xs text-gray-400">
              In Figma: Settings → Security → Personal access tokens → Generate, with read-only access to file content. The token is
              encrypted before it is stored and never shown again.
            </p>
            <input required type="password" placeholder="Figma personal access token" className={inputClass} value={figmaToken} onChange={(e) => setFigmaToken(e.target.value)} autoComplete="off" />
            <div>
              <button type="submit" className={primaryButtonClass} disabled={busy}>
                {busy ? "Checking…" : "Connect Figma"}
              </button>
            </div>
          </form>
        )}

        {showS3 && (
          <form onSubmit={saveS3} className="grid gap-3 rounded-2xl border border-white/10 p-4 md:grid-cols-2">
            <p className="text-xs text-gray-400 md:col-span-2">
              Use an access key with read-only access to this bucket. Keys are encrypted before they are stored and are
              never shown again.
            </p>
            <input required placeholder="Bucket name" className={inputClass} value={s3.bucket} onChange={(e) => setS3({ ...s3, bucket: e.target.value })} />
            <input placeholder="Region (e.g. us-east-1)" className={inputClass} value={s3.region} onChange={(e) => setS3({ ...s3, region: e.target.value })} />
            <input required placeholder="Access key ID" className={inputClass} value={s3.access_key_id} onChange={(e) => setS3({ ...s3, access_key_id: e.target.value })} autoComplete="off" />
            <input required type="password" placeholder="Secret access key" className={inputClass} value={s3.secret_access_key} onChange={(e) => setS3({ ...s3, secret_access_key: e.target.value })} autoComplete="new-password" />
            <input placeholder="Custom endpoint (R2, MinIO…) — optional" className={`${inputClass} md:col-span-2`} value={s3.endpoint} onChange={(e) => setS3({ ...s3, endpoint: e.target.value })} />
            <div className="md:col-span-2">
              <button type="submit" className={primaryButtonClass} disabled={busy}>
                {busy ? "Checking…" : "Connect bucket"}
              </button>
            </div>
          </form>
        )}

        {connectors.length > 0 && (
          <ul className="divide-y divide-white/10 rounded-2xl border border-white/10">
            {connectors.map((connector) => (
              <li key={connector.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div>
                  <p className="text-sm text-white">
                    {PROVIDER_LABELS[connector.provider]} · {connector.label}
                  </p>
                  <p className={`text-xs ${connector.status === "error" ? "text-red-300" : "text-gray-500"}`}>
                    {connector.status === "error"
                      ? connector.last_error || "Needs reconnecting"
                      : `Connected ${relativeTime(connector.created_at)}`}
                  </p>
                </div>
                <button type="button" className={dangerButtonClass} onClick={() => disconnect(connector)}>
                  Disconnect
                </button>
              </li>
            ))}
          </ul>
        )}

        {activeConnectors.length > 0 && (
          <form onSubmit={startImport} className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <label className="text-xs text-gray-400">
              Source
              <select
                className={`${inputClass} mt-1`}
                value={importForm.connector_id}
                onChange={(e) => {
                  setImportForm({ ...importForm, connector_id: e.target.value });
                  setPicked([]);
                }}
              >
                {activeConnectors.map((connector) => (
                  <option key={connector.id} value={connector.id}>
                    {PROVIDER_LABELS[connector.provider]} · {connector.label}
                  </option>
                ))}
              </select>
            </label>
            {selected?.provider === "google_drive" ? (
              <div className="text-xs text-gray-400">
                Files
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    disabled={busy || picked.length >= MAX_PICKED_FILES}
                    onClick={() => chooseDriveFiles(selected.id)}
                  >
                    {picked.length > 0 ? "Choose more files" : "Choose files in Google Drive"}
                  </button>
                  {picked.length > 0 && (
                    <>
                      <span className="text-gray-300">
                        {picked.length.toLocaleString()} {picked.length === 1 ? "file" : "files"} chosen
                        {pickedBytes > 0 && ` · ${formatBytes(pickedBytes)}`}
                      </span>
                      <button type="button" className="underline underline-offset-2 hover:text-white" onClick={() => setPicked([])}>
                        Clear
                      </button>
                    </>
                  )}
                </div>
                <p className="mt-1 text-gray-500">
                  Browse into folders and tick as many files as you need. KAIZORA can only read the files you choose.
                </p>
              </div>
            ) : (
              <label className="text-xs text-gray-400">
                {selected ? LOCATION_HINTS[selected.provider as "dropbox" | "s3" | "figma"].label : "Location"}
                <input
                  className={`${inputClass} mt-1`}
                  placeholder={selected ? LOCATION_HINTS[selected.provider as "dropbox" | "s3" | "figma"].placeholder : ""}
                  value={importForm.location}
                  onChange={(e) => setImportForm({ ...importForm, location: e.target.value })}
                />
              </label>
            )}
            <input
              className={`${inputClass} md:col-span-2`}
              placeholder={
                selected?.provider === "google_drive"
                  ? "Name this import, e.g. Summer 2025 campaign (used as the files' folder)"
                  : "Name this import (optional)"
              }
              maxLength={120}
              value={importForm.label}
              onChange={(e) => setImportForm({ ...importForm, label: e.target.value })}
            />
            <ClientCampaign client={project.client} campaign={project.campaign} onChange={setProject} />
            <KeepPrivate checked={keepPrivate} onChange={setKeepPrivate} />
            <div className="md:col-span-2">
              <button
                type="submit"
                className={primaryButtonClass}
                disabled={busy || !selected || (selected.provider === "google_drive" && picked.length === 0)}
              >
                {selected?.provider !== "google_drive"
                  ? "Import this folder"
                  : picked.length === 0
                    ? "Import files"
                    : `Import ${picked.length.toLocaleString()} ${picked.length === 1 ? "file" : "files"}`}
              </button>
            </div>
          </form>
        )}
      </div>
    </Panel>
  );
}
