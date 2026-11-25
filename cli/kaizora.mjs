#!/usr/bin/env node
// kaizora — command line for Kaizora Remix Studio (Kaizora API keys, from MCP & CLI in the app).
// Every command is one MCP tool call to <site>/api/mcp with your key; the
// server enforces scopes, rights, estimates, confirmations and rate limits.
// Requires Node 18+. No dependencies.

import { mkdir, readFile, stat, writeFile, chmod } from "node:fs/promises";
import { dirname, basename } from "node:path";
import { createInterface } from "node:readline";
import {
  DEFAULT_SITE,
  EXIT,
  configPath,
  confirmQuestion,
  exitForHttp,
  exitForToolError,
  formatConflicts,
  formatEstimate,
  formatJob,
  formatResult,
  idempotencyKeyFor,
  isApiKey,
  isUuid,
  isYes,
  maskKey,
  normalizeBaseUrl,
  parseArgs,
  resolveCredentials,
  unknownFlags,
  uploadTypeFor,
} from "./lib.mjs";

const VERSION = "0.1.0";
const DEFAULT_TIMEOUT_S = 60;

class CliError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

const HELP = `kaizora ${VERSION} — Kaizora Remix Studio from the command line

Setup
  kaizora auth [--url https://kaizora.ai]          Save your API key (asked for, never shown)
  kaizora auth status                              Which key and site are in use
  kaizora auth logout                              Delete the saved key

Library
  kaizora assets search [text] [--limit N]          Search your agency library      (library:read, agency accounts)

Remix (read: remix:read · actions: remix:write)
  kaizora remix projects                           Your projects
  kaizora remix project <project>                  References and any running job
  kaizora remix new [--title T] [--client C]       New empty project (--client: needed if your key is limited to several clients)
  kaizora remix add <project> <file> --rights-confirmed [--role R] [--voice-consent self|written_consent]
  kaizora remix add-asset <project> <asset-id> [--role R]
  kaizora remix add-library <project> <library-file-id> --rights-confirmed [--role R]
                                                   A file from your agency library (see assets search)
  kaizora remix analyze <project> <reference>      Describe a reference (free)
  kaizora remix submit <project> --plan plan.json [--yes]
                                                   Shows the price, asks before spending credits
  kaizora remix revise <project> <version> --changes changes.json [--yes]
  kaizora remix status <job> [--wait]
  kaizora remix result <project> <version> [--download FILE] [--show-url]
  kaizora remix versions <project>
  kaizora remix crop <project> <version> --ratio 16:9|9:16|1:1|4:5
                                                   Social size crop of a result (free)
  kaizora remix stills <project> <version>         Thumbnail, poster and keyframes of a result (free)
  kaizora remix deliverables <project> <version>   Crops and stills made so far
  kaizora remix save <project> <version>           Save a result privately to the Library (free; never lists it)
  kaizora remix reorder <project> <reference>...   New priority order: every reference once, most important first
  kaizora remix remove-ref <project> <reference>   Take a reference out of a project
  kaizora remix set-ref <project> <reference> [--role R] [--dna dna.json] [--voice-consent self|written_consent]
                                                   Change a reference's role, correct its analysis, or record voice consent
  kaizora remix rename <project> <version> --label "Final cut"
                                                   Name a result (empty label clears it)
  kaizora remix stems <project> <version> [--reference] [--six] [--yes]
                                                   Split audio into stems (price first; --reference: the id is a reference)
  kaizora remix upscale <project> <version> (--factor 2|4 | --level standard|premium --to 1080p|4k) [--yes]
                                                   Upscale an image or video result (price first)
  kaizora remix captions <project> <version> [--language L] [--no-burn] [--yes]
                                                   Captions for a video result: SRT, VTT and a burned-in copy (price first)
  kaizora remix clean-voice <project> <version> [--reference] [--yes]
                                                   Remove background noise from a voice (price first)
  kaizora remix separate <project> <version> --sound "dog barking" [--reference] [--yes]
                                                   Split a named sound from audio (price first)
  kaizora remix dub <project> <version> --language L --consent [--reference] [--yes]
                                                   Dub into another language; --consent: it is your voice or you have permission
  kaizora remix narrate <project> --script FILE --voice NAME [--language L] [--yes]
                                                   Read a script with a stock voice; added as a reference (price first)
  kaizora cast list                                Your saved characters and products
  kaizora cast save <project> <reference>... --name N [--kind K]
  kaizora cast add <project> <saved-id>            Add a saved character or product to a project
  kaizora cast angles <saved-id> <project> <reference>...
                                                   Add more photos (other angles) to a saved character or product
  kaizora cast delete <saved-id>                   Delete a saved character or product
  kaizora credits                                  Your credit balance

Options
  --json          Machine-readable output
  --timeout S     Seconds to wait for each request (default ${DEFAULT_TIMEOUT_S})
  --yes           Skip the credit confirmation (scripts; you approve the estimate in advance)
  --new-run       Start the same plan again on purpose (charged again); without it a repeat returns the first job

Key: KAIZORA_API_KEY overrides the saved key; KAIZORA_URL overrides the saved site.
Exit codes: 0 ok, 1 error, 2 usage, 3 key/permission, 4 refused, 5 declined, 6 unavailable (retry later).`;

