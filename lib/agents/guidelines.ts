// An agent's standing direction: a Markdown file under agents/, read every
// time the agent runs, so how an agent works can change without touching its
// code. The limits that must hold whatever a file says, and the reply format,
// stay in the agent's prompt.
//
// There's no fallback on purpose. An agent without its direction fails its
// job and takes its usual failure path rather than running on a guess.
//
// Node built-ins only — the node:test suite loads this file directly.

import { readFile } from "node:fs/promises";
import path from "node:path";

/** An agent's name is its file: "campaigns/brief" reads agents/campaigns/brief.md. */
export const GUIDED_AGENTS = ["campaigns/brief"] as const;

export type GuidedAgent = (typeof GUIDED_AGENTS)[number];

export async function loadGuidelines(agent: GuidedAgent): Promise<string> {
  const file = path.join(process.cwd(), "agents", `${agent}.md`);
  const guidelines = (await readFile(file, "utf8")).trim();
  if (!guidelines) throw new Error(`The guidelines file is empty: ${file}`);
  return guidelines;
}
