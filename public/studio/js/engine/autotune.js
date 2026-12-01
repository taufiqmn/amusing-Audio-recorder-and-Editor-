// Autotune: pitch correction for a solo vocal. Pure JavaScript, no DOM: runs in the job worker and in Node tests.
//
//  1. PitchTracker  YIN (de Cheveigné & Kawahara, 2002) on a 16 kHz copy, streaming, with voicing decisions,
//                   octave-jump repair and removal of very short voiced blips.
//  2. detectKey     pitch-class histogram of the voiced frames, correlated with the Krumhansl–Kessler
//                   major and minor key profiles (24 candidates).
//  3. correction    target note per frame (scale snap with hysteresis), retune speed (smoothing of the
//                   correction), amount, humanize (keeps vibrato) and reference pitch.
//  4. AutotuneRenderer  TD-PSOLA pitch shifting. Grains two analysis periods long are cut at pitch marks and
//                   laid down at the corrected pitch. The grains keep the spectral envelope, so formants stay
//                   where they were and the voice does not turn "chipmunk". Unvoiced sounds (s, t, breaths) are
//                   copied untouched. Streams: it only holds the voiced phrase being rendered.
//
// Output length always equals input length; the sample rate is not changed.
import { fft } from './fft.js';

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
export const hzToMidi = (f, ref = 440) => 69 + 12 * Math.log2(f / ref);
export const midiToHz = (m, ref = 440) => ref * Math.pow(2, (m - 69) / 12);
export const noteName = (m) => { const r = Math.round(m); return NOTE_NAMES[((r % 12) + 12) % 12] + (Math.floor(r / 12) - 1); };

/* ---------------- 1. YIN pitch tracker ---------------- */

/** Windowed-sinc low-pass FIR (Blackman), cutoff as a fraction of fs. */
function lowpassFIR(cut, taps) {
  const h = new Float32Array(taps), m = (taps - 1) / 2; let s = 0;
  for (let i = 0; i < taps; i++) { const t = i - m; const sinc = t === 0 ? 2 * cut : Math.sin(2 * Math.PI * cut * t) / (Math.PI * t); const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (taps - 1)); h[i] = sinc * w; s += h[i]; }
  for (let i = 0; i < taps; i++) h[i] /= s; return h;
}