// ── Config ──────────────────────────────────────────────────────────────────
async function readConfig() {
  try {
    return JSON.parse(await readFile(configPath(), "utf8"));
  } catch {
    return null;
  }
}

async function writeConfig(config) {
  const path = configPath();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(config, null, 2), { mode: 0o600 });
  // Owner-only on macOS/Linux; on Windows the file sits in the user's own profile.
  await chmod(path, 0o600).catch(() => {});
  return path;
}

// ── Prompts ─────────────────────────────────────────────────────────────────
function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => rl.question(question, (answer) => (rl.close(), resolve(answer))));
}

/** Reads a secret without echoing it (or from a pipe: echo $KEY | kaizora auth). */
async function askSecret(question) {
  if (!process.stdin.isTTY) {
    let data = "";
    for await (const chunk of process.stdin) data += chunk;
    return data.trim();
  }
  process.stderr.write(question);
  return new Promise((resolve) => {
    let value = "";
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const onData = (buf) => {
      for (const ch of buf.toString("utf8")) {
        if (ch === "\r" || ch === "\n") {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off("data", onData);
          process.stderr.write("\n");
          return resolve(value.trim());
        }
        if (ch === "\u0003") process.exit(EXIT.declined); // Ctrl+C
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    process.stdin.on("data", onData);
  });
}

// ── MCP call ────────────────────────────────────────────────────────────────
let requestId = 0;

async function callTool(creds, name, args, timeoutS) {
  if (!creds.key) throw new CliError("No API key. Run `kaizora auth` or set KAIZORA_API_KEY.", EXIT.auth);
  if (!creds.url) throw new CliError("The Kaizora site in KAIZORA_URL or your saved settings isn't an https:// address. Run `kaizora auth --url https://…`.", EXIT.usage);
  let res;
  try {
    res = await fetch(`${creds.url}/api/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.key}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "User-Agent": `kaizora-cli/${VERSION}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++requestId, method: "tools/call", params: { name, arguments: args } }),
      signal: AbortSignal.timeout(timeoutS * 1000),
      redirect: "error",
    });
  } catch (error) {
    const timedOut = error?.name === "TimeoutError";
    throw new CliError(timedOut ? `No answer within ${timeoutS}s. Safe to retry.` : "Could not reach Kaizora. Check the site and your connection.", EXIT.unavailable);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message = body?.error?.message || `Kaizora answered ${res.status}.`;
    throw new CliError(message, exitForHttp(res.status));
  }
  if (body?.error) throw new CliError(body.error.message || "Request refused.", EXIT.refused);
  const text = body?.result?.content?.map((c) => c.text ?? "").join("\n") ?? "";
  if (body?.result?.isError) throw new CliError(text || "Request refused.", exitForToolError(text));
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

// ── Output ──────────────────────────────────────────────────────────────────
const out = (json, value, human) => process.stdout.write(`${json ? JSON.stringify(value, null, 2) : human(value)}\n`);

function requireIds(positionals, names) {
  const values = names.map((_, i) => positionals[i]);
  names.forEach((name, i) => {
    if (!values[i]) throw new CliError(`Missing <${name}>. See \`kaizora --help\`.`, EXIT.usage);
    if (name !== "file" && !isUuid(values[i])) throw new CliError(`<${name}> must be an id like 1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed.`, EXIT.usage);
  });
  return values;
}

async function readJsonFile(path, what) {
  if (!path || path === true) throw new CliError(`Give the ${what} as a JSON file: --${what} file.json`, EXIT.usage);
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new CliError(`Could not read ${path} as JSON: ${error.message}`, EXIT.usage);
  }
}

/**
 * Shows the estimate, asks (unless --yes), then confirms the exact amount.
 * `runOf` identifies what is being run (project, version, plan), so running
 * the same thing again returns the job already started (no second charge).
 */
