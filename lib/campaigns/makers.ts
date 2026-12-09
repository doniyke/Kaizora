// Who on a brand's team can make an in-house campaign (inHouseRules.ts).

import { supabaseAdmin } from "@/lib/supabaseServer";
import { canMake, type Maker } from "@/lib/campaigns/inHouseRules";
import { personName } from "@/lib/campaigns/threadRules";
import { ROLE_LABELS, type WorkspaceRole } from "@/lib/enterprise/teamRules";

/** The account holder and the active members who can make work (owner, admins, producers). */
export async function makersOf(ownerId: string): Promise<Maker[]> {
  const { data: members } = await supabaseAdmin
    .from("enterprise_members")
    .select("user_id, email, role")
    .eq("owner_id", ownerId)
    .eq("status", "active")
    .not("user_id", "is", null);
  const rows = ((members ?? []) as Array<{ user_id: string; email: string; role: WorkspaceRole }>).filter((row) => canMake(row.role));
  const ids = [ownerId, ...rows.map((row) => row.user_id)];
  const [{ data: profiles }, { data: owner }] = await Promise.all([
    supabaseAdmin.from("profiles").select("id, display_name").in("id", ids),
    supabaseAdmin.auth.admin.getUserById(ownerId),
  ]);
  const names = new Map(((profiles ?? []) as Array<{ id: string; display_name: string | null }>).map((p) => [p.id, p.display_name]));
  return [
    { id: ownerId, name: personName(names.get(ownerId), owner?.user?.email ?? null), role: ROLE_LABELS.owner },
    ...rows.map((row) => ({ id: row.user_id, name: personName(names.get(row.user_id), row.email), role: ROLE_LABELS[row.role] ?? "Teammate" })),
  ];
}