export class PitchTracker {
  /**
   * fs: input rate. Options: fmin/fmax (Hz, default 65–1100 for singing), threshold (YIN absolute threshold).
   * push(mono Float32Array) any block size; finish() -> track.
   * track: { fs, hop, n (frames), time (sample index of each frame centre), f0 (Hz, 0 = unvoiced), conf (0..1), rms (dBFS), duration }
   */
  constructor(fs, { fmin = 65, fmax = 1100, threshold = 0.15 } = {}) {
    this.fs = fs; this.D = Math.max(1, Math.round(fs / 16000)); this.fa = fs / this.D;
    this.hopA = Math.max(1, Math.round(256 / this.D)); this.hop = this.hopA * this.D;
    this.tauMin = Math.max(2, Math.floor(this.fa / fmax)); this.tauMax = Math.ceil(this.fa / fmin);
    this.W = this.tauMax + 16; this.L = this.W + this.tauMax + 2;
    let N = 1; while (N < this.L + this.W) N <<= 1; this.N = N;
    this.thr = threshold;
    this.fir = this.D > 1 ? lowpassFIR(0.45 / this.D, 8 * this.D * 4 + 1) : null; this.firLat = this.fir ? (this.fir.length - 1) / 2 : 0;
    this.hist = new Float32Array(this.fir ? this.fir.length : 1); this.phase = 0; // decimator state
    this.buf = new Float32Array(1 << 16); this.bn = 0; this.base = 0; // decimated samples, base = index of buf[0]
    this.next = 0; this.f0 = []; this.conf = []; this.rms = []; this.nIn = 0;
    // the decimated stream is delayed by the FIR; the first frame centre sits at L/2 decimated samples
  }
  push(x) {
    this.nIn += x.length;
    // decimate by D with the FIR
    for (let i = 0; i < x.length; i++) {
      if (this.fir) { this.hist.copyWithin(0, 1); this.hist[this.hist.length - 1] = x[i]; if (++this.phase < this.D) continue; this.phase = 0; let s = 0; const h = this.fir, hs = this.hist; for (let k = 0; k < h.length; k++) s += h[k] * hs[k]; this._add(s); }
      else this._add(x[i]);
    }
    this._frames(false);
  }
  _add(v) { if (this.bn === this.buf.length) { const b = new Float32Array(this.buf.length * 2); b.set(this.buf); this.buf = b; } this.buf[this.bn++] = v; }
  _frames(final) {
    const { L, hopA } = this;
    while (true) {
      const start = this.next * hopA - this.base; // frame start inside buf
      if (start + L > this.bn) { if (!final) break; if (start >= this.bn) break; }
      const fr = new Float32Array(L); fr.set(this.buf.subarray(Math.max(0, start), Math.min(this.bn, start + L)));
      this._yin(fr); this.next++;
    }
    // drop consumed samples
    const keep = this.next * hopA - this.base; if (keep > 8192) { this.buf.copyWithin(0, keep, this.bn); this.bn -= keep; this.base += keep; }
  }
  _yin(fr) {
    const { W, N, tauMin, tauMax } = this;
    let e = 0; for (let i = 0; i < W; i++) e += fr[i] * fr[i];
    this.rms.push(10 * Math.log10(e / W + 1e-20));
    // r(τ) = Σ_{j<W} x_j x_{j+τ} through the FFT (cross-correlation of the first W samples with the frame)
    const ar = new Float64Array(N), ai = new Float64Array(N), br = new Float64Array(N), bi = new Float64Array(N);
    for (let i = 0; i < W; i++) ar[i] = fr[i]; for (let i = 0; i < fr.length; i++) br[i] = fr[i];
    fft(ar, ai); fft(br, bi);
    for (let k = 0; k < N; k++) { const r = ar[k] * br[k] + ai[k] * bi[k], im = ar[k] * bi[k] - ai[k] * br[k]; ar[k] = r; ai[k] = im; }
    fft(ar, ai, true);
    // squared-sum prefix for E_τ = Σ_{j<W} x_{j+τ}²
    const P = new Float64Array(fr.length + 1); for (let i = 0; i < fr.length; i++) P[i + 1] = P[i] + fr[i] * fr[i];
    const d = new Float64Array(tauMax + 2); let run = 0; d[0] = 1;
    for (let t = 1; t <= tauMax + 1; t++) { const v = P[W] + (P[t + W] - P[t]) - 2 * ar[t]; run += v; d[t] = run > 0 ? (v * t) / run : 1; }
    // first dip under the threshold, then down to its local minimum
    let tau = -1;
    for (let t = tauMin; t <= tauMax; t++) if (d[t] < this.thr) { while (t + 1 <= tauMax && d[t + 1] < d[t]) t++; tau = t; break; }
    if (tau < 0) { let m = Infinity; for (let t = tauMin; t <= tauMax; t++) if (d[t] < m) { m = d[t]; tau = t; } }
    // octave-up guard: a strong 2nd harmonic (e.g. sitting on the first formant) can dip under the threshold
    // at half the period. If 2× or 3× the lag is clearly more periodic, that is the real period.
    for (const k of [2, 3]) {
      const c = tau * k; if (c + 2 > tauMax) break;
      let b = c, r = Math.max(2, Math.round(0.06 * c)); for (let t = Math.max(tauMin, c - r); t <= Math.min(tauMax, c + r); t++) if (d[t] < d[b]) b = t;
      if (d[b] < 0.6 * d[tau] && d[tau] > 0.02) { tau = b; while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++; while (tau - 1 >= tauMin && d[tau - 1] < d[tau]) tau--; break; }
    }
    const a = d[tau];
    // parabolic interpolation of the dip
    let shift = 0; if (tau > 1 && tau <= tauMax) { const y0 = d[tau - 1], y1 = d[tau], y2 = d[tau + 1]; const den = y0 - 2 * y1 + y2; if (Math.abs(den) > 1e-12) shift = Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)); }
    this.f0.push(this.fa / (tau + shift)); this.conf.push(Math.max(0, Math.min(1, 1 - a)));
    this.ap = this.ap || []; this.ap.push(a);
  }
  finish() {
    // flush the decimator and the last frames (zero padding)
    const pad = new Float32Array(this.firLat * this.D + this.L * this.D); const n0 = this.nIn; this.push(pad); this.nIn = n0;
    this._frames(true);
    const n = Math.max(0, Math.ceil(this.nIn / this.hop));
    const f0 = new Float32Array(n), conf = new Float32Array(n), rms = new Float32Array(n), time = new Float64Array(n);
    // frame k (decimated start k·hopA, centre k·hopA + W/2 + τ/2 ≈ L/2) maps to input time (centre − FIR delay)·D
    const centre = this.L / 2;
    let maxR = -200; for (let k = 0; k < Math.min(n, this.rms.length); k++) maxR = Math.max(maxR, this.rms[k]);
    for (let k = 0; k < n; k++) {
      // the frame whose centre is closest to input sample k·hop
      const j = Math.round((k * this.hop / this.D + this.firLat / this.D - centre) / this.hopA);
      time[k] = k * this.hop;
      if (j < 0 || j >= this.f0.length) continue;
      rms[k] = this.rms[j];
      const voiced = this.ap[j] < 0.25 && this.rms[j] > Math.max(-60, maxR - 45);
      if (voiced) { f0[k] = this.f0[j]; conf[k] = this.conf[j]; }
    }
    cleanTrack(f0, Math.round((0.04 * this.fs) / this.hop));
    return { fs: this.fs, hop: this.hop, n, time, f0, conf, rms, duration: this.nIn / this.fs };
  }
}

