// Waveform and time helpers for the studio timeline. Pure, so they're testable.

/** Peak level (0–1) of each of `bars` equal slices of the samples. */
export function waveformPeaks(samples: ArrayLike<number>, bars: number): number[] {
  const count = Math.max(1, Math.floor(bars));
  const size = samples.length / count;
  const peaks: number[] = [];
  let loudest = 0;
  for (let b = 0; b < count; b++) {
    let peak = 0;
    const end = Math.min(samples.length, Math.floor((b + 1) * size));
    for (let i = Math.floor(b * size); i < end; i++) {
      const v = Math.abs(samples[i]);
      if (v > peak) peak = v;
    }
    peaks.push(peak);
    if (peak > loudest) loudest = peak;
  }
  // Normalise so quiet tracks are still visible; silence stays flat.
  return loudest > 0 ? peaks.map((p) => p / loudest) : peaks;
}

/** 0:07 / 1:05 style time. */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
