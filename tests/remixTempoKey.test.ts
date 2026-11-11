import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const m = await import(new URL("../lib/remix/audioMeasure.ts", import.meta.url).href);
const dnaSchema = await import(new URL("../lib/remix/dnaSchema.ts", import.meta.url).href);
const ap = await import(new URL("../lib/remix/audioPrompt.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const SR = m.MEASURE_SAMPLE_RATE;

const midiHz = (n: number) => 440 * 2 ** ((n - 69) / 12);
/** A small song: kick/snare on the beat plus a chord progression (MIDI notes). */
function song(bpm: number, chords: number[][], seconds: number, drums = true): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  const beat = 60 / bpm;
  let s = 1;
  const noise = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let b = 0; b < Math.floor(seconds / beat); b++) {
    const t0 = Math.round(b * beat * SR);
    if (drums) {
      if (b % 2 === 0) for (let i = 0; i < 0.12 * SR; i++) out[t0 + i] += 0.6 * Math.sin(2 * Math.PI * 70 * (i / SR)) * Math.exp(-i / (0.04 * SR));
      else for (let i = 0; i < 0.1 * SR; i++) out[t0 + i] += 0.3 * noise() * Math.exp(-i / (0.03 * SR));
    }
    const chord = chords[Math.floor(b / 4) % chords.length];
    for (let i = 0; i < Math.round(beat * SR) && t0 + i < out.length; i++) {
      const t = i / SR;
      const env = Math.min(1, i / 200) * Math.exp(-t / 1.5);
      out[t0 + i] += 0.25 * env * Math.sin(2 * Math.PI * midiHz(chord[0] - 12) * t);
      for (const n of chord) out[t0 + i] += 0.08 * env * Math.sin(2 * Math.PI * midiHz(n) * t);
    }
  }
  return out;
}
const F_MAJOR = [[65, 69, 72], [72, 76, 79], [74, 77, 81], [70, 74, 77]]; // F C Dm Bb
const A_MINOR = [[69, 72, 76], [65, 69, 72], [64, 68, 71], [69, 72, 76]]; // Am F E Am (harmonic minor)

test("measures a steady song's tempo and key", () => {
  const r = m.measureAudio(song(120, F_MAJOR, 30));
  assert.equal(r.tempo_bpm, 120);
  assert.match(r.key, /^F major/);
  assert.equal(r.method, "signal_analysis");
});

test("a minor-key song with its leading tone reads as minor", () => {
  const r = m.measureAudio(song(100, A_MINOR, 30));
  assert.equal(r.tempo_bpm, 100);
  assert.match(r.key, /A minor/);
});

test("refuses rather than guesses: too short, no beat, drums only, tempo change", () => {
  const short = m.measureAudio(song(120, F_MAJOR, 5));
  assert.equal(short.tempo_bpm, null);
  assert.equal(short.key, null);
  assert.match(short.notes[0], /Too short/);
  const silence = m.measureAudio(new Float32Array(SR * 20));
  assert.equal(silence.tempo_bpm, null);
  assert.equal(silence.key, null);
  const drums = m.measureAudio(song(96, [[60]], 30)); // drums + one note: a beat, no key
  assert.ok([96, 192].includes(drums.tempo_bpm) || drums.tempo_alternative_bpm === 192 || drums.tempo_bpm === 96);
  const change = new Float32Array(SR * 40);
  change.set(song(100, F_MAJOR, 20), 0);
  change.set(song(132, F_MAJOR, 20), SR * 20);
  assert.equal(m.measureAudio(change).tempo_bpm, null, "two tempos: not one number");
});

test("relative keys share notes: shown as a pair when they fit equally", () => {
  assert.equal(m.relativeKey("A minor"), "C major");
  assert.equal(m.relativeKey("D major"), "B minor");
  assert.equal(m.relativeKey("F# minor"), "A major");
  const ranked = [{ key: "D major", score: 0.84 }, { key: "B minor", score: 0.8 }, { key: "G major", score: 0.6 }];
  assert.equal(m.pickKey(ranked), "D major / B minor");
  assert.equal(m.pickKey([{ key: "D major", score: 0.9 }, { key: "B minor", score: 0.5 }, { key: "G major", score: 0.6 }]), "D major");
  assert.equal(m.pickKey([{ key: "D major", score: 0.9 }, { key: "A major", score: 0.88 }, { key: "B minor", score: 0.3 }]), null, "a close non-relative rival");
  assert.equal(m.pickKey([{ key: "D major", score: 0.5 }, { key: "B minor", score: 0.1 }]), null, "weak fit");
});

test("measured values are stored with audio DNA and validated", () => {
  const measured = { tempo_bpm: 92, tempo_alternative_bpm: 184, key: "A minor / C major", method: "signal_analysis", notes: [] };
  const ok = dnaSchema.parseAudioDna({ kind: "music", measured });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.dna.measured, measured);
  assert.equal(dnaSchema.parseAudioDna({ kind: "music", measured: { ...measured, method: "ai_guess" } }).ok, false);
  assert.match(dnaSchema.AUDIO_DNA_PROMPT, /Do NOT state tempo\/BPM or musical key/, "the model still never guesses them");
});

test("server-owned values can't be set by a creator's DNA edit", () => {
  const src = read("../lib/remix/projects.ts");
  assert.match(src, /\.select\("media_type, dna"\)/);
  assert.match(src, /const \{ measured: _m, analysis_basis: _b, \.\.\.edited \} = parsed\.dna/);
  assert.match(src, /measured: stored\.measured/);
});

test("analysis measures music only, and a measuring failure never fails the analysis", () => {
  const src = read("../lib/remix/dna.ts");
  assert.match(src, /parsed\.dna\.kind === "music" \|\| parsed\.dna\.kind === "mixed" \? await measureTempoAndKey\(bytes\)/);
  const fn = src.slice(src.indexOf("async function measureTempoAndKey"), src.indexOf("async function setStatus"));
  assert.match(fn, /try \{[\s\S]*\} catch \{[\s\S]*could not be measured/);
});

test("prompts use the measured tempo and key; a tempo change replaces the tempo", () => {
  const dna = { genre: "pop", style_tags: ["upbeat"], measured: { tempo_bpm: 92, key: "A minor / C major" } };
  assert.equal(ap.originalTagsFor(dna), "upbeat, pop, 92 bpm, a minor");
  const keep = ap.buildAceStepInput({ modify: { genre: "jazz" }, create: [], instruction: "" }, dna);
  assert.match(keep.tags, /jazz, 92 bpm, a minor/);
  const faster = ap.buildAceStepInput({ modify: { tempo: "faster, 120 bpm" }, create: [], instruction: "" }, dna);
  assert.doesNotMatch(faster.tags, /92 bpm/);
  assert.match(faster.tags, /a minor/);
  assert.equal(ap.originalTagsFor({ genre: "pop" }), "pop", "nothing invented when not measured");
});

test("the studio shows measured values read-only, with the reason when missing", () => {
  const ui = read("../app/remix/studio/[projectId]/ReferenceStack.tsx");
  assert.match(ui, /function MeasuredLine/);
  assert.match(ui, /title="Measured from the sound"/);
  assert.match(ui, /"tempo not measured"/);
  assert.match(ui, /\(or \$\{measured\.tempo_alternative_bpm\}\)/);
});