/** Octave-jump repair against a running median, and removal of voiced runs shorter than minRun frames. */
function cleanTrack(f0, minRun) {
  const n = f0.length, m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = f0[i] > 0 ? 12 * Math.log2(f0[i] / 440) : NaN;
  const med = (i) => { const v = []; for (let j = Math.max(0, i - 7); j <= Math.min(n - 1, i + 7); j++) if (!isNaN(m[j])) v.push(m[j]); v.sort((a, b) => a - b); return v.length ? v[v.length >> 1] : NaN; };
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) {
    if (isNaN(m[i])) continue; const md = med(i); if (isNaN(md)) continue;
    const d = m[i] - md; if (Math.abs(d) > 8) { const k = Math.round(d / 12); if (k) { m[i] -= 12 * k; f0[i] = 440 * Math.pow(2, m[i] / 12); } }
  }
  for (let i = 0; i < n;) {
    if (!(f0[i] > 0)) { i++; continue; }
    let j = i; while (j < n && f0[j] > 0) j++;
    if (j - i < minRun) for (let k = i; k < j; k++) f0[k] = 0;
    i = j;
  }
}

/* ---------------- 2. Key detection ---------------- */

const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** Returns { key (0 = C … 11 = B), scale ('major' | 'minor'), name, confidence (0..1 correlation), histogram }. */
export function detectKey(track, ref = 440) {
  const h = new Float64Array(12); let tot = 0;
  for (let i = 0; i < track.n; i++) { if (!(track.f0[i] > 0)) continue; const pc = ((Math.round(hzToMidi(track.f0[i], ref)) % 12) + 12) % 12; const w = 0.5 + track.conf[i]; h[pc] += w; tot += w; }
  if (!tot) return { key: 0, scale: 'chromatic', name: 'not enough singing found', confidence: 0, histogram: Array.from(h) };
  const corr = (prof, rot) => { let ma = 0, mb = 0; for (let i = 0; i < 12; i++) { ma += h[i]; mb += prof[i]; } ma /= 12; mb /= 12; let num = 0, da = 0, db = 0; for (let i = 0; i < 12; i++) { const a = h[(i + rot) % 12] - ma, b = prof[i] - mb; num += a * b; da += a * a; db += b * b; } return num / Math.sqrt(da * db || 1); };
  let best = { r: -2 };
  for (let k = 0; k < 12; k++) for (const [scale, prof] of [['major', KK_MAJOR], ['minor', KK_MINOR]]) { const r = corr(prof, k); if (r > best.r) best = { r, key: k, scale }; }
  return { key: best.key, scale: best.scale, name: `${NOTE_NAMES[best.key]} ${best.scale}`, confidence: Math.max(0, best.r), histogram: Array.from(h, (v) => v / tot) };
}