async function confirmAndStart(creds, flags, projectId, estimate, runOf) {
  if (!estimate.ok) {
    if (flags.json) out(true, estimate);
    throw new CliError(`The plan has blocking conflicts:\n${formatConflicts(estimate.conflicts)}`, EXIT.refused);
  }
  if (!flags.json) process.stderr.write(`${formatEstimate(estimate)}\n`);
  if (!flags.yes) {
    if (!process.stdin.isTTY) throw new CliError("Not confirmed. Re-run with --yes to approve the estimate in a script.", EXIT.declined);
    if (!isYes(await ask(confirmQuestion(estimate)))) throw new CliError("Not started. Nothing was charged.", EXIT.declined);
  }
  const job = await callTool(
    creds,
    "confirm_remix_job",
    {
      project_id: projectId,
      plan_id: estimate.plan_id,
      confirm: true,
      expected_max_credits: estimate.estimated_max_credits,
      idempotency_key: idempotencyKeyFor(runOf, flags["new-run"] ? `${Date.now()}-${Math.random()}` : ""),
      ...(estimate.parent_version_id ? { parent_version_id: estimate.parent_version_id } : {}),
    },
    flags.timeoutS,
  );
  out(flags.json, job, (j) =>
    j.newly_created === false
      ? `This exact run was already started, so nothing new was charged:\n${formatJob(j)}\nTo start another (charged again), add --new-run.`
      : `Started.\n${formatJob(j)}\nCheck it with: kaizora remix status ${j.id} --wait`,
  );
}

/** Stems and upscaling: ask the price (free), confirm it with the user, then send the exact price back. */
async function paidExtra(creds, flags, tool, args, describe) {
  const first = await callTool(creds, tool, args, flags.timeoutS);
  if (first.already_split || first.already_made) {
    return out(flags.json, first, (r) => `Already made, nothing charged.\n${describe(r)}`);
  }
  if (!flags.json) process.stderr.write(`Price: ${first.estimated_credits} credits.${first.note ? ` ${first.note}` : ""}\n`);
  if (!flags.yes) {
    if (!process.stdin.isTTY) throw new CliError("Not confirmed. Re-run with --yes to approve the price in a script.", EXIT.declined);
    const answer = await ask(`Use ${first.estimated_credits} credit${first.estimated_credits === 1 ? "" : "s"}? Refunded if it fails. [y/N] `);
    if (!isYes(answer)) throw new CliError("Not started. Nothing was charged.", EXIT.declined);
  }
  const done = await callTool(creds, tool, { ...args, confirm: true, expected_credits: first.estimated_credits }, Math.max(flags.timeoutS, 300));
  return out(flags.json, done, (r) => `Done${r.charged ? `, ${r.charged} credits used` : ""}.\n${describe(r)}`);
}

// ── Commands ────────────────────────────────────────────────────────────────
const COMMON = ["json", "timeout"];

