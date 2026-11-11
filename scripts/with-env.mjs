import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }

  const raw = fs.readFileSync(filePath, "utf8");
  const env = {};

  for (const originalLine of raw.split(/\r?\n/)) {
    const line = originalLine.trim();

    if (!line || line.startsWith("#")) continue;

    const normalized = line.startsWith("export ") ? line.slice(7) : line;
    const separatorIndex = normalized.indexOf("=");

    if (separatorIndex <= 0) continue;

    const key = normalized.slice(0, separatorIndex).trim();
    let value = normalized.slice(separatorIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    env[key] = value;
  }

  return env;
}

function inferAppEnv(envFileArg) {
  const fileName = path.basename(envFileArg).toLowerCase();

  if (fileName.includes("staging")) return "staging";
  if (fileName.includes("production")) return "production";

  throw new Error(
    `Unsupported env file "${envFileArg}". Use .env.staging or .env.production only.`,
  );
}

const [, , envFileArg, command, ...commandArgs] = process.argv;

if (!envFileArg || !command) {
  console.error("Usage: node scripts/with-env.mjs <env-file> <command> [...args]");
  process.exit(1);
}

const envPath = path.resolve(process.cwd(), envFileArg);
const fileEnv = parseEnvFile(envPath) ?? {};
const appEnv = inferAppEnv(envFileArg);

const child = spawn(command, commandArgs, {
  cwd: process.cwd(),
  env: {
    ...process.env,
    KAIZORA_APP_ENV: appEnv,
    NEXT_PUBLIC_APP_ENV: appEnv,
    ...fileEnv,
  },
  stdio: "inherit",
  // Windows needs a shell to resolve node_modules/.bin/*.cmd shims
  shell: process.platform === "win32",
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }

  process.exit(code ?? 1);
});
