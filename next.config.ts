import type { NextConfig } from "next";

const FFMPEG_BINARIES = [
  "./node_modules/ffmpeg-static/**/*",
  "./node_modules/ffprobe-static/**/*",
  "./node_modules/.pnpm/ffmpeg-static@*/node_modules/ffmpeg-static/**/*",
  "./node_modules/.pnpm/ffprobe-static@*/node_modules/ffprobe-static/**/*",
];

const nextConfig: NextConfig = {
  reactStrictMode: false,
  // Dev only: lets a tester open the staging dev server through an ngrok link
  // (otherwise Next blocks the page's dev connection from that address).
  allowedDevOrigins: ["*.ngrok-free.app", "*.ngrok-free.dev", "*.ngrok.app"],
  // Bundling these breaks the path to their binaries, so load them from
  // node_modules (remix video checks, crops and stills need both).
  serverExternalPackages: ["ffmpeg-static", "ffprobe-static"],
  experimental: {
    // Default is 10MB. Video uploads exceed this before they reach route handlers.
    proxyClientMaxBodySize: "200mb",
  },
  // Ensure ffmpeg/ffprobe static binaries are traced into server output
  // so video evaluation works after deployment without manual server setup.
  outputFileTracingIncludes: {
    "/api/decision-layer-video/evaluate": [
      "./node_modules/ffmpeg-static/**/*",
      "./node_modules/ffprobe-static/**/*",
      "./node_modules/.pnpm/ffmpeg-static@*/node_modules/ffmpeg-static/**/*",
      "./node_modules/.pnpm/ffprobe-static@*/node_modules/ffprobe-static/**/*",
    ],
    // The agency library worker probes, thumbnails and repairs with ffmpeg,
    // and runs the agents that read their guidelines from agents/.
    "/api/agency/worker": [
      "./agents/**/*.md",
      "./node_modules/ffmpeg-static/**/*",
      "./node_modules/ffprobe-static/**/*",
      "./node_modules/.pnpm/ffmpeg-static@*/node_modules/ffmpeg-static/**/*",
      "./node_modules/.pnpm/ffprobe-static@*/node_modules/ffprobe-static/**/*",
    ],
    // Remix: audio effects, reference lengths, video checks (worker and the
    // immediate kick after a job starts), crops, posters and keyframes.
    // Keys match anywhere in the route name, so "/api/remix/" covers every
    // remix route (worker, projects, references, jobs, variants, stills).
    "/api/ai-generate": FFMPEG_BINARIES,
    // Remix routes also ship the caption font (SIL OFL) used to burn captions.
    "/api/remix/": [...FFMPEG_BINARIES, "./lib/remix/fonts/**/*", "./agents/**/*.md"],
    // The MCP endpoint runs the same remix code for agents: reference length,
    // analysis, and the worker run started by confirm_remix_job.
    "/api/mcp": FFMPEG_BINARIES,
    // The CLI download is packed from cli/ when it is asked for.
    "/cli/kaizora.tgz": ["./cli/**/*"],
  },
};

export default nextConfig;