const commands = {
  async auth({ positionals, flags }) {
    const sub = positionals[0];
    const file = await readConfig();
    if (sub === "status") {
      const creds = resolveCredentials(process.env, file);
      return out(flags.json, { site: creds.url, key: maskKey(creds.key), key_from: creds.keySource, config: configPath() }, (s) =>
        `Site: ${s.site ?? "(not set)"}\nKey:  ${s.key}${s.key_from ? ` (from ${s.key_from})` : ""}\nFile: ${s.config}`,
      );
    }
    if (sub === "logout") {
      if (!file) return out(flags.json, { removed: false }, () => "No saved key.");
      await writeConfig({ url: file.url });
      return out(flags.json, { removed: true }, () => "Saved key removed.");
    }
    if (sub) throw new CliError(`Unknown: kaizora auth ${sub}`, EXIT.usage);

    const url = normalizeBaseUrl(flags.url || process.env.KAIZORA_URL || file?.url || DEFAULT_SITE);
    if (!url) throw new CliError("Give your Kaizora site as https://… (http only for localhost).", EXIT.usage);
    const key = await askSecret(`API key for ${url} (kz_live_…, from MCP & CLI in Kaizora; not shown): `);
    if (!isApiKey(key)) throw new CliError("That doesn't look like a Kaizora API key (kz_live_…).", EXIT.usage);
    // Check it works before saving it.
    const credits = await callTool({ url, key }, "get_usage_or_credit_status", {}, flags.timeoutS).catch((error) => {
      if (error.code === EXIT.auth && /scope/.test(error.message)) return null; // valid key without remix:read
      throw error;
    });
    const path = await writeConfig({ url, api_key: key });
    out(flags.json, { site: url, key: maskKey(key), saved_to: path, credits: credits?.credits_available ?? null }, (s) =>
      `Saved ${s.key} for ${s.site} in ${s.saved_to} (only your user can read it).${credits ? `\nCredits available: ${credits.unlimited ? "unlimited" : s.credits}` : "\nThis key has no remix:read scope; remix commands will be refused."}`,
    );
  },

  async assets({ positionals, flags }, creds) {
    if (positionals[0] !== "search") throw new CliError("Use: kaizora assets search [text]", EXIT.usage);
    const limit = flags.limit ? Number(flags.limit) : 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new CliError("--limit must be 1–100.", EXIT.usage);
    const query = positionals.slice(1).join(" ");
    const res = await callTool(creds, "search_library", { ...(query ? { query } : {}), limit }, flags.timeoutS);
    out(flags.json, res, (r) => {
      const items = r.assets ?? r.results ?? [];
      return items.length
        ? items.map((a) => `${a.id}  ${a.modality ?? a.content_type ?? ""}  ${a.title ?? a.name ?? ""}${a.score != null ? `  score ${a.score}` : ""}`).join("\n")
        : "No assets found.";
    });
  },

  async cast({ positionals, flags }, creds) {
    const [sub, ...rest] = positionals;
    const t = flags.timeoutS;
    if (sub === "list") {
      const r = await callTool(creds, "list_saved_cast", {}, t);
      return out(flags.json, r, (x) => (x.cast?.length ? x.cast.map((c) => `${c.id}  ${c.name}  ${c.kind}  ${c.photos} photo${c.photos === 1 ? "" : "s"}`).join("\n") : "Nothing saved yet."));
    }
    if (sub === "save") {
      const [project, ...refs] = rest;
      requireIds([project, ...refs], ["project", ...refs.map(() => "reference")]);
      if (!refs.length) throw new CliError("Give at least one reference id.", EXIT.usage);
      if (!flags.name || flags.name === true) throw new CliError("Give it a name: --name \"Maya\"", EXIT.usage);
      const r = await callTool(creds, "save_to_cast", { project_id: project, reference_ids: refs, name: String(flags.name), ...(flags.kind ? { kind: String(flags.kind) } : {}) }, t);
      return out(flags.json, r, (x) => `Saved ${x.subject.name} (${x.subject.photos} photo${x.subject.photos === 1 ? "" : "s"}): ${x.subject.id}`);
    }
    if (sub === "add") {
      const [project, subject] = requireIds(rest, ["project", "saved-id"]);
      const r = await callTool(creds, "add_cast_to_project", { project_id: project, subject_id: subject }, t);
      return out(flags.json, r, (x) => `Added ${x.name} (${x.added} photo${x.added === 1 ? "" : "s"}), ready to use.`);
    }
    if (sub === "angles") {
      const [subject, project, ...refs] = rest;
      requireIds([subject, project], ["saved-id", "project"]);
      if (!refs.length) throw new CliError("Give at least one reference id.", EXIT.usage);
      requireIds(refs, refs.map(() => "reference"));
      const r = await callTool(creds, "add_cast_angles", { subject_id: subject, project_id: project, reference_ids: refs }, t);
      return out(flags.json, r, (x) => `${x.cast.name} now has ${x.cast.photos} photo${x.cast.photos === 1 ? "" : "s"}.`);
    }
    if (sub === "delete") {
      const [subject] = requireIds(rest, ["saved-id"]);
      const r = await callTool(creds, "delete_saved_cast", { subject_id: subject }, t);
      return out(flags.json, r, () => `Deleted ${subject}. Projects it was added to keep working.`);
    }
    throw new CliError("Use: kaizora cast list | save | add | angles | delete", EXIT.usage);
  },

  async credits({ flags }, creds) {
    const r = await callTool(creds, "get_usage_or_credit_status", {}, flags.timeoutS);
    out(flags.json, r, (c) => `Credits available: ${c.unlimited ? "unlimited" : c.credits_available}`);
  },

  async remix({ positionals, flags }, creds) {
    const [sub, ...rest] = positionals;
    const t = flags.timeoutS;
    switch (sub) {
      case "projects": {
        const r = await callTool(creds, "list_remix_projects", {}, t);
        return out(flags.json, r, (x) => (x.projects?.length ? x.projects.map((p) => `${p.id}  ${p.title}`).join("\n") : "No projects yet."));
      }
      case "project": {
        const [project] = requireIds(rest, ["project"]);
        const r = await callTool(creds, "get_remix_project", { project_id: project }, t);
        return out(flags.json, r, (x) =>
          [`${x.project.id}  ${x.project.title}`, ...x.references.map((ref) => `  ref ${ref.id}  ${ref.media_type}  ${ref.role}  DNA ${ref.dna_status}`), x.active_job ? `Running: ${formatJob(x.active_job)}` : ""].filter(Boolean).join("\n"),
        );
      }
      case "new": {
        const args = {
          ...(flags.title && flags.title !== true ? { title: String(flags.title) } : {}),
          ...(flags.client && flags.client !== true ? { client: String(flags.client) } : {}),
        };
        const r = await callTool(creds, "create_remix_project", args, t);
        return out(flags.json, r, (x) => `Created ${x.project.id}  ${x.project.title}${x.project.client_name ? `  (client: ${x.project.client_name})` : ""}`);
      }
      case "add": {
        const [project, file] = requireIds(rest, ["project", "file"]);
        if (flags["rights-confirmed"] !== true) {
          throw new CliError("Add --rights-confirmed to confirm you own this file or have the rights (and any consent from people in it) to use it.", EXIT.usage);
        }
        const contentType = uploadTypeFor(file);
        if (!contentType) throw new CliError("Use a .jpg, .png, .webp, .mp4, .mov, .mp3, .wav or .m4a file.", EXIT.usage);
        const size = (await stat(file).catch(() => null))?.size;
        if (!size) throw new CliError(`Can't read ${file}.`, EXIT.usage);
        const link = await callTool(creds, "create_reference_upload", { project_id: project, content_type: contentType }, t);
        if (size > link.max_bytes) throw new CliError(`${basename(file)} is larger than ${link.max_bytes / 1024 / 1024}MB.`, EXIT.usage);
        const put = await fetch(link.upload_url, { method: "PUT", headers: link.headers, body: await readFile(file), signal: AbortSignal.timeout(Math.max(t, 300) * 1000) }).catch(() => null);
        if (!put?.ok) throw new CliError("The upload failed. Safe to retry the command.", EXIT.unavailable);
        const r = await callTool(
          creds,
          "add_remix_reference",
          {
            project_id: project,
            upload_path: link.upload_path,
            rights_confirmed: true,
            ...(flags.role ? { role: String(flags.role) } : {}),
            ...(flags["voice-consent"] ? { voice_consent: String(flags["voice-consent"]) } : {}),
          },
          t,
        );
        return out(flags.json, r, (x) => `Added ${x.reference.id}  ${x.reference.media_type}  ${x.reference.role}\nNext: kaizora remix analyze ${project} ${x.reference.id}`);
      }
      case "add-asset": {
        const [project, asset] = requireIds(rest, ["project", "asset-id"]);
        const r = await callTool(creds, "add_remix_reference", { project_id: project, asset_id: asset, ...(flags.role ? { role: String(flags.role) } : {}) }, t);
        return out(flags.json, r, (x) => `Added ${x.reference.id}  ${x.reference.media_type}  ${x.reference.role}`);
      }
      case "add-library": {
        const [project, file] = requireIds(rest, ["project", "library-file-id"]);
        if (flags["rights-confirmed"] !== true) {
          throw new CliError("Add --rights-confirmed to confirm you own this file or have the rights (and any consent from people in it) to use it.", EXIT.usage);
        }
        const r = await callTool(
          creds,
          "add_remix_reference",
          { project_id: project, library_asset_id: file, rights_confirmed: true, ...(flags.role ? { role: String(flags.role) } : {}) },
          t,
        );
        return out(flags.json, r, (x) =>
          [
            `Added ${x.reference.id}  ${x.reference.media_type}  ${x.reference.role}`,
            ...(x.rights_warnings ?? []).map((w) => `  ! Library rights warning: ${w}`),
          ].join("\n"),
        );
      }
      case "analyze": {
        const [project, reference] = requireIds(rest, ["project", "reference"]);
        const r = await callTool(creds, "analyze_remix_reference", { project_id: project, reference_id: reference }, Math.max(t, 180));
        return out(flags.json, r, (x) => `Analysed ${x.reference.id}: DNA ${x.reference.dna_status}`);
      }
      case "submit": {
        const [project] = requireIds(rest, ["project"]);
        const plan = await readJsonFile(flags.plan, "plan");
        const estimate = await callTool(creds, "estimate_remix_job", { project_id: project, plan }, t);
        return confirmAndStart(creds, flags, project, estimate, { project, plan });
      }
      case "revise": {
        const [project, version] = requireIds(rest, ["project", "version"]);
        const changes = await readJsonFile(flags.changes, "changes");
        const estimate = await callTool(creds, "request_remix_revision", { project_id: project, version_id: version, changes }, t);
        return confirmAndStart(creds, flags, project, estimate, { project, version, changes });
      }
      case "status": {
        const [job] = requireIds(rest, ["job"]);
        const deadline = Date.now() + (flags.wait ? Number(flags["wait-minutes"] ?? 15) * 60_000 : 0);
        let r = await callTool(creds, "get_remix_status", { job_id: job }, t);
        while (flags.wait && !r.finished && Date.now() < deadline) {
          if (!flags.json) process.stderr.write(`  ${r.status}${r.status_detail ? ` — ${r.status_detail}` : ""}\n`);
          await new Promise((s) => setTimeout(s, 10_000));
          r = await callTool(creds, "get_remix_status", { job_id: job }, t);
        }
        out(flags.json, r, formatJob);
        if (flags.wait && !r.finished) throw new CliError("Still running. Check again later; nothing is lost.", EXIT.unavailable);
        if (r.status === "failed" || r.status === "cancelled") throw new CliError(`Job ${r.status}. Reserved credits were refunded.`, EXIT.refused);
        return;
      }
      case "result": {
        const [project, version] = requireIds(rest, ["project", "version"]);
        const r = await callTool(creds, "get_remix_result", { project_id: project, version_id: version }, t);
        if (flags.download && flags.download !== true) {
          const res = await fetch(r.output_url, { signal: AbortSignal.timeout(Math.max(t, 300) * 1000) }).catch(() => null);
          if (!res?.ok) throw new CliError("Download failed (the link may have expired). Run the command again.", EXIT.unavailable);
          await writeFile(flags.download, Buffer.from(await res.arrayBuffer()));
          if (!flags.json) process.stderr.write(`Saved to ${flags.download}\n`);
        }
        const shown = flags["show-url"] ? r : { ...r, output_url: r.output_url ? "(hidden; use --show-url)" : null };
        return out(flags.json, shown, (x) => formatResult(x, Boolean(flags["show-url"])));
      }
      case "stems": {
        const [project, id] = requireIds(rest, ["project", flags.reference ? "reference" : "version"]);
        const args = { project_id: project, ...(flags.reference ? { reference_id: id } : { version_id: id }), mode: flags.six ? "six" : "four" };
        return paidExtra(creds, flags, "split_remix_stems", args, (r) =>
          (r.stems ?? []).map((st) => `  ${st.stem}${flags["show-url"] ? `  ${st.url}` : ""}`).join("\n") || "",
        );
      }
      case "upscale": {
        const [project, version] = requireIds(rest, ["project", "version"]);
        const factor = flags.factor === undefined ? undefined : Number(flags.factor);
        if (factor !== undefined && factor !== 2 && factor !== 4) throw new CliError("--factor must be 2 or 4.", EXIT.usage);
        if (factor === undefined && !flags.level && !flags.to) throw new CliError("Give --factor 2|4 for an image, or --level standard|premium --to 1080p|4k for a video.", EXIT.usage);
        const args = { project_id: project, version_id: version, ...(factor ? { factor } : { level: String(flags.level ?? "standard"), target: String(flags.to ?? "4k") }) };
        return paidExtra(creds, flags, "upscale_remix_result", args, (r) =>
          r.upscale ? `  ${r.upscale.file}${flags["show-url"] ? `  ${r.upscale.url}` : " (use --show-url for the private link)"}` : "",
        );
      }
      case "captions": {
        const [project, version] = requireIds(rest, ["project", "version"]);
        const args = { project_id: project, version_id: version, language: String(flags.language ?? "auto"), burn: !flags["no-burn"] };
        return paidExtra(creds, flags, "caption_remix_video", args, (r) =>
          (r.files ?? []).map((x) => `  ${x.file}${flags["show-url"] ? `  ${x.url}` : ""}`).join("\n") || "",
        );
      }
      case "clean-voice": {
        const [project, id] = requireIds(rest, ["project", flags.reference ? "reference" : "version"]);
        const args = { project_id: project, ...(flags.reference ? { reference_id: id } : { version_id: id }) };
        return paidExtra(creds, flags, "clean_remix_voice", args, (r) => (flags["show-url"] && r.url ? `  ${r.url}` : "  voice-clean.mp3 (use --show-url for the private link)"));
      }
      case "separate": {
        const [project, id] = requireIds(rest, ["project", flags.reference ? "reference" : "version"]);
        if (!flags.sound || flags.sound === true) throw new CliError('Give the sound to separate, e.g. --sound "dog barking".', EXIT.usage);
        const args = { project_id: project, ...(flags.reference ? { reference_id: id } : { version_id: id }), sound: String(flags.sound) };
        return paidExtra(creds, flags, "separate_remix_sound", args, (r) =>
          r.result ? `  "${r.result.sound}": the sound only, and the track without it${flags["show-url"] ? `\n  ${r.result.soundUrl}\n  ${r.result.restUrl}` : " (use --show-url for the private links)"}` : "",
        );
      }
      case "dub": {
        const [project, id] = requireIds(rest, ["project", flags.reference ? "reference" : "version"]);
        if (!flags.language || flags.language === true) throw new CliError("Give the language to dub into, e.g. --language es.", EXIT.usage);
        if (!flags.consent) throw new CliError("Dubbing needs --consent: it is your voice, or you have the speaker's permission.", EXIT.usage);
        const args = { project_id: project, ...(flags.reference ? { reference_id: id } : { version_id: id }), language: String(flags.language), voice_consent: true };
        return paidExtra(creds, flags, "dub_remix_media", args, (r) => {
          const list = r.dubs ?? (r.dub ? [r.dub] : []);
          return list.map((d) => `  ${d.language}${flags["show-url"] ? `  ${d.url}` : ""}`).join("\n");
        });
      }
      case "narrate": {
        const [project] = requireIds(rest, ["project"]);
        if (!flags.script || flags.script === true) throw new CliError("Give the script file: --script script.txt", EXIT.usage);
        if (!flags.voice || flags.voice === true) throw new CliError("Choose a stock voice, e.g. --voice Aria.", EXIT.usage);
        const script = await readFile(String(flags.script), "utf8").catch(() => {
          throw new CliError(`Could not read ${flags.script}.`, EXIT.usage);
        });
        const args = { project_id: project, script, voice: String(flags.voice), language: String(flags.language ?? "auto") };
        return paidExtra(creds, flags, "narrate_remix_script", args, (r) => (r.reference ? `  added as reference ${r.reference.id}` : ""));
      }
      case "crop": {
        const [project, version] = requireIds(rest, ["project", "version"]);
        if (!["16:9", "9:16", "1:1", "4:5"].includes(String(flags.ratio))) throw new CliError("Give --ratio 16:9, 9:16, 1:1 or 4:5.", EXIT.usage);
        const r = await callTool(creds, "make_remix_variant", { project_id: project, version_id: version, ratio: String(flags.ratio) }, Math.max(t, 120));
        return out(flags.json, r, (x) => `Cropped to ${x.variant.ratio}${flags["show-url"] ? `  ${x.variant.url}` : " (use --show-url for the private link)"}`);
      }
      case "stills": {
        const [project, version] = requireIds(rest, ["project", "version"]);
        const r = await callTool(creds, "make_remix_stills", { project_id: project, version_id: version }, Math.max(t, 120));
        return out(flags.json, r, (x) => (x.stills ?? []).map((st) => `  ${st.file}${flags["show-url"] ? `  ${st.url}` : ""}`).join("\n"));
      }
      case "deliverables": {
        const [project, version] = requireIds(rest, ["project", "version"]);
        const r = await callTool(creds, "list_remix_deliverables", { project_id: project, version_id: version }, t);
        return out(flags.json, r, (x) =>
          [...(x.variants ?? []).map((v) => `  crop ${v.ratio}`), ...(x.stills ?? []).map((st) => `  ${st.file}`)].join("\n") || "Nothing made yet.",
        );
      }
      case "save": {
        const [project, version] = requireIds(rest, ["project", "version"]);
        const r = await callTool(creds, "save_remix_version", { project_id: project, version_id: version }, Math.max(t, 120));
        return out(flags.json, r, (x) =>
          `${x.already_saved ? "Already saved" : "Saved"} to the Library as ${x.asset_id}.${x.listable ? " It may be listed." : ` Not listable: ${(x.block_reasons ?? []).join("; ") || "see the Library"}.`}`,
        );
      }
      case "reorder": {
        const [project, ...refs] = rest;
        requireIds([project], ["project"]);
        if (refs.length === 0) throw new CliError("List every reference id in the new order.", EXIT.usage);
        requireIds(refs, refs.map(() => "reference"));
        const r = await callTool(creds, "reorder_remix_references", { project_id: project, order: refs }, t);
        return out(flags.json, r, () => `New order: ${refs.join(", ")}`);
      }
      case "remove-ref": {
        const [project, ref] = requireIds(rest, ["project", "reference"]);
        const r = await callTool(creds, "remove_remix_reference", { project_id: project, reference_id: ref }, t);
        return out(flags.json, r, () => `Removed reference ${ref}.`);
      }
      case "set-ref": {
        const [project, ref] = requireIds(rest, ["project", "reference"]);
        const args = { project_id: project, reference_id: ref };
        if (flags.role && flags.role !== true) args.role = String(flags.role);
        if (flags["voice-consent"] && flags["voice-consent"] !== true) args.voice_consent = String(flags["voice-consent"]);
        if (flags.dna && flags.dna !== true) args.dna = await readJsonFile(String(flags.dna), "analysis");
        if (Object.keys(args).length === 2) throw new CliError("Give --role, --dna or --voice-consent.", EXIT.usage);
        const r = await callTool(creds, "update_remix_reference", args, t);
        return out(flags.json, r, (x) => `Updated reference ${x.reference.id}: role ${x.reference.role}${x.reference.voice_consent_given ? ", voice consent recorded" : ""}.`);
      }
      case "rename": {
        const [project, version] = requireIds(rest, ["project", "version"]);
        if (flags.label === undefined || flags.label === true) throw new CliError('Give the name: --label "Final cut" (or --label "" to clear it).', EXIT.usage);
        const r = await callTool(creds, "rename_remix_version", { project_id: project, version_id: version, label: String(flags.label) }, t);
        return out(flags.json, r, (x) => (x.version.label ? `Renamed to "${x.version.label}".` : "Name cleared."));
      }
      case "versions": {
        const [project] = requireIds(rest, ["project"]);
        const r = await callTool(creds, "list_remix_versions", { project_id: project }, t);
        return out(flags.json, r, (x) => {
          const list = x.versions ?? [];
          return list.length ? list.map((v) => `${v.id}  v${v.number ?? "?"}${v.label ? `  "${v.label}"` : ""}${v.parent_version_id ? `  (from ${v.parent_version_id.slice(0, 8)})` : ""}`).join("\n") : "No versions yet.";
        });
      }
      default:
        throw new CliError("Unknown remix command. See `kaizora --help`.", EXIT.usage);
    }
  },
};

