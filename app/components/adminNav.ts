// The admin pages, as a group in the side panel (they were a sidebar under the old top navbar; Davis
// 2026-11-21: "build all we have pending to completion", the side panel on every page).

import {
  Brain,
  Building2,
  Copyright,
  Cpu,
  DollarSign,
  Gauge,
  Gift,
  HeartPulse,
  Percent,
  Receipt,
  RefreshCw,
  ScrollText,
  Shield,
  ShoppingBag,
  Tag,
  Users,
  UsersRound,
  Zap,
} from "lucide-react";
import type { PanelItem } from "./kaizora/SidePanel";

export const ADMIN_NAV: PanelItem[] = [
  { key: "admin-home", label: "Dashboard", icon: Gauge, href: "/superadmin" },
  { key: "admin-users", label: "Users", icon: Users, href: "/superadmin/users" },
  { key: "admin-marketplace", label: "Marketplace", icon: ShoppingBag, href: "/superadmin/marketplace" },
  { key: "admin-pricing", label: "Pricing", icon: Tag, href: "/superadmin/pricing" },
  { key: "admin-topup", label: "Top-up packs", icon: Zap, href: "/superadmin/topup-packs" },
  { key: "admin-licenses", label: "Licenses", icon: ScrollText, href: "/superadmin/licenses" },
  { key: "admin-royalty", label: "Royalty", icon: Percent, href: "/superadmin/royalty" },
  { key: "admin-fee", label: "Platform fee", icon: Percent, href: "/superadmin/platform-fee" },
  { key: "admin-welcome", label: "Welcome credits", icon: Gift, href: "/superadmin/welcome-credits" },
  { key: "admin-remix-billing", label: "Remix retry billing", icon: RefreshCw, href: "/superadmin/remix-billing" },
  { key: "admin-ai-models", label: "AI models", icon: Cpu, href: "/superadmin/ai-models" },
  { key: "admin-enterprise", label: "Enterprise", icon: Building2, href: "/superadmin/enterprise" },
  { key: "admin-transactions", label: "Transactions", icon: Receipt, href: "/superadmin/transactions" },
  { key: "admin-disputes", label: "Campaign disputes", icon: Receipt, href: "/superadmin/campaign-disputes" },
  { key: "admin-earnings", label: "Earnings", icon: DollarSign, href: "/superadmin/earnings" },
  { key: "admin-ai-costs", label: "AI costs", icon: Brain, href: "/superadmin/ai-costs" },
  { key: "admin-credits", label: "Credits usage", icon: Zap, href: "/superadmin/credits-usage" },
  { key: "admin-activity", label: "Activity", icon: HeartPulse, href: "/superadmin/activity" },
  { key: "admin-moderation", label: "Moderation", icon: Shield, href: "/superadmin/moderation" },
  { key: "admin-dmca", label: "DMCA", icon: Copyright, href: "/superadmin/dmca" },
  { key: "admin-community", label: "Community", icon: UsersRound, href: "/superadmin/community" },
];
