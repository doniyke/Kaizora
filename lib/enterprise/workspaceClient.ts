// The Enterprise workspace the browser is working in, kept between visits. Sent as the
// x-kaizora-workspace header by agencyFetch and the Remix Studio's requests; the server checks the
// membership and role on every one (lib/enterprise/workspace.ts).

import { useSyncExternalStore } from "react";

export interface ActiveWorkspace {
  ownerId: string;
  name: string;
  role: string;
  /** Limited to some clients: the panel shows only what they can open. */
  limited?: boolean;
}

const KEY = "kaizora.workspace";
const EVENT = "kaizora-workspace-changed";
const HEADER = "x-kaizora-workspace";

let cachedRaw: string | null | undefined;
let cachedValue: ActiveWorkspace | null = null;

export function activeWorkspace(): ActiveWorkspace | null {
  if (typeof window === "undefined") return null;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
  if (raw === cachedRaw) return cachedValue;
  cachedRaw = raw;
  try {
    const parsed = raw ? (JSON.parse(raw) as ActiveWorkspace) : null;
    cachedValue = parsed && typeof parsed.ownerId === "string" ? parsed : null;
  } catch {
    cachedValue = null;
  }
  return cachedValue;
}

/** Work in this workspace (null: the person's own account). */
export function setActiveWorkspace(workspace: ActiveWorkspace | null): void {
  if (typeof window === "undefined") return;
  try {
    if (workspace) window.localStorage.setItem(KEY, JSON.stringify(workspace));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Private mode: it lasts for this page.
  }
  window.dispatchEvent(new Event(EVENT));
}

export function workspaceHeaders(): Record<string, string> {
  const workspace = activeWorkspace();
  return workspace ? { [HEADER]: workspace.ownerId } : {};
}

/** The server no longer accepts this workspace (removed from it, or it's gone): back to the own account. */
export function forgetWorkspaceOn(code: string | undefined): void {
  if (code === "NOT_A_MEMBER" || code === "BAD_WORKSPACE") setActiveWorkspace(null);
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useActiveWorkspace(): ActiveWorkspace | null {
  return useSyncExternalStore(subscribe, activeWorkspace, () => null);
}
