// Shared by the agent's chat and its prompt writer (Enhance): the playbook and
// reference pictures made small enough to attach.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { ATTACHED_IMAGE_WIDTH } from "@/lib/remix/agentChatRules";

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** The agent's playbook (agents/kaizora-agent.md), editable without code; read once, "" if missing. */
let playbookText: string | null = null;
export function playbook(): string {
  if (playbookText === null) {
    try {
      playbookText = readFileSync(join(process.cwd(), "agents", "kaizora-agent.md"), "utf8").slice(0, 20_000);
    } catch {
      playbookText = "";
    }
  }
  return playbookText;
}

/** A stored image, made small enough for the model (JPEG, at most ATTACHED_IMAGE_WIDTH px wide). */
export async function smallImage(bucket: string, path: string): Promise<Buffer | null> {
  const { data, error } = await supabaseAdmin.storage.from(bucket).download(path);
  if (error || !data || data.size > MAX_IMAGE_BYTES) return null;
  return sharp(Buffer.from(await data.arrayBuffer()))
    .rotate()
    .resize({ width: ATTACHED_IMAGE_WIDTH, withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer()
    .catch(() => null);
}
