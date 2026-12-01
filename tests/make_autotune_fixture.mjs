// Sung-melody fixture for the browser test: a detuned vowel melody (C major, +25…−30 cents off, vibrato),
// written as 44.1 kHz mono WAV (and MP3 via ffmpeg) so sample-rate preservation is visible.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { wav } from './fixtures.mjs';
const out = process.argv[2] || '/tmp/at-fx'; fs.mkdirSync(out, { recursive: true });
const FS = 44100, notes = [60, 62, 64, 65, 67, 69, 71, 72, 67, 64, 60], det = [25, -20, 30, -15, 20, -30, 15, -25, 20, -10, 25];
function resonate(x, f, bw) { const y = new Float32Array(x.length); let y1 = 0, y2 = 0; const r = Math.exp((-Math.PI * bw) / FS), a1 = 2 * r * Math.cos((2 * Math.PI * f) / FS), a2 = -r * r; for (let i = 0; i < x.length; i++) { const v = (1 - r) * x[i] + a1 * y1 + a2 * y2; y2 = y1; y1 = v; y[i] = v; } return y; }
const parts = notes.map((m, k) => {
  const hz = 440 * Math.pow(2, (m - 69 + det[k] / 100) / 12), n = Math.round(0.55 * FS), src = new Float32Array(n); let ph = 0;
  for (let i = 0; i < n; i++) { const f = hz * Math.pow(2, (25 / 1200) * Math.sin(2 * Math.PI * 5.5 * (i / FS)) * Math.min(1, i / (0.25 * FS))); ph += f / FS; if (ph >= 1) ph -= 1; src[i] = ph < 0.4 ? Math.sin((Math.PI * ph) / 0.4) : ph < 0.6 ? Math.cos((Math.PI * (ph - 0.4)) / 0.4) - 1 : 0; }
  const d = new Float32Array(n); for (let i = 1; i < n; i++) d[i] = src[i] - src[i - 1];
  const y = new Float32Array(n); [[700, 110, 1], [1220, 120, 0.6], [2600, 160, 0.3]].forEach(([f, bw, g]) => { const r = resonate(d, f, bw); for (let i = 0; i < n; i++) y[i] += g * r[i]; });
  let pk = 0; for (const v of y) pk = Math.max(pk, Math.abs(v)); for (let i = 0; i < n; i++) y[i] *= (0.35 / pk) * Math.min(1, i / 1500, (n - i) / 1500);
  return y;
});
const gap = Math.round(0.12 * FS), total = parts.reduce((a, p) => a + p.length + gap, gap), x = new Float32Array(total); let o = gap;
for (const p of parts) { x.set(p, o); o += p.length + gap; }
fs.writeFileSync(`${out}/melody44.wav`, wav([x], FS, 16));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${out}/melody44.wav`, '-b:a', '192k', `${out}/melody44.mp3`]);
console.log(out, (total / FS).toFixed(2) + ' s');
