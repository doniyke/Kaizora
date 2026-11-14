"use client";

import { useState } from "react";
import Link from "next/link";
import { Home, FolderOpen, Image as ImageIcon, PanelLeftClose, PanelLeftOpen, SlidersHorizontal, Sparkles } from "lucide-react";
import AgentStylePanel from "./AgentStylePanel";

const COLLAPSED_KEY = "kaizora_studio_nav_collapsed";

type Item = { label: string; icon: typeof Home; active?: boolean; badge?: number; href?: string; onClick?: () => void };

/**
 * The studio's side panel (Charles 2026-11-09, from his reference): where to go
 * on the left, the work on the right. Wide screens only; it folds to icons.
 */
export default function StudioNav({
  onHome,
  homeActive,
  panelOpen,
  onVault,
  onAdvanced,
}: {
  onHome: () => void;
  homeActive: boolean;
  panelOpen: boolean;
  onVault: () => void;
  onAdvanced: () => void;
}) {
  // The studio renders after sign-in on the client, so the saved choice can be read at once.
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return typeof window !== "undefined" && localStorage.getItem(COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });
  // What the agent has learned about the creator: theirs to see and clear (AgentStylePanel.tsx).
  const [styleOpen, setStyleOpen] = useState(false);
  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSED_KEY, c ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !c;
    });
  };

  const groups: Item[][] = [
    [
      { label: "Create", icon: Home, active: homeActive, onClick: onHome },
      { label: "Projects", icon: FolderOpen, href: "/remix" },
      { label: "My Vault", icon: ImageIcon, onClick: onVault },
    ],
    [
      { label: "Manual settings", icon: SlidersHorizontal, active: panelOpen, onClick: onAdvanced },
      { label: "What the agent knows", icon: Sparkles, active: styleOpen, onClick: () => setStyleOpen(true) },
    ],
  ];

  const row = (it: Item) => {
    const Icon = it.icon;
    const cls = `group relative flex items-center gap-2.5 h-9 rounded-lg text-[13px] transition-colors duration-200 ${collapsed ? "justify-center w-9 mx-auto" : "px-2.5"} ${
      it.active ? "bg-white/[0.08] text-white" : "text-gray-400 hover:bg-white/[0.04] hover:text-white"
    }`;
    const inner = (
      <>
        {it.active && <span aria-hidden className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-rose-500" />}
        <Icon className="w-4 h-4 flex-shrink-0" aria-hidden />
        {!collapsed && <span className="truncate">{it.label}</span>}
        {!collapsed && it.badge !== undefined && <span className="ml-auto text-[11px] tabular-nums text-gray-400">{it.badge}</span>}
      </>
    );
    return it.href ? (
      <Link key={it.label} href={it.href} className={cls} title={collapsed ? it.label : undefined} aria-label={collapsed ? it.label : undefined}>
        {inner}
      </Link>
    ) : (
      <button
        key={it.label}
        type="button"
        onClick={it.onClick}
        className={`${cls} w-full text-left`}
        aria-pressed={it.active}
        title={collapsed ? it.label : undefined}
        aria-label={collapsed ? it.label : undefined}
      >
        {inner}
      </button>
    );
  };

  return (
    <nav
      aria-label="Studio"
      className={`relative z-20 hidden lg:flex flex-col flex-shrink-0 border-r border-white/[0.06] bg-[#101012] transition-[width] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
        collapsed ? "w-[60px]" : "w-[216px]"
      }`}
    >
      <div className={`flex items-center h-14 ${collapsed ? "justify-center" : "justify-between px-4"}`}>
        {!collapsed && (
          <Link href="/" className="flex items-center gap-2 text-[14px] font-semibold tracking-tight text-white">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="" className="w-5 h-5 object-contain" />
            Kaizora
          </Link>
        )}
        <button
          type="button"
          onClick={toggle}
          aria-label={collapsed ? "Open the side panel" : "Fold the side panel"}
          className="grid place-items-center w-7 h-7 rounded-md text-gray-400 hover:text-white hover:bg-white/[0.06] transition-colors duration-200"
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" aria-hidden /> : <PanelLeftClose className="w-4 h-4" aria-hidden />}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 space-y-3">
        {groups.map((g, i) => (
          <div key={i} className="space-y-0.5 rounded-xl bg-white/[0.02] p-1">
            {g.map(row)}
          </div>
        ))}
      </div>

      {styleOpen && <AgentStylePanel onClose={() => setStyleOpen(false)} />}
    </nav>
  );
}
