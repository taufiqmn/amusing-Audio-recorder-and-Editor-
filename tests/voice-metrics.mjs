// Objective voice-quality measures used by the A/B tuning run (tests/ab-voice.mjs) and the tests.
// Every measure compares a processed signal `out` with a clean reference `ref` (same length, same
// time alignment, mono, any level). Speech frames are found on the reference, so a measure never
// depends on how well the processing itself detected speech.
import { fft, hann } from '../public/studio/js/engine/fft.js';

const N = 1024, HOP = 512;

function frames(x, fs) {
  const win = hann(N), K = N / 2 + 1, out = [];
  for (let s = 0; s + N <= x.length; s += HOP) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = x[s + i] * win[i];
    fft(re, im); const p = new Float64Array(K);
    for (let k = 0; k < K; k++) p[k] = re[k] * re[k] + im[k] * im[k];
    out.push(p);
  }
  return out;
}
const bandSum = (p, fs, lo, hi) => { let s = 0; const a = Math.max(1, Math.round((lo * N) / fs)), b = Math.min(p.length - 1, Math.round((hi * N) / fs)); for (let k = a; k <= b; k++) s += p[k]; return s; };
const db = (v) => 10 * Math.log10(v + 1e-30);

/** Frame-level activity from the reference: 0 = silence, 1 = speech, 2 = tail (first 300 ms after speech). */
function activity(R, fs) {
  const e = R.map((p) => db(bandSum(p, fs, 100, 8000)));
  const sorted = Float64Array.from(e).sort(); const top = sorted[Math.floor(sorted.length * 0.95)];
  const act = new Uint8Array(e.length); const tailN = Math.round((0.3 * fs) / HOP);
  for (let i = 0; i < e.length; i++) act[i] = e[i] > top - 30 ? 1 : 0;
  let since = 1e9;
  for (let i = 0; i < e.length; i++) { if (act[i] === 1) { since = 0; continue; } since++; if (since <= tailN && e[i] > top - 60) act[i] = 2; }
  return act;
}

/** Least-squares gain that matches out to ref on speech frames (so level never counts as quality). */
function matchGainDb(R, O, act, fs) {
  let a = 0, b = 0; for (let i = 0; i < act.length; i++) if (act[i] === 1) { a += bandSum(R[i], fs, 100, 8000); b += bandSum(O[i], fs, 100, 8000); }
  return db(a) - db(b);
}

/**
 * Measures (all on frames where the reference is speaking, after level matching):
 *  hfDb      energy 4–12 kHz relative to the 1–4 kHz mids, output minus reference (negative = duller, lost
 *            crispness). The mids, not the whole low band, so a warmth boost below 500 Hz does not count as dull.
 *  hfBandDb  same, per band (4–6, 6–8, 8–12 kHz)
 *  lsdLow    log-spectral distance 100 Hz–4 kHz (dB, lower = closer to the clean voice)
 *  lsdHigh   log-spectral distance 4–12 kHz
 *  warble    artifact score: how fast the per-band output/reference gain jumps between 10.7 ms frames
 *            on speech (dB, mean |Δ|). Musical noise, "underwater" and "robot" voices score high.
 *  tailDb    level of word tails and breaths (300 ms after speech) relative to the reference (negative = chopped)
 *  pauseDb   level in pauses relative to speech (dB; lower = more noise removed)
 */
