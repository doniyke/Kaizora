// Measures tempo (BPM) and musical key from the audio signal itself (§5 Audio
// DNA "tempo, key … where supported"). Pure signal processing on mono PCM, no
// AI guess. A value is only reported when it is stable across the track;
// otherwise it is null ("not measured reliably"), never a guess.

export const MEASURE_SAMPLE_RATE = 22050;
/** Analyse at most this much audio (from the start). */
export const MEASURE_MAX_SECONDS = 120;
const MIN_SECONDS = 8;

export type AudioMeasurement = {
  tempo_bpm: number | null;
  /** Double the tempo, when the beat could equally be felt that fast. */
  tempo_alternative_bpm: number | null;
  /** e.g. "A minor", or "D major / B minor" when the two (same notes) fit equally; null when not reliable. */
  key: string | null;
  method: "signal_analysis";
  /** Why a value is missing, shown to the creator. */
  notes: string[];
};

// ── FFT (in-place, radix-2) ─────────────────────────────────

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** Magnitude spectra of Hann-windowed frames. */
function spectrogram(pcm: Float32Array, size: number, hop: number): Float64Array[] {
  const window = new Float64Array(size).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const frames: Float64Array[] = [];
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let start = 0; start + size <= pcm.length; start += hop) {
    for (let i = 0; i < size; i++) {
      re[i] = pcm[start + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    const mag = new Float64Array(size / 2);
    for (let k = 0; k < size / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
    frames.push(mag);
  }
  return frames;
}

// ── Tempo ───────────────────────────────────────────────────

const TEMPO_FRAME = 1024;
const TEMPO_HOP = 256;
const ENVELOPE_RATE = MEASURE_SAMPLE_RATE / TEMPO_HOP; // ~86 per second
const BPM_MIN = 60;
const BPM_MAX = 200;

/** Spectral-flux onset strength: how much new energy starts in each frame. */
export function onsetEnvelope(pcm: Float32Array): Float64Array {
  const frames = spectrogram(pcm, TEMPO_FRAME, TEMPO_HOP).map((m) => m.map((v) => Math.log1p(100 * v)));
  const env = new Float64Array(frames.length);
  for (let t = 1; t < frames.length; t++) {
    let flux = 0;
    for (let k = 0; k < frames[t].length; k++) flux += Math.max(0, frames[t][k] - frames[t - 1][k]);
    env[t] = flux;
  }
  // Remove the slow trend so only the beats remain.
  const half = Math.round(ENVELOPE_RATE * 0.25);
  const out = new Float64Array(env.length);
  for (let t = 0; t < env.length; t++) {
    let sum = 0;
    let n = 0;
    for (let u = Math.max(0, t - half); u <= Math.min(env.length - 1, t + half); u++) {
      sum += env[u];
      n++;
    }
    out[t] = Math.max(0, env[t] - sum / n);
  }
  return out;
}

/** Best tempo for an onset envelope, with how clearly it stands out. */
export function tempoFromEnvelope(env: Float64Array): { bpm: number; clarity: number; doubleRatio: number } | null {
  const minLag = Math.floor((60 * ENVELOPE_RATE) / BPM_MAX);
  const maxLag = Math.ceil((60 * ENVELOPE_RATE) / BPM_MIN);
  if (env.length < maxLag * 4) return null;
  const mean = env.reduce((a, b) => a + b, 0) / env.length;
  const x = env.map((v) => v - mean);
  const ac = new Float64Array(maxLag * 2 + 2);
  for (let lag = 0; lag < ac.length; lag++) {
    let s = 0;
    for (let t = lag; t < x.length; t++) s += x[t] * x[t - lag];
    ac[lag] = s / (x.length - lag);
  }
  if (ac[0] <= 0) return null;

  // Score each lag by its self-similarity, weighted gently towards common
  // tempos (log-normal around 120 BPM) so half/double readings are rarer.
  let best = -Infinity;
  let bestLag = 0;
  const scores: number[] = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * ENVELOPE_RATE) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 1.0) ** 2);
    const score = ac[lag] * prior;
    scores.push(score);
    if (score > best) {
      best = score;
      bestLag = lag;
    }
  }
  if (best <= 0) return null;
  // Parabolic refinement between neighbouring lags.
  const y0 = ac[bestLag - 1];
  const y1 = ac[bestLag];
  const y2 = ac[bestLag + 1];
  const denom = y0 - 2 * y1 + y2;
  const offset = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom)) : 0;
  const bpm = (60 * ENVELOPE_RATE) / (bestLag + offset);
  const positive = scores.filter((s) => s > 0);
  const avg = positive.reduce((a, b) => a + b, 0) / Math.max(1, positive.length);
  const half = Math.round((bestLag + offset) / 2);
  const doubleRatio = half >= minLag && ac[bestLag] > 0 ? ac[half] / ac[bestLag] : 0;
  return { bpm, clarity: avg > 0 ? best / avg : 0, doubleRatio };
}

// ── Key ─────────────────────────────────────────────────────

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
// Krumhansl–Kessler key profiles.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const KEY_FRAME = 4096;
const KEY_HOP = 2048;