/* ---------------- 3. Correction curve ---------------- */

export const AUTOTUNE_DEFAULTS = { key: 0, scale: 'chromatic', ref: 440, retuneMs: 60, amount: 100, humanize: 30 };

/** Nearest note of the scale to midi value m. */
export function snapToScale(m, key, scale) {
  const pcs = SCALES[scale] || SCALES.chromatic; let best = Math.round(m), bd = Infinity;
  for (let o = Math.floor(m) - 2; o <= Math.ceil(m) + 2; o++) { const pc = ((o - key) % 12 + 12) % 12; if (!pcs.includes(pc)) continue; const d = Math.abs(m - o); if (d < bd) { bd = d; best = o; } }
  return best;
}

/**
 * params: key, scale, ref (Hz), retuneMs (0 = instant "hard tune"), amount (0–100 %), humanize (0–100 %, keeps vibrato).
 * Returns per-frame { detected, target, corrected } in MIDI (NaN when unvoiced) and ratio (pitch shift factor, 1 = none).
 */
export function correctionCurve(track, params = {}) {
  const p = { ...AUTOTUNE_DEFAULTS, ...params }; const n = track.n, dt = track.hop / track.fs;
  const amount = Math.max(0, Math.min(1, p.amount / 100)), hum = Math.max(0, Math.min(1, p.humanize / 100));
  const det = new Float64Array(n), slow = new Float64Array(n), target = new Float64Array(n), corrected = new Float64Array(n), ratio = new Float64Array(n).fill(1);
  for (let i = 0; i < n; i++) det[i] = track.f0[i] > 0 ? hzToMidi(track.f0[i], p.ref) : NaN;
  // the "intended" note line without vibrato: zero-phase smoothing (≈ 120 ms) inside each voiced run
  const av = Math.exp(-dt / 0.12);
  for (let i = 0; i < n;) {
    if (isNaN(det[i])) { slow[i] = NaN; i++; continue; }
    let j = i; while (j < n && !isNaN(det[j])) j++;
    // start from the median of the first ~150 ms, so a scoop or a vibrato peak at the onset does not pick the note
    const head = Array.from(det.subarray(i, Math.min(j, i + Math.max(1, Math.round(0.15 / dt))))).sort((a, b) => a - b);
    let s = head[head.length >> 1]; for (let k = i; k < j; k++) { s = av * s + (1 - av) * det[k]; slow[k] = s; }
    s = slow[j - 1]; for (let k = j - 1; k >= i; k--) { s = av * s + (1 - av) * slow[k]; slow[k] = s; }
    i = j;
  }
  const ar = p.retuneMs > 0 ? Math.exp(-dt / (p.retuneMs / 1000)) : 0;
  let prev = NaN, off = 0;
  for (let i = 0; i < n; i++) {
    if (isNaN(det[i])) { target[i] = corrected[i] = NaN; prev = NaN; off = 0; continue; }
    const base = hum * slow[i] + (1 - hum) * det[i];
    // the note is chosen from the smoothed line (no vibrato, no onset glide), with a little hysteresis
    // so a voice sitting near the middle of two notes does not flip between them
    let t = snapToScale(slow[i], p.key, p.scale);
    if (!isNaN(prev) && t !== prev && Math.abs(slow[i] - prev) < 0.5 + 0.08 && snapToScale(prev, p.key, p.scale) === prev) t = prev;
    target[i] = t; prev = t;
    const o = t - base; off = ar * off + (1 - ar) * o; // retune speed: how fast the correction follows
    corrected[i] = det[i] + amount * off; ratio[i] = Math.pow(2, (amount * off) / 12);
  }
  return { detected: det, target, corrected, ratio, params: p };
}

/* ---------------- 4. TD-PSOLA renderer (streaming) ---------------- */

function cubic(x, i, f) { // Catmull-Rom between x[i] and x[i+1]
  const a = x[i - 1] ?? 0, b = x[i] ?? 0, c = x[i + 1] ?? 0, d = x[i + 2] ?? 0;
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}

