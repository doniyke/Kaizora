"use client";

import { useState } from "react";
import { Clapperboard, FolderOpen, Image as ImageIcon, SlidersHorizontal, Sparkles } from "lucide-react";
import SidePanel, { makeItems, type PanelItem } from "@/app/components/kaizora/SidePanel";
import { useSiteAccount } from "@/app/components/useSiteAccount";
import AgentStylePanel from "./AgentStylePanel";

/**
 * The studio's side panel (Charles 2026-11-09, from his reference): where to go on the left, the work
 * on the right. Since 2026-11-21 it is the site's side panel (app/components/kaizora/SidePanel.tsx):
 * the studio's own places and tools first, then the rest of the site as cards, in place of the navbar
 * (Charles: "The current navbar will be converted to cards on the left panel"). Folds to icons; a
 * drawer on phones.
 */
export default function StudioNav({
  onHome,
  panelOpen,
  onVault,
  onAdvanced,
}: {
  onHome: () => void;
  panelOpen: boolean;
  onVault: () => void;
  onAdvanced: () => void;
}) {
  const account = useSiteAccount();
  // What the agent has learned about the creator: theirs to see and clear (AgentStylePanel.tsx).
  const [styleOpen, setStyleOpen] = useState(false);

  const createItems: PanelItem[] = [
    // The studio by name, as on every other page (Charles 2026-11-23); a click starts a new one. The studio is
    // under /remix, but it is the Remix Studio here: Projects stays unmarked.
    { key: "studio", label: "Remix Studio", icon: Clapperboard, active: true, onClick: onHome },
    { key: "projects", label: "Projects", icon: FolderOpen, href: "/remix", active: false },
    { key: "vault", label: "My Vault", icon: ImageIcon, onClick: onVault },
    ...makeItems(),
  ];
  const tools: PanelItem[] = [
    { key: "manual", label: "Manual settings", icon: SlidersHorizontal, active: panelOpen, onClick: onAdvanced },
    { key: "agent-knows", label: "What the agent knows", icon: Sparkles, active: styleOpen, onClick: () => setStyleOpen(true) },
  ];

  return (
    <SidePanel account={account} createItems={createItems} extraGroups={[tools]}>
      {styleOpen && <AgentStylePanel onClose={() => setStyleOpen(false)} />}
    </SidePanel>
  );
}