/** Energy per pitch class (C … B) over the whole signal. */
export function chroma(pcm: Float32Array): number[] {
  const totals = new Array(12).fill(0);
  const binHz = MEASURE_SAMPLE_RATE / KEY_FRAME;
  for (const mag of spectrogram(pcm, KEY_FRAME, KEY_HOP)) {
    const frame = new Array(12).fill(0);
    for (let k = Math.ceil(60 / binHz); k < Math.min(mag.length, Math.floor(2100 / binHz)); k++) {
      const midi = 69 + 12 * Math.log2((k * binHz) / 440);
      const nearest = Math.round(midi);
      if (Math.abs(midi - nearest) > 0.35) continue; // between notes: noise
      frame[((nearest % 12) + 12) % 12] += Math.sqrt(mag[k]);
    }
    const sum = frame.reduce((a, b) => a + b, 0);
    if (sum > 0) frame.forEach((v, i) => (totals[i] += v / sum));
  }
  return totals;
}

function correlation(a: number[], b: number[]): number {
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** All 24 keys ranked by how well the pitch-class energy fits them. */
export function rankKeys(pitchClasses: number[]): Array<{ key: string; score: number }> {
  const ranked: Array<{ key: string; score: number }> = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    const rotate = (p: number[]) => p.map((_, i) => p[(i - tonic + 12) % 12]);
    ranked.push({ key: `${NOTE_NAMES[tonic]} major`, score: correlation(pitchClasses, rotate(MAJOR)) });
    ranked.push({ key: `${NOTE_NAMES[tonic]} minor`, score: correlation(pitchClasses, rotate(MINOR)) });
  }
  return ranked.sort((a, b) => b.score - a.score);
}

// ── Whole-track measurement ─────────────────────────────────

const TEMPO_MIN_CLARITY = 1.5;
/** Every section must agree within this fraction for the tempo to count. */
const TEMPO_AGREEMENT = 0.04;
/** Above this, double the tempo fits too: both are shown, not one guessed. */
const DOUBLE_TEMPO_RATIO = 0.3;
const KEY_MIN_SCORE = 0.6;
/** The best key (or relative pair) must beat every other key by this much. */
const KEY_MIN_MARGIN = 0.05;
/** A relative major/minor this close to the best is shown alongside it. */
const RELATIVE_KEY_MARGIN = 0.2;

function sections(pcm: Float32Array, count: number): Float32Array[] {
  const len = Math.floor(pcm.length / count);
  return Array.from({ length: count }, (_, i) => pcm.subarray(i * len, (i + 1) * len));
}

/** "A minor" ↔ "C major": the same notes, a different home note. */
export function relativeKey(key: string): string {
  const [note, mode] = key.split(" ");
  const i = NOTE_NAMES.indexOf(note);
  return mode === "major" ? `${NOTE_NAMES[(i + 9) % 12]} minor` : `${NOTE_NAMES[(i + 3) % 12]} major`;
}

/** The key (or relative pair) that clearly fits best, or null. */
export function pickKey(ranked: Array<{ key: string; score: number }>): string | null {
  const [best] = ranked;
  if (!best || best.score < KEY_MIN_SCORE) return null;
  const relative = ranked.find((r) => r.key === relativeKey(best.key))!;
  const pair = best.score - relative.score <= RELATIVE_KEY_MARGIN;
  const rival = ranked.find((r) => r.key !== best.key && (!pair || r.key !== relative.key))!;
  if (best.score - rival.score < KEY_MIN_MARGIN) return null;
  return pair ? `${best.key} / ${relative.key}` : best.key;
}

const sameKey = (a: string | null, b: string | null) =>
  Boolean(a && b && a.split(" / ").some((k) => b.split(" / ").includes(k)));

/**
 * Tempo and key, each only when stable: the whole track and its thirds must
 * agree. Anything less is reported as not measured, with the reason.
 */
export function measureAudio(pcm: Float32Array): AudioMeasurement {
  const notes: string[] = [];
  const seconds = pcm.length / MEASURE_SAMPLE_RATE;
  if (seconds < MIN_SECONDS) {
    return {
      tempo_bpm: null, tempo_alternative_bpm: null, key: null, method: "signal_analysis",
      notes: [`Too short to measure (under ${MIN_SECONDS} seconds).`],
    };
  }
  const clip = pcm.subarray(0, Math.min(pcm.length, MEASURE_MAX_SECONDS * MEASURE_SAMPLE_RATE));
  const parts = sections(clip, clip.length / MEASURE_SAMPLE_RATE >= 3 * MIN_SECONDS ? 3 : 1);

  // Tempo
  let tempo: number | null = null;
  let alternative: number | null = null;
  const whole = tempoFromEnvelope(onsetEnvelope(clip));
  if (!whole || whole.clarity < TEMPO_MIN_CLARITY) {
    notes.push("Tempo: no steady beat found.");
  } else {
    const agree = parts.every((p) => {
      const t = tempoFromEnvelope(onsetEnvelope(p));
      return t && Math.abs(t.bpm - whole.bpm) / whole.bpm <= TEMPO_AGREEMENT;
    });
    if (agree) {
      tempo = Math.round(whole.bpm);
      if (whole.doubleRatio >= DOUBLE_TEMPO_RATIO && 2 * whole.bpm <= 2 * BPM_MAX) alternative = Math.round(2 * whole.bpm);
    } else {
      notes.push("Tempo: the beat changes or is unclear across the track.");
    }
  }

  // Key
  const key = pickKey(rankKeys(chroma(clip)));
  let stableKey: string | null = null;
  if (!key) {
    notes.push("Key: no clear key (it may change, or the track may be atonal or mostly drums/speech).");
  } else if (parts.length > 1 && parts.filter((p) => sameKey(pickKey(rankKeys(chroma(p))), key)).length < 2) {
    notes.push("Key: the key seems to change across the track.");
  } else {
    stableKey = key;
  }

  return { tempo_bpm: tempo, tempo_alternative_bpm: alternative, key: stableKey, method: "signal_analysis", notes };
}