export class AutotuneRenderer {
  /** fs, nCh, track (PitchTracker result), curve (correctionCurve result). push(chs) -> chs out (may be empty); finish() -> rest. */
  constructor(fs, nCh, track, curve) {
    this.fs = fs; this.nCh = nCh; this.track = track; this.curve = curve; this.total = Math.round(track.duration * fs);
    this.maxT = Math.ceil(fs / 60); this.margin = 2 * this.maxT + 64; this.fade = Math.round(0.008 * fs);
    // voiced runs (in samples) that actually need shifting
    this.runs = []; const hop = track.hop;
    for (let i = 0; i < track.n;) {
      if (!(track.f0[i] > 0)) { i++; continue; }
      let j = i, need = false; while (j < track.n && track.f0[j] > 0) { if (Math.abs(curve.ratio[j] - 1) > 1e-6) need = true; j++; }
      if (need) this.runs.push([Math.max(0, Math.round((i - 0.5) * hop)), Math.min(this.total, Math.round((j - 0.5) * hop))]);
      i = j;
    }
    this.ri = 0; this.buf = Array.from({ length: nCh }, () => new Float32Array(1 << 16)); this.bn = 0; this.base = 0; this.out = 0;
  }
  _append(chs) {
    const n = chs[0].length;
    if (this.bn + n > this.buf[0].length) { let L = this.buf[0].length; while (this.bn + n > L) L *= 2; this.buf = this.buf.map((b) => { const c = new Float32Array(L); c.set(b.subarray(0, this.bn)); return c; }); }
    for (let c = 0; c < this.nCh; c++) this.buf[c].set(chs[c], this.bn); this.bn += n;
  }
  push(chs) { this._append(chs); return this._emit(false); }
  finish() { return this._emit(true); }
  _emit(final) {
    const avail = this.base + this.bn, parts = [];
    const copy = (to) => { if (to <= this.out) return; parts.push(this.buf.map((b) => b.slice(this.out - this.base, to - this.base))); this.out = to; };
    while (this.out < this.total) {
      const run = this.runs[this.ri];
      if (!run) { copy(Math.min(avail, this.total)); break; }
      if (this.out < run[0]) { copy(Math.min(run[0], avail)); if (this.out < run[0]) break; }
      if (!final && avail < Math.min(this.total, run[1] + this.margin)) break;
      parts.push(this._render(run[0], run[1])); this.out = run[1]; this.ri++;
    }
    // keep only what a later run may still need
    const keepFrom = Math.max(this.base, this.out - this.margin), d = keepFrom - this.base;
    if (d > 1 << 15) { for (const b of this.buf) b.copyWithin(0, d, this.bn); this.bn -= d; this.base = keepFrom; }
    if (!parts.length) return Array.from({ length: this.nCh }, () => new Float32Array(0));
    const n = parts.reduce((a, p) => a + p[0].length, 0); const o = Array.from({ length: this.nCh }, () => new Float32Array(n)); let k = 0;
    for (const p of parts) { for (let c = 0; c < this.nCh; c++) o[c].set(p[c], k); k += p[0].length; }
    return o;
  }
  /** Value of a per-frame array at sample t (linear interpolation). */
  _at(arr, t) { const x = t / this.track.hop, i = Math.floor(x), f = x - i; const a = arr[Math.max(0, Math.min(arr.length - 1, i))], b = arr[Math.max(0, Math.min(arr.length - 1, i + 1))]; return a + (b - a) * f; }
  _f0(t) { // analysis pitch, falling back to the nearest voiced frame
    const tr = this.track, i = Math.max(0, Math.min(tr.n - 1, Math.round(t / tr.hop)));
    if (tr.f0[i] > 0) { const j = Math.max(0, Math.min(tr.n - 1, Math.floor(t / tr.hop))), k = Math.min(tr.n - 1, j + 1); if (tr.f0[j] > 0 && tr.f0[k] > 0) return this._at(tr.f0, t); return tr.f0[i]; }
    for (let d = 1; d < tr.n; d++) { if (i - d >= 0 && tr.f0[i - d] > 0) return tr.f0[i - d]; if (i + d < tr.n && tr.f0[i + d] > 0) return tr.f0[i + d]; }
    return 200;
  }
  _render(s, e) {
    const fs = this.fs, nCh = this.nCh, lo = Math.max(0, s - this.margin), hi = Math.min(this.total, e + this.margin);
    const X = this.buf.map((b) => b.subarray(lo - this.base, hi - this.base)); const L = hi - lo;
    // mono guide for the pitch marks
    const g = new Float32Array(L); for (const x of X) for (let i = 0; i < L; i++) g[i] += x[i] / nCh;
    // analysis marks: waveform peaks one period apart, from just before s to just after e
    const marks = [], per = [];
    let T0 = fs / this._f0(s), m = Math.max(0, s - lo - Math.round(T0)), best = m;
    for (let i = m; i < Math.min(L, m + Math.round(T0)); i++) if (g[i] > g[best]) best = i;
    m = best;
    while (m < Math.min(L, e - lo + this.maxT)) {
      const T = fs / this._f0(m + lo); marks.push(m); per.push(T);
      const c = m + T, r = Math.max(2, Math.round(0.2 * T)); let b = Math.round(c);
      for (let i = Math.max(m + 1, Math.round(c) - r); i <= Math.min(L - 1, Math.round(c) + r); i++) if (g[i] > g[b] || b >= L) b = i;
      if (b <= m) b = Math.round(c);
      m = b;
    }
    const acc = Array.from({ length: nCh }, () => new Float64Array(L)), wsum = new Float64Array(L);
    if (marks.length) {
      // synthesis marks at the corrected pitch, each taking the grain of the nearest analysis mark
      let ts = marks[0], ai = 0;
      while (ts < e - lo + this.maxT && ts < L) {
        const tAbs = ts + lo, ratio = this._at(this.curve.ratio, tAbs), Tsyn = fs / (this._f0(tAbs) * ratio);
        while (ai + 1 < marks.length && Math.abs(marks[ai + 1] - ts) <= Math.abs(marks[ai] - ts)) ai++;
        const ma = marks[ai], Ta = per[ai], n0 = Math.ceil(ts - Ta), n1 = Math.floor(ts + Ta);
        for (let n = Math.max(0, n0); n <= Math.min(L - 1, n1); n++) {
          const pos = n - ts, w = 0.5 + 0.5 * Math.cos((Math.PI * pos) / Ta); const src = ma + pos, i = Math.floor(src), f = src - i;
          if (i < 1 || i + 2 >= L) continue;
          for (let c = 0; c < nCh; c++) acc[c][n] += w * cubic(X[c], i, f);
          wsum[n] += w;
        }
        ts += Tsyn;
      }
    }
    // crossfade from the original at the run edges, normalise the overlap-add
    const n = e - s, out = Array.from({ length: nCh }, () => new Float32Array(n)), F = Math.min(this.fade, n >> 1);
    for (let i = 0; i < n; i++) {
      const k = s - lo + i, v = Math.min(1, (i + 0.5) / Math.max(1, F), (n - i - 0.5) / Math.max(1, F)), ws = wsum[k];
      for (let c = 0; c < nCh; c++) { const y = ws > 0.25 ? acc[c][k] / ws : X[c][k]; out[c][i] = v * y + (1 - v) * X[c][k]; }
    }
    return out;
  }
}

/** Whole-buffer convenience (tests, short clips): returns { out, track, curve, key }. */
export function autotune(chs, fs, params = {}, track = null) {
  if (!track) { const t = new PitchTracker(fs); t.push(chs.length === 1 ? chs[0] : chs[0].map((v, i) => (v + chs[1][i]) / 2)); track = t.finish(); }
  const key = detectKey(track, params.ref ?? 440);
  const p = { ...params }; if (p.key === 'auto' || p.key === undefined && p.autoKey) { p.key = key.key; p.scale = p.scale === 'chromatic' ? 'chromatic' : key.scale; }
  const curve = correctionCurve(track, p); const r = new AutotuneRenderer(fs, chs.length, track, curve);
  const a = r.push(chs), b = r.finish(); const out = chs.map((_, c) => { const o = new Float32Array(chs[0].length); o.set(a[c]); o.set(b[c], a[c].length); return o; });
  return { out, track, curve, key };
}
