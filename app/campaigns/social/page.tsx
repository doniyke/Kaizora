"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { PLATFORMS, type Platform } from "@/lib/campaigns/catalog";
import { Avatar, Notice, Panel, Pill, primaryButtonClass, secondaryButtonClass, useLiveData } from "../ui";

interface Connection {
  id: string;
  platform: Platform;
  account_name: string;
  avatar_url: string | null;
  status: "active" | "error" | "revoked";
  last_error: string | null;
}

const WHAT_POSTS: Record<Platform, string> = {
  instagram: "Reels, Stories and feed photos, on a professional (business or creator) account.",
  tiktok: "Videos. Until TikTok approves KAIZORA's app, they post as private (“only me”).",
  youtube: "Videos and Shorts. Until Google verifies KAIZORA's app, uploads stay private.",
};

function SocialAccounts() {
  const search = useSearchParams();
  const live = useLiveData<{ connections: Connection[]; available: Record<Platform, boolean> }>("/api/social", () => null);
  const connections = live.data?.connections ?? [];
  const available = live.data?.available ?? null;
  const [actionError, setError] = useState<string | null>(search.get("connect_error"));
  const error = actionError ?? live.error;
  const [busy, setBusy] = useState<string | null>(null);
  const connected = search.get("connected");

  async function connect(platform: Platform) {
    setBusy(platform);
    setError(null);
    try {
      const { url } = await postJson<{ url: string }>(`/api/social/${platform}/start`, {});
      window.location.assign(url);
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  }

  async function disconnect(connection: Connection) {
    if (!confirm(`Disconnect ${connection.account_name}? Scheduled posts through it become reminders to post yourself.`)) return;
    setBusy(connection.id);
    try {
      await agencyFetch(`/api/social/connections/${connection.id}`, { method: "DELETE" });
      live.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4 md:space-y-6">
      {connected && isPlatformKey(connected) && <Notice tone="success">{PLATFORMS[connected].label} connected.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <Panel
        title="Social accounts"
        description="The posting agent publishes approved campaign work through these, on the schedule you set. A platform you haven't connected still works: you get a reminder with the file and caption when it's time to post."
      >
        <div className="grid gap-3 md:grid-cols-3">
          {(Object.keys(PLATFORMS) as Platform[]).map((platform) => {
            const accounts = connections.filter((connection) => connection.platform === platform);
            const ready = available?.[platform] ?? false;
            return (
              <div key={platform} className="flex flex-col rounded-2xl border border-white/10 p-4 bg-[#121214]">
                <p className="text-sm text-white">{PLATFORMS[platform].label}</p>
                <p className="mt-1 text-xs text-gray-400">{WHAT_POSTS[platform]}</p>
                <ul className="mt-3 space-y-2">
                  {accounts.map((connection) => (
                    <li key={connection.id} className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <Avatar name={connection.account_name} url={connection.avatar_url} size={28} />
                        <span className="truncate text-sm text-gray-200">{connection.account_name}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        {connection.status === "error" ? <Pill tone="bad">Reconnect</Pill> : <Pill tone="good">Connected</Pill>}
                        <button className="text-xs text-gray-500 hover:text-red-300" disabled={busy !== null} onClick={() => disconnect(connection)}>
                          Remove
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
                {accounts.some((connection) => connection.status === "error") && (
                  <p className="mt-2 text-xs text-red-200">{accounts.find((connection) => connection.last_error)?.last_error}</p>
                )}
                <div className="mt-auto pt-4">
                  {ready ? (
                    <button className={accounts.length ? secondaryButtonClass : primaryButtonClass} disabled={busy !== null} onClick={() => connect(platform)}>
                      {busy === platform ? "Opening…" : accounts.length ? "Connect another" : `Connect ${PLATFORMS[platform].label}`}
                    </button>
                  ) : (
                    <p className="text-xs text-gray-500">Not switched on yet: we&apos;ll remind you to post it yourself.</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Panel>
    </div>
  );
}

function isPlatformKey(value: string): value is Platform {
  return value in PLATFORMS;
}

export default function SocialAccountsPage() {
  return (
    <Suspense>
      <SocialAccounts />
    </Suspense>
  );
}
