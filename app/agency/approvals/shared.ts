import type { ApprovalStatus } from "@/lib/enterprise/approvalRules";

export const STATUS_TONE: Record<ApprovalStatus, string> = {
  in_review: "border-amber-400/40 text-amber-200",
  changes_requested: "border-rose-400/40 text-rose-200",
  approved: "border-emerald-400/40 text-emerald-200",
  cancelled: "border-white/10 text-gray-400",
};
