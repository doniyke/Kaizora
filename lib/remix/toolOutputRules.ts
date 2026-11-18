// What a paid tool made, as one thing to show on the canvas (Charles 2026-11-16: started from the
// buttons under a result, "Add captions" ran at fal but "I didn't know something had came back": the
// agent said it was "in the result's tabs" and the canvas kept the result). The agent's card and a
// confirmed card both carry it, and the studio shows it like a generation. Pure.

export type ToolCanvasOutput = {
  label: string;
  url: string;
  media: "image" | "video" | "audio";
  fileName: string;
  /** The version it was added as (captions burned in, an upscale, a result's dub or cleaned voice: toolVersions.ts); the studio selects it. */
  versionId?: string | null;
};

type Anything = Record<string, unknown> | null | undefined;
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

/** The output to show for a tool's result (what runPaidTool returns), or null when there is none to show. */
export function toolOutputFor(tool: string, result: unknown): ToolCanvasOutput | null {
  const r = (result ?? null) as Anything;
  const output = outputOf(tool, r);
  const versionId = str(r?.version_id);
  return output && versionId ? { ...output, versionId } : output;
}

function outputOf(tool: string, r: Anything): ToolCanvasOutput | null {
  switch (tool) {
    case "captions": {
      const files = (r?.files as Array<{ file?: string; url?: string }> | undefined) ?? [];
      const burned = files.find((f) => f.file === "captioned.mp4");
      return burned?.url ? { label: "Video with captions", url: burned.url, media: "video", fileName: "kaizora-captioned.mp4" } : null;
    }
    case "upscale": {
      const u = r?.upscale as { url?: string; file?: string } | undefined;
      if (!u?.url) return null;
      const video = /\.(mp4|mov|webm)$/i.test(u.file ?? "") || /\.(mp4|mov|webm)(\?|$)/i.test(u.url);
      return { label: "Upscaled", url: u.url, media: video ? "video" : "image", fileName: `kaizora-upscaled-${u.file ?? (video ? "video.mp4" : "image.png")}` };
    }
    case "voice_clean": {
      const url = str(r?.url);
      return url ? { label: "Cleaned voice", url, media: "audio", fileName: "kaizora-voice-clean.mp3" } : null;
    }
    case "lip_sync": {
      const url = str(r?.url);
      return url ? { label: "Lip sync fixed", url, media: "video", fileName: "kaizora-lip-sync.mp4" } : null;
    }
    case "sfx": {
      const res = r?.result as { sound?: string; soundUrl?: string } | undefined;
      return res?.soundUrl ? { label: `“${res.sound ?? "sound"}” only`, url: res.soundUrl, media: "audio", fileName: "kaizora-sound.mp3" } : null;
    }
    case "stems": {
      const stems = (r?.stems as Array<{ stem?: string; url?: string }> | undefined) ?? [];
      const first = stems.find((s) => s.stem === "vocals") ?? stems[0];
      if (!first?.url) return null;
      const name = first.stem ? first.stem.charAt(0).toUpperCase() + first.stem.slice(1) : "Stem";
      return { label: `${name} (stem)`, url: first.url, media: "audio", fileName: `kaizora-${first.stem ?? "stem"}.mp3` };
    }
    case "narration": {
      const url = str(r?.url) ?? str((r?.reference as Anything)?.preview_url);
      return url ? { label: "Narration", url, media: "audio", fileName: "kaizora-narration.mp3" } : null;
    }
    default:
      return null;
  }
}