const ALLOWED = {
  auth: [...COMMON, "url"],
  assets: [...COMMON, "limit"],
  credits: COMMON,
  remix: [...COMMON, "title", "client", "ratio", "dna", "label", "rights-confirmed", "role", "voice-consent", "plan", "changes", "yes", "new-run", "wait", "wait-minutes", "download", "show-url", "reference", "six", "factor", "level", "to", "language", "no-burn", "sound", "consent", "script", "voice"],
  cast: [...COMMON, "name", "kind"],
};

async function main(argv) {
  const { positionals, flags } = parseArgs(argv, ["json", "yes", "new-run", "wait", "show-url", "rights-confirmed", "reference", "six", "no-burn", "consent", "help", "version"]);
  if (flags.version) return process.stdout.write(`${VERSION}\n`);
  const [command, ...rest] = positionals;
  if (!command || flags.help || command === "help") return process.stdout.write(`${HELP}\n`);
  if (!commands[command]) throw new CliError(`Unknown command "${command}". See \`kaizora --help\`.`, EXIT.usage);
  const extra = unknownFlags(flags, ALLOWED[command]);
  if (extra.length) throw new CliError(`Unknown option${extra.length > 1 ? "s" : ""}: ${extra.map((f) => `--${f}`).join(", ")}`, EXIT.usage);
  const timeoutS = flags.timeout ? Number(flags.timeout) : DEFAULT_TIMEOUT_S;
  if (!Number.isFinite(timeoutS) || timeoutS < 5 || timeoutS > 900) throw new CliError("--timeout must be 5–900 seconds.", EXIT.usage);
  const creds = resolveCredentials(process.env, await readConfig());
  await commands[command]({ positionals: rest, flags: { ...flags, timeoutS } }, creds);
}

main(process.argv.slice(2)).then(
  () => process.exit(EXIT.ok),
  (error) => {
    // Never echo the key: messages come from Kaizora or from this file.
    process.stderr.write(`kaizora: ${error instanceof CliError ? error.message : "unexpected error. Please try again."}\n`);
    process.exit(error instanceof CliError ? error.code : EXIT.error);
  },
);
