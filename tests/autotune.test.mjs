// Autotune engine checks: pitch accuracy (±5 cents), length, formants, key detection, streaming, pass-through.
import fs from 'node:fs';
import { PitchTracker, detectKey, correctionCurve, AutotuneRenderer, autotune, hzToMidi, midiToHz, snapToScale, NOTE_NAMES } from '../public/studio/js/engine/autotune.js';
import { fft } from '../public/studio/js/engine/fft.js';

const FS = 48000; const results = []; let fails = 0;
const check = (id, name, ok, measured, threshold) => { results.push({ id, name, pass: !!ok, measured, threshold }); if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} [${id}] ${name}: ${measured} (need ${threshold})`); };
console.log('Autotune');

/* ---- independent pitch measure: zero-padded FFT peak of the fundamental, Gaussian interpolation ---- */
function measureHz(x, a, b, guessHz) {
  const n = b - a, N = 1 << Math.ceil(Math.log2(n * 8)); const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < n; i++) re[i] = x[a + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  fft(re, im); const k0 = Math.floor((guessHz * 0.93 * N) / FS), k1 = Math.ceil((guessHz * 1.07 * N) / FS); let k = k0;
  const mag = (j) => Math.log(Math.hypot(re[j], im[j]) + 1e-20);
  for (let j = k0; j <= k1; j++) if (mag(j) > mag(k)) k = j;
  const y0 = mag(k - 1), y1 = mag(k), y2 = mag(k + 1); const d = (0.5 * (y0 - y2)) / (y0 - 2 * y1 + y2);
  return ((k + d) * FS) / N;
}
const cents = (f, ref) => 1200 * Math.log2(f / ref);

/* ---- fixtures ---- */
function sine(hz, sec, amp = 0.3) { const n = Math.round(sec * FS), x = new Float32Array(n); let ph = 0; for (let i = 0; i < n; i++) { const env = Math.min(1, i / 2400, (n - i) / 2400); x[i] = amp * env * Math.sin(ph); ph += (2 * Math.PI * hz) / FS; } return x; }
function sweep(f1, f2, sec, amp = 0.3) { const n = Math.round(sec * FS), x = new Float32Array(n); let ph = 0; for (let i = 0; i < n; i++) { const f = f1 * Math.pow(f2 / f1, i / n); x[i] = amp * Math.min(1, i / 2400, (n - i) / 2400) * Math.sin(ph); ph += (2 * Math.PI * f) / FS; } return { x, f: (i) => f1 * Math.pow(f2 / f1, i / n) }; }
function resonate(x, f, bw) { const y = new Float32Array(x.length); let y1 = 0, y2 = 0; const r = Math.exp((-Math.PI * bw) / FS), a1 = 2 * r * Math.cos((2 * Math.PI * f) / FS), a2 = -r * r; for (let i = 0; i < x.length; i++) { const v = (1 - r) * x[i] + a1 * y1 + a2 * y2; y2 = y1; y1 = v; y[i] = v; } return y; }
/** A sung vowel: glottal pulses at hz (with vibrato in cents at 5.5 Hz), /a/ formants, breathy onset. */
function sungNote(hz, sec, { vibCents = 0, formants = [[700, 110], [1220, 120], [2600, 160]] } = {}) {
  const n = Math.round(sec * FS), src = new Float32Array(n); let ph = 0;
  for (let i = 0; i < n; i++) { const t = i / FS, f = hz * Math.pow(2, (vibCents / 1200) * Math.sin(2 * Math.PI * 5.5 * t)); ph += f / FS; if (ph >= 1) ph -= 1; src[i] = ph < 0.4 ? Math.sin((Math.PI * ph) / 0.4) : ph < 0.6 ? Math.cos((Math.PI * (ph - 0.4)) / 0.4) - 1 : 0; }
  const d = new Float32Array(n); for (let i = 1; i < n; i++) d[i] = src[i] - src[i - 1];
  const y = new Float32Array(n); formants.forEach(([f, bw], k) => { const r = resonate(d, f, bw); for (let i = 0; i < n; i++) y[i] += r[i] * [1, 0.6, 0.3][k]; });
  let pk = 0; for (const v of y) pk = Math.max(pk, Math.abs(v)); for (let i = 0; i < n; i++) y[i] *= (0.4 / pk) * Math.min(1, i / 4800, (n - i) / 4800);
  return y;
}
const HARD = { scale: 'chromatic', key: 0, retuneMs: 0, amount: 100, humanize: 0 };

/* ---- 1. detuned steady notes land on the note (sine and sung) ---- */
for (const hz of [450, 300, 196 * Math.pow(2, 40 / 1200), 523.25 * Math.pow(2, -35 / 1200)]) {
  const x = sine(hz, 2); const { out } = autotune([x], FS, HARD); const tgt = midiToHz(Math.round(hzToMidi(hz)));
  const f = measureHz(out[0], 24000, 72000, tgt);
  check('AT/SINE', `sine ${hz.toFixed(1)} Hz (${cents(hz, tgt) > 0 ? '+' : ''}${cents(hz, tgt).toFixed(0)} c from ${NOTE_NAMES[Math.round(hzToMidi(hz)) % 12]}) corrected`, Math.abs(cents(f, tgt)) <= 5, `${f.toFixed(2)} Hz, ${cents(f, tgt).toFixed(2)} cents`, '±5 cents');
  check('AT/LEN', `length unchanged, sine ${hz.toFixed(0)} Hz`, out[0].length === x.length, `${out[0].length}/${x.length}`, 'equal');
}
{
  const hz = 220 * Math.pow(2, 30 / 1200), x = sungNote(hz, 3); const { out, track } = autotune([x], FS, HARD);
  const f = measureHz(out[0], 36000, 120000, 220);
  check('AT/SUNG', 'sung A3 +30 c, hard tune', Math.abs(cents(f, 220)) <= 5, `${f.toFixed(2)} Hz, ${cents(f, 220).toFixed(2)} cents`, '±5 cents');
  let v = 0, c = 0; for (let i = 0; i < track.n; i++) if (track.f0[i] > 0) { v += Math.abs(cents(track.f0[i], hz)); c++; }
  check('AT/DETECT', 'YIN detects the sung note', c > 0.8 * track.n && v / c < 5, `${(100 * c / track.n).toFixed(0)}% voiced, mean error ${(v / c).toFixed(2)} cents`, '> 80% voiced, < 5 cents');
}

/* ---- 2. sweep: every note plateau lands within ±5 cents ---- */
{
  const { x } = sweep(220, 440, 6); const { out, curve, track } = autotune([x], FS, HARD);
  let worst = 0, notes = 0;
  // plateaus: runs of the same target ≥ 80 ms; measure the middle part
  for (let i = 0; i < track.n;) { const t = curve.target[i]; let j = i + 1; while (j < track.n && curve.target[j] === t) j++;
    const a = Math.round((i + 0.25 * (j - i)) * track.hop), b = Math.round((j - 0.25 * (j - i)) * track.hop);
    if (!isNaN(t) && (j - i) * track.hop >= 0.08 * FS && b - a > 2400) { const tgt = midiToHz(t); const f = measureHz(out[0], a, b, tgt); worst = Math.max(worst, Math.abs(cents(f, tgt))); notes++; }
    i = j; }
  check('AT/SWEEP', `sine sweep 220→440 Hz, hard tune: worst note of ${notes}`, notes >= 10 && worst <= 5, `${worst.toFixed(2)} cents`, '±5 cents, ≥ 10 notes');
  check('AT/LEN', 'sweep length unchanged', out[0].length === x.length, `${out[0].length}/${x.length}`, 'equal');
}

/* ---- 3. vibrato: hard tune flattens it, humanize keeps it, both centred on the note ---- */
{
  const hz = 220 * Math.pow(2, 30 / 1200), x = sungNote(hz, 4, { vibCents: 40 });
  const depth = (y) => { const tr = new PitchTracker(FS); tr.push(y); const t = tr.finish(); const v = []; for (let i = 60; i < t.n - 60; i++) if (t.f0[i] > 0) v.push(cents(t.f0[i], 220)); const m = v.reduce((a, b) => a + b, 0) / v.length; return { mean: m, sd: Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) }; };
  const d0 = depth(x);
  const hard = depth(autotune([x], FS, HARD).out[0]), hum = depth(autotune([x], FS, { ...HARD, humanize: 100 }).out[0]);
  check('AT/VIB', 'hard tune: centred on A3 and vibrato flattened', Math.abs(hard.mean) <= 5 && hard.sd < 0.35 * d0.sd, `mean ${hard.mean.toFixed(2)} c, vibrato ${d0.sd.toFixed(1)} → ${hard.sd.toFixed(1)} c rms`, '±5 c, < 35% of input vibrato');
  check('AT/HUMANIZE', 'humanize 100%: centred on A3 and vibrato kept', Math.abs(hum.mean) <= 5 && hum.sd > 0.7 * d0.sd, `mean ${hum.mean.toFixed(2)} c, vibrato ${d0.sd.toFixed(1)} → ${hum.sd.toFixed(1)} c rms`, '±5 c, > 70% of input vibrato');
}

/* ---- 4. scale snapping, reference pitch, amount, retune speed ---- */
check('AT/SCALE', 'C major: C#4 +10 c snaps to D4', snapToScale(61.1, 0, 'major') === 62, String(snapToScale(61.1, 0, 'major')), '62');
check('AT/SCALE', 'A minor: G#4 snaps to A4 or G4', [67, 69].includes(snapToScale(68.2, 9, 'minor')), String(snapToScale(68.2, 9, 'minor')), '67 or 69');
{
  const x = sine(437, 2); const { out } = autotune([x], FS, { ...HARD, ref: 432 });
  const f = measureHz(out[0], 24000, 72000, 432); check('AT/REF', 'reference A = 432 Hz: 437 Hz goes to 432 Hz', Math.abs(cents(f, 432)) <= 5, `${f.toFixed(2)} Hz`, '±5 cents');
  const half = autotune([sine(450, 2)], FS, { ...HARD, amount: 50 }).out[0]; const fh = measureHz(half, 24000, 72000, 445); const want = 440 * Math.pow(2, cents(450, 440) / 2 / 1200);
  check('AT/AMOUNT', 'amount 50%: 450 Hz moves half way to 440 Hz', Math.abs(cents(fh, want)) <= 5, `${fh.toFixed(2)} Hz (want ${want.toFixed(2)})`, '±5 cents');
  const slow = autotune([sine(450, 2)], FS, { ...HARD, retuneMs: 300 }).out[0]; const early = measureHz(slow, 3000, 9000, 445), late = measureHz(slow, 48000, 90000, 440);
  check('AT/RETUNE', 'retune 300 ms: glides in, then lands', Math.abs(cents(early, 440)) > 15 && Math.abs(cents(late, 440)) <= 5, `first 0.1 s ${cents(early, 440).toFixed(1)} c, later ${cents(late, 440).toFixed(2)} c`, 'early > 15 c away, later ±5 c');
}

/* ---- 5. key detection ---- */
function melody(notes, ref = 440) { const parts = notes.map((m) => sungNote(midiToHz(m, ref) * Math.pow(2, 8 / 1200), 0.45)); const n = parts.reduce((a, p) => a + p.length + 2400, 0), x = new Float32Array(n); let o = 0; for (const p of parts) { x.set(p, o); o += p.length + 2400; } return x; }
{
  const gMajor = [67, 69, 71, 72, 74, 76, 78, 79, 74, 71, 67, 74, 79, 78, 76, 74, 72, 71, 69, 67, 62, 67]; // G major scale and arpeggio
  const k1 = autotune([melody(gMajor)], FS, { ...HARD }).key;
  check('AT/KEY', 'melody in G major detected', k1.key === 7 && k1.scale === 'major', `${k1.name} (r ${k1.confidence.toFixed(2)})`, 'G major');
  const aMinor = [69, 71, 72, 74, 76, 77, 79, 81, 76, 72, 69, 76, 81, 72, 69, 64, 69, 72, 76, 69];
  const k2 = autotune([melody(aMinor)], FS, { ...HARD }).key;
  check('AT/KEY', 'melody in A minor detected', k2.key === 9 && k2.scale === 'minor', `${k2.name} (r ${k2.confidence.toFixed(2)})`, 'A minor');
}

/* ---- 5b. no octave errors on a melody whose 2nd harmonic sits on the first formant ---- */
{
  const notes = [60, 62, 64, 65, 67, 69, 71, 72, 67, 64, 60]; const x = melody(notes); const { track, out, curve } = autotune([x], FS, HARD);
  let bad = 0, v = 0; const seg = 0.45 * FS + 2400; // melody(): 0.45 s notes + 50 ms gaps, each +8 cents
  for (let i = 0; i < track.n; i++) { if (!(track.f0[i] > 0)) continue; const k = Math.floor((i * track.hop) / seg); if (k >= notes.length) continue; v++; if (Math.abs(hzToMidi(track.f0[i]) - (notes[k] + 0.08)) > 0.5) bad++; }
  check('AT/OCTAVE', 'melody C4–C5 with /a/ vowel: no octave errors in detection', bad / v < 0.02, `${bad} of ${v} voiced frames off by more than 50 cents`, '< 2%');
  let worst = 0; notes.forEach((m, k) => { const a = Math.round(k * seg + 0.15 * FS), b = Math.round(k * seg + 0.4 * FS); const f = measureHz(out[0], a, b, midiToHz(m)); worst = Math.max(worst, Math.abs(cents(f, midiToHz(m)))); });
  check('AT/MELODY', 'melody corrected: every note within ±5 cents of its own note (right octave)', worst <= 5, `worst ${worst.toFixed(2)} cents`, '±5 cents');
}

/* ---- 6. formants stay put (no chipmunk) ---- */
function envelope(x, f0) { // spectral envelope of a harmonic sound: line through the harmonic peaks (dB), log-frequency
  const a = 24000, n = 24000, N = 1 << 17; const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < n; i++) re[i] = x[a + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)); fft(re, im);
  const pts = []; for (let h = 1; h * f0 < 4500; h++) { let m = 0, fk = 0; for (let k = Math.floor(((h - 0.3) * f0 * N) / FS); k <= Math.ceil(((h + 0.3) * f0 * N) / FS); k++) { const v = Math.hypot(re[k], im[k]); if (v > m) { m = v; fk = (k * FS) / N; } } pts.push([Math.log2(fk), 20 * Math.log10(m + 1e-12)]); }
  return (f) => { const l = Math.log2(f); let i = 0; while (i + 2 < pts.length && pts[i + 1][0] < l) i++; const [x0, y0] = pts[i], [x1, y1] = pts[i + 1]; return y0 + ((y1 - y0) * (l - x0)) / (x1 - x0); };
}
/** How many semitones the spectral envelope of y is shifted against x (0 = formants preserved). */
function envelopeShift(x, fx, y, fy) {
  const ex = envelope(x, fx), ey = envelope(y, fy), F = Array.from({ length: 160 }, (_, i) => 300 * Math.pow(2, i / 48)); // 300 Hz–3.2 kHz
  let best = 0, br = -2;
  for (let s = -8; s <= 8; s += 0.25) {
    const a = F.map(ex), b = F.map((f) => ey(f * Math.pow(2, s / 12))); const ma = a.reduce((p, v) => p + v) / a.length, mb = b.reduce((p, v) => p + v) / b.length;
    let num = 0, da = 0, db = 0; for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
    const r = num / Math.sqrt(da * db); if (r > br) { br = r; best = s; }
  }
  return best;
}
{
  const x = sungNote(150, 2); const tr = new PitchTracker(FS); tr.push(x); const track = tr.finish();
  const curve = correctionCurve(track, HARD); for (let i = 0; i < track.n; i++) if (track.f0[i] > 0) curve.ratio[i] = Math.pow(2, 4 / 12);
  const r = new AutotuneRenderer(FS, 1, track, curve); const a = r.push([x])[0], b = r.finish()[0]; const y = new Float32Array(x.length); y.set(a); y.set(b, a.length);
  // what a plain speed-up would do: the same voice, every frequency × 2^(4/12)
  const chip = new Float32Array(x.length), k = Math.pow(2, 4 / 12); for (let i = 0; i < x.length; i++) { const p = i * k, j = Math.floor(p), t = p - j; chip[i] = j + 1 < x.length ? x[j] + (x[j + 1] - x[j]) * t : 0; }
  const sh = envelopeShift(x, 150, y, 150 * k), shChip = envelopeShift(x, 150, chip, 150 * k), pOut = measureHz(y, 24000, 72000, 189);
  check('AT/FORMANT', '+4 semitones: pitch moves, formants stay (no chipmunk)', Math.abs(cents(pOut, 150 * k)) <= 5 && Math.abs(sh) <= 1, `pitch ${pOut.toFixed(1)} Hz, envelope shift ${sh.toFixed(2)} st (a plain speed-up: ${shChip.toFixed(2)} st)`, 'pitch ±5 c, envelope shift ≤ 1 semitone');
}

/* ---- 7. pass-through, streaming, stereo ---- */
{
  let s = 7; const R = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 - 0.5; };
  const noise = Float32Array.from({ length: FS * 2 }, () => 0.2 * R()); const { out } = autotune([noise], FS, HARD);
  let d = 0; for (let i = 0; i < noise.length; i++) d = Math.max(d, Math.abs(out[0][i] - noise[i]));
  check('AT/UNVOICED', 'unvoiced input (noise) passes through untouched', d === 0, `max diff ${d}`, '0');
  const x = sungNote(233, 2); const z = autotune([x], FS, { ...HARD, amount: 0 }).out[0]; let d2 = 0; for (let i = 0; i < x.length; i++) d2 = Math.max(d2, Math.abs(z[i] - x[i]));
  check('AT/NULL', 'amount 0 returns the input exactly', d2 === 0, `max diff ${d2}`, '0');
}
{
  const x = melody([60, 62, 64, 65, 67, 65, 64, 62, 60]); const whole = autotune([x], FS, HARD).out[0];
  // stream in odd block sizes through tracker and renderer
  const tr = new PitchTracker(FS); for (let i = 0; i < x.length; i += 1237) tr.push(x.subarray(i, Math.min(x.length, i + 1237))); const track = tr.finish();
  const curve = correctionCurve(track, HARD); const r = new AutotuneRenderer(FS, 1, track, curve); const parts = [];
  for (let i = 0; i < x.length; i += 4411) parts.push(r.push([x.slice(i, Math.min(x.length, i + 4411))])[0]); parts.push(r.finish()[0]);
  const y = new Float32Array(x.length); let o = 0; for (const p of parts) { y.set(p, o); o += p.length; }
  let d = 0; for (let i = 0; i < x.length; i++) d = Math.max(d, Math.abs(y[i] - whole[i]));
  check('AT/STREAM', 'streamed in odd blocks equals whole-buffer result', o === x.length && d < 1e-6, `length ${o}/${x.length}, max diff ${d.toExponential(1)}`, 'same length, < 1e-6');
  const st = autotune([x, Float32Array.from(x, (v) => 0.5 * v)], FS, HARD).out; let ratio = 0, c = 0; for (let i = 0; i < x.length; i++) if (Math.abs(st[0][i]) > 0.01) { ratio += st[1][i] / st[0][i]; c++; }
  check('AT/STEREO', 'stereo: both channels corrected, balance kept', st[0].length === x.length && Math.abs(ratio / c - 0.5) < 0.01, `R/L ${(ratio / c).toFixed(3)}`, '0.5 ± 0.01');
}

/* ---- 8. speed ---- */
{
  const x = melody([57, 59, 60, 62, 64, 62, 60, 59, 57, 64, 65, 64, 62, 60, 59, 57]); const t0 = Date.now(); autotune([x], FS, { retuneMs: 60, humanize: 30, amount: 100, key: 9, scale: 'minor' }); const sec = (Date.now() - t0) / 1000;
  check('AT/SPEED', 'faster than real time (analysis + render, 1 thread)', x.length / FS / sec > 2, `${(x.length / FS / sec).toFixed(1)}× real time`, '> 2×');
}

fs.mkdirSync(new URL('./report/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('./report/autotune-results.json', import.meta.url), JSON.stringify(results, null, 1));
console.log(fails ? `${fails} autotune check(s) failed` : 'All autotune checks passed');
process.exit(fails ? 1 : 0);
