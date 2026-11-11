"use client";

import { useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";
import { CHECKED_FRAME_FRACTIONS } from "@/lib/remix/checkRules";
import { formatTime, waveformPeaks } from "@/lib/remix/waveform";
import Hint from "./Hint";

const BARS = 120;

type Props = {
  kind: "video" | "audio";
  src: string;
  /** The canvas element holding the result's player (data-player="output"). */
  canvas: HTMLElement | null;
};

/**
 * Timeline under the canvas for a video or audio result: play/pause, time,
 * a seek bar, the checked frames (video) or the waveform (audio).
 */
export default function MediaTimeline({ kind, src, canvas }: Props) {
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [waveError, setWaveError] = useState(false);

  const player = () => canvas?.querySelector<HTMLMediaElement>('[data-player="output"]') ?? null;

  // Follow the result's player.
  useEffect(() => {
    const el = canvas?.querySelector<HTMLMediaElement>('[data-player="output"]');
    if (!el) return;
    const sync = () => {
      setTime(el.currentTime);
      setDuration(Number.isFinite(el.duration) ? el.duration : 0);
      setPlaying(!el.paused);
    };
    const events = ["timeupdate", "durationchange", "loadedmetadata", "play", "pause", "seeked", "ended"];
    events.forEach((e) => el.addEventListener(e, sync));
    sync();
    return () => events.forEach((e) => el.removeEventListener(e, sync));
  }, [canvas, src]);

  // Audio: decode once and draw the waveform. Failure just hides it.
  useEffect(() => {
    if (kind !== "audio") return;
    let cancelled = false;
    const ctx = new AudioContext();
    fetch(src)
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.arrayBuffer();
      })
      .then((buf) => ctx.decodeAudioData(buf))
      .then((audio) => {
        if (!cancelled) setPeaks(waveformPeaks(audio.getChannelData(0), BARS));
      })
      .catch(() => {
        if (!cancelled) setWaveError(true);
      })
      .finally(() => void ctx.close().catch(() => {}));
    return () => {
      cancelled = true;
    };
  }, [kind, src]);

  const seek = (seconds: number) => {
    const el = player();
    if (el && Number.isFinite(seconds)) el.currentTime = Math.max(0, Math.min(seconds, el.duration || seconds));
  };
  const toggle = () => {
    const el = player();
    if (!el) return;
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  };
  const progress = duration > 0 ? time / duration : 0;

  return (
    <div className="px-5 py-2 space-y-1.5" aria-label={`${kind} timeline`}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? "Pause" : "Play"}
          className="flex items-center justify-center w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white"
        >
          {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>
        <span className="flex items-center gap-1 text-[10px] text-gray-400 tabular-nums w-24">
          {formatTime(time)} / {formatTime(duration)}
          {kind === "video" && <Hint label="About the yellow marks">Yellow marks: where the AI quality check looked (a pair of frames a moment apart at each).</Hint>}
        </span>
        <div className="relative flex-1 h-8">
          {kind === "audio" && peaks && (
            <div aria-hidden className="absolute inset-0 flex items-center gap-px">
              {peaks.map((p, i) => (
                <span
                  key={i}
                  className={`flex-1 ${i / peaks.length < progress ? "bg-red-500" : "bg-white/25"}`}
                  style={{ height: `${Math.max(6, p * 100)}%` }}
                />
              ))}
            </div>
          )}
          {(kind === "video" || !peaks) && (
            <div aria-hidden className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full rounded-full bg-rose-500" style={{ width: `${progress * 100}%` }} />
            </div>
          )}
          {kind === "video" &&
            CHECKED_FRAME_FRACTIONS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => seek(duration * f)}
                disabled={!duration}
                title={`Checked frame at ${formatTime(duration * f)}`}
                aria-label={`Go to checked frame at ${formatTime(duration * f)}`}
                className="absolute z-10 top-0 bottom-0 w-2 -ml-1 flex justify-center group"
                style={{ left: `${f * 100}%` }}
              >
                <span className="w-0.5 h-3 self-center rounded-full bg-yellow-400/80 group-hover:bg-yellow-300" />
              </button>
            ))}
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.05}
            value={Math.min(time, duration || 0)}
            onChange={(e) => seek(Number(e.target.value))}
            disabled={!duration}
            aria-label="Seek"
            aria-valuetext={`${formatTime(time)} of ${formatTime(duration)}`}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-default"
          />
        </div>
      </div>
      {kind === "audio" && waveError && <p className="text-[10px] text-gray-400">Waveform unavailable for this file.</p>}
    </div>
  );
}
