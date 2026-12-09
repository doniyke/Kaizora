"use client";

import { createContext, useContext } from "react";

export interface AgencyAccountView {
  user_id: string;
  tier: "agency" | "enterprise";
  status: "active" | "suspended";
  organization_name: string | null;
  auto_list_enabled: boolean;
  auto_list_threshold: number;
  audit_interval_hours: number;
  vault_mode: boolean;
  min_resolution: "none" | "hd" | "4k";
  loudness_target: "social" | "broadcast" | "off";
  seat_limit?: number;
  require_mfa?: boolean;
  sso_required?: boolean;
  invite_domains?: string[];
  /** A paid pilot (lib/enterprise/pilotRules.ts): its tier and when it ends. */
  pilot_tier?: string | null;
  pilot_ends_at?: string | null;
}

export interface AgencyActorView {
  owner_id: string;
  user_id: string;
  email: string | null;
  role: "owner" | "admin" | "producer" | "reviewer" | "viewer";
  /** null: every client. */
  client_names: string[] | null;
}

export interface WorkspaceOption {
  owner_id: string;
  name: string;
  role: string;
  own: boolean;
}

export interface AgencyContextValue {
  account: AgencyAccountView;
  integrations: { google_drive: boolean; dropbox: boolean; s3: boolean };
  /** The workspace's owner: storage paths and every query belong to this account. */
  userId: string;
  /** The person working, their role and client limit. */
  actor: AgencyActorView;
  workspaces: WorkspaceOption[];
  setAccount: (account: AgencyAccountView) => void;
}

export const AgencyContext = createContext<AgencyContextValue | null>(null);

export function useAgency(): AgencyContextValue {
  const value = useContext(AgencyContext);
  if (!value) throw new Error("useAgency must be used inside the agency layout");
  return value;
}