export function voiceMeasures(ref, out, fs) {
  const R = frames(ref, fs), O = frames(out, fs); const n = Math.min(R.length, O.length);
  const act = activity(R, fs); const g = Math.pow(10, matchGainDb(R, O, act, fs) / 10);
  const edges = [100, 250, 500, 1000, 2000, 3000, 4000, 6000, 8000, 12000];
  let hfR = 0, hfO = 0, lfR = 0, lfO = 0; const bR = [0, 0, 0], bO = [0, 0, 0], HB = [[4000, 6000], [6000, 8000], [8000, 12000]];
  let lsdL = 0, lsdH = 0, cnt = 0, warb = 0, wcnt = 0, tailR = 0, tailO = 0, pauseO = 0, pn = 0, spO = 0;
  let prev = null;
  const kLo = Math.round((100 * N) / fs), k4 = Math.round((4000 * N) / fs), k12 = Math.min(N / 2, Math.round((12000 * N) / fs));
  for (let i = 0; i < n; i++) {
    const r = R[i], o = O[i];
    if (act[i] === 2) { tailR += bandSum(r, fs, 100, 8000); tailO += g * bandSum(o, fs, 100, 8000); }
    if (act[i] === 0) { pauseO += bandSum(o, fs, 100, 12000); pn++; }
    if (act[i] !== 1) { prev = null; continue; }
    spO += bandSum(o, fs, 100, 12000);
    lfR += bandSum(r, fs, 1000, 4000); lfO += g * bandSum(o, fs, 1000, 4000);
    hfR += bandSum(r, fs, 4000, 12000); hfO += g * bandSum(o, fs, 4000, 12000);
    HB.forEach(([a, b], j) => { bR[j] += bandSum(r, fs, a, b); bO[j] += g * bandSum(o, fs, a, b); });
    // smoothed log spectra (9 bins ≈ 420 Hz) so harmonics landing between bins don't dominate
    let sl = 0, sh = 0, cl = 0, ch = 0;
    for (let k = kLo; k < k12; k += 4) {
      let pr = 0, po = 0; for (let j = k; j < k + 4; j++) { pr += r[j]; po += g * o[j]; }
      const d = db(po) - db(pr); if (k < k4) { sl += d * d; cl++; } else { sh += d * d; ch++; }
    }
    lsdL += Math.sqrt(sl / cl); lsdH += Math.sqrt(sh / Math.max(1, ch)); cnt++;
    const gb = []; for (let j = 0; j + 1 < edges.length; j++) gb.push(db(g * bandSum(o, fs, edges[j], edges[j + 1])) - db(bandSum(r, fs, edges[j], edges[j + 1])));
    if (prev) { let s = 0; for (let j = 0; j < gb.length; j++) s += Math.abs(gb[j] - prev[j]); warb += s / gb.length; wcnt++; }
    prev = gb;
  }
  return {
    hfDb: db(hfO / lfO) - db(hfR / lfR),
    hfBandDb: HB.map((_, j) => db(bO[j] / lfO) - db(bR[j] / lfR)),
    lsdLow: lsdL / Math.max(1, cnt), lsdHigh: lsdH / Math.max(1, cnt),
    warble: warb / Math.max(1, wcnt),
    tailDb: tailR > 0 ? db(tailO / tailR) : 0,
    pauseDb: pn ? db(pauseO / pn) - db(spO / Math.max(1, cnt)) : -Infinity, // background in pauses relative to speech (lower = quieter)
    speechFrames: cnt,
  };
}

/** Energy 4–12 kHz relative to 1–4 kHz of one signal on its own loud frames (no reference needed). */
export function hfRatioDb(x, fs) {
  const F = frames(x, fs); const act = activity(F, fs); let hf = 0, lf = 0;
  for (let i = 0; i < F.length; i++) if (act[i] === 1) { hf += bandSum(F[i], fs, 4000, 12000); lf += bandSum(F[i], fs, 1000, 4000); }
  return db(hf / lf);
}

/**
 * Processing-artifact score that ignores how much noise is left: how fast the per-band gain the processor
 * applied (output / input) jumps between 10.7 ms frames on speech frames (dB, mean |Δ|). Smooth, natural
 * processing scores low; musical noise, warbling and "robotic" gain flutter score high. 0 = untouched.
 */
export function gainJitter(input, out, fs, ref = input) {
  const I = frames(input, fs), O = frames(out, fs), A = activity(frames(ref, fs), fs); const n = Math.min(I.length, O.length);
  const edges = [100, 250, 500, 1000, 2000, 3000, 4000, 6000, 8000, 12000];
  let prev = null, s = 0, c = 0;
  for (let i = 0; i < n; i++) {
    if (A[i] !== 1) { prev = null; continue; }
    const g = []; for (let j = 0; j + 1 < edges.length; j++) g.push(db(bandSum(O[i], fs, edges[j], edges[j + 1])) - db(bandSum(I[i], fs, edges[j], edges[j + 1])));
    if (prev) { let d = 0; for (let j = 0; j < g.length; j++) d += Math.abs(g[j] - prev[j]); s += d / g.length; c++; }
    prev = g;
  }
  return s / Math.max(1, c);
}

/** Energy gain (dB) of out over in, in the band lo–hi Hz, over the whole signal. */
export function bandGainDb(input, out, fs, lo, hi) {
  const I = frames(input, fs), O = frames(out, fs); let a = 0, b = 0;
  for (let i = 0; i < Math.min(I.length, O.length); i++) { a += bandSum(I[i], fs, lo, hi); b += bandSum(O[i], fs, lo, hi); }
  return db(b) - db(a);
}
