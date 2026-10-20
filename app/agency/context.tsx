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
}

export interface AgencyContextValue {
  account: AgencyAccountView;
  integrations: { google_drive: boolean; dropbox: boolean; s3: boolean };
  userId: string;
  setAccount: (account: AgencyAccountView) => void;
}

export const AgencyContext = createContext<AgencyContextValue | null>(null);

export function useAgency(): AgencyContextValue {
  const value = useContext(AgencyContext);
  if (!value) throw new Error("useAgency must be used inside the agency layout");
  return value;
}
