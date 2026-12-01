// A/B tuning run for Problem 1 ("robotic, not crisp"): before vs after, on the seeded fixtures and on real
// speech in samples/ (tests/get-samples.sh downloads three public clips). Writes tests/report/ab-voice.json,
// tests/report/ab-voice.md, working files in tests/report/ab/ (not committed) and one spectrogram image per
// real clip in tests/report/screens/spectrogram-*.png (input / old Podcast / Natural voice).
//
// "Before" is the previous release: check it out next to this one and point ORIG at it, e.g.
//   git worktree add /tmp/orig <old commit>;  ORIG=/tmp/orig node tests/ab-voice.mjs
// Without ORIG only the new presets are measured.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as F from './fixtures.mjs';
import { voiceMeasures, gainJitter } from './voice-metrics.mjs';
import { ffmpegDecodeF32 } from './helpers.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname), ROOT = path.resolve(HERE, '..');
const ORIG = process.env.ORIG ? path.resolve(process.env.ORIG) : null;
const OUT = path.join(HERE, 'report'), AB = path.join(OUT, 'ab'); fs.mkdirSync(AB, { recursive: true });
const FS = 48000;

async function engines(root, tag) {
  const studio = await import(path.join(root, 'public/studio/js/engine/chain.js'));
  const editor = await import(path.join(root, 'public/js/enhance.js'));
  const ep = (await import(path.join(root, 'public/js/presets.js'))).PRESETS;
  const RN = (await import(path.join(root, 'public/studio/js/vendor/rnnoise.js'))).default;
  const Module = await RN({ wasmBinary: fs.readFileSync(path.join(root, 'public/studio/js/vendor/rnnoise.wasm')) });
  const runStudio = async (x, preset, controls = {}) => {
    const n = x.length, out = new Float32Array(n); let o = 0;
    const open = async function* () { for (let i = 0; i < n; i += 9600) yield [x.slice(i, Math.min(n, i + 9600))]; };
    const rep = await studio.enhance({ open, nCh: 1, Module, totalSamples: n, preset, controls, sink: (b) => { out.set(b.main[0], o); o += b.main[0].length; } });
    return { y: out, notes: rep.notes || [], guard: rep.guard || [] };
  };
  const runEditor = (x, preset) => { const r = editor.enhance(x, FS, { ...ep[preset], intensity: 1 }, Module); return { y: r.audio, notes: r.report.notes || [] }; };
  return { tag, runStudio, runEditor, ep };
}

/* ---------- material ---------- */
const clips = {};
const { x: synth, mask } = F.cleanSpeech(FS, 16, 5);
const n0 = synth.length;
clips['synthetic · pink noise 10 dB'] = { ref: synth, x: F.addNoise(synth, mask, F.pink(n0, 4), 10) };
clips['synthetic · fan 5 dB'] = { ref: synth, x: F.addNoise(synth, mask, F.fan(n0, FS), 5) };
clips['synthetic · room 0.8 s'] = { ref: synth, x: F.reverb(synth, FS, 0.8, 0.8) };
const SAMPLES = path.join(ROOT, 'samples');
const cleanPath = path.join(SAMPLES, 'clean_freesound_33711.wav'), noisePath = path.join(SAMPLES, 'noise_freesound_2530.wav');
let real = false;
if (fs.existsSync(cleanPath) && fs.existsSync(noisePath)) {
  real = true;
  const c = ffmpegDecodeF32(cleanPath, FS), nz = ffmpegDecodeF32(noisePath, FS).subarray(0, c.length);
  const mix = (x, n, snr) => { let ex = 0, en = 0; for (let i = 0; i < x.length; i++) { ex += x[i] * x[i]; en += n[i] * n[i]; } const g = Math.sqrt(ex / en) * Math.pow(10, -snr / 20); return Float32Array.from(x, (v, i) => v + g * n[i]); };
  clips['real · clean mic'] = { ref: c, x: Float32Array.from(c), real: true };
  clips['real · noisy room (street noise 10 dB)'] = { ref: c, x: mix(c, nz, 10), real: true };
  clips['real · noisy room (street noise 0 dB)'] = { ref: c, x: mix(c, nz, 0), real: true };
  clips['real · echoey room (0.6 s)'] = { ref: c, x: F.reverb(c, FS, 0.6, 0.7), real: true };
}

/* ---------- run ---------- */
const NEW = await engines(ROOT, 'new'), OLD = ORIG ? await engines(ORIG, 'old') : null;
const configs = [];
if (OLD) configs.push(['Studio · Podcast (before)', (x) => OLD.runStudio(x, 'podcast')], ['Studio · Auto (before)', (x) => OLD.runStudio(x, 'auto')], ['Editor · Podcast (before)', (x) => OLD.runEditor(x, 'podcast')]);
configs.push(['Studio · Podcast (after)', (x) => NEW.runStudio(x, 'podcast')], ['Studio · Auto (after)', (x) => NEW.runStudio(x, 'auto')], ['Studio · Natural voice', (x) => NEW.runStudio(x, 'natural')], ['Editor · Podcast (after)', (x) => NEW.runEditor(x, 'podcast')], ['Editor · Natural voice', (x) => NEW.runEditor(x, 'natural')]);

const rows = [];
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const spec = (x, file) => { const w = path.join(AB, file + '.wav'); fs.writeFileSync(w, F.wav([x], FS, 16)); execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', w, '-lavfi', 'showspectrumpic=s=900x300:legend=0:scale=log:fscale=lin:stop=16000:color=magma', path.join(AB, file + '.png')]); return w; };
for (const [name, c] of Object.entries(clips)) {
  const m0 = voiceMeasures(c.ref, c.x, FS);
  rows.push({ clip: name, config: 'input (unprocessed)', ...m0, jitter: 0 });
  if (c.real) spec(c.x, `${slug(name)}--input`);
  for (const [cfg, fn] of configs) {
    const t0 = Date.now(); const r = await fn(c.x); const m = voiceMeasures(c.ref, r.y, FS);
    rows.push({ clip: name, config: cfg, ...m, jitter: gainJitter(c.x, r.y, FS, c.ref), skipped: r.notes.some((t) => /noise removal (and|was) .*skipped|so noise removal/.test(t)), seconds: (Date.now() - t0) / 1000 });
    if (c.real && /Podcast \(before\)|Natural voice/.test(cfg) && cfg.startsWith('Studio')) spec(r.y, `${slug(name)}--${slug(cfg)}`);
    process.stdout.write('.');
  }
}
console.log();

// one image per real clip: input (top), old Studio Podcast (middle), Studio Natural voice (bottom)
fs.mkdirSync(path.join(OUT, 'screens'), { recursive: true });
for (const name of Object.keys(clips).filter((k) => clips[k].real)) {
  const b = path.join(AB, slug(name)), parts = [`${b}--input.png`, `${b}--${slug('Studio · Podcast (before)')}.png`, `${b}--${slug('Studio · Natural voice')}.png`];
  if (parts.every((f) => fs.existsSync(f))) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...parts.flatMap((f) => ['-i', f]), '-filter_complex', '[0][1][2]vstack=inputs=3', path.join(OUT, 'screens', `spectrogram-${slug(name)}.png`)]);
}

/* ---------- export check: what the encoders do to 4–12 kHz ---------- */
const exportRows = [];
if (real) {
  const lame = (await import(path.join(ROOT, 'public/studio/js/vendor/lame.mjs'))).default; const { Mp3Writer } = await import(path.join(ROOT, 'public/studio/js/io/io.js'));
  const c = clips['real · clean mic'].ref;
  for (const kbps of [128, 192, 256]) {
    const w = new Mp3Writer(lame, FS, 1, kbps); for (let i = 0; i < c.length; i += 9600) w.write([c.subarray(i, i + 9600)]); const blob = w.finish(); const f = path.join(AB, `export-${kbps}.mp3`); fs.writeFileSync(f, Buffer.from(await blob.arrayBuffer()));
    const y = ffmpegDecodeF32(f, FS); // LAME adds encoder delay: align by cross-correlation
    let best = 0, bl = 0; for (let L = 0; L < 3000; L += 1) { let s = 0; for (let i = 20000; i < 60000; i += 7) s += c[i] * y[i + L]; if (s > best) { best = s; bl = L; } }
    const ya = y.subarray(bl, bl + c.length); const m = voiceMeasures(c, ya, FS); exportRows.push({ format: `MP3 ${kbps} kbps (LAME, as in the app)`, hfDb: m.hfDb, bands: m.hfBandDb });
  }
  for (const kbps of [64, 96, 128]) {
    const wv = path.join(AB, 'export-src.wav'); fs.writeFileSync(wv, F.wav([c], FS, 16)); const f = path.join(AB, `export-${kbps}.opus`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wv, '-c:a', 'libopus', '-b:a', `${kbps}k`, f]); const y = ffmpegDecodeF32(f, FS);
    let best = 0, bl = 0; for (let L = 0; L < 1500; L++) { let s = 0; for (let i = 20000; i < 60000; i += 7) s += c[i] * y[i + L]; if (s > best) { best = s; bl = L; } }
    const m = voiceMeasures(c, y.subarray(bl, bl + c.length), FS); exportRows.push({ format: `Opus ${kbps} kbps (libopus, stand-in for the browser encoder)`, hfDb: m.hfDb, bands: m.hfBandDb });
  }
}

/* ---------- report ---------- */
fs.writeFileSync(path.join(OUT, 'ab-voice.json'), JSON.stringify({ generated: new Date().toISOString(), real, orig: !!ORIG, rows, exportRows }, null, 1));
const f1 = (v) => (v > 0 ? '+' : '') + v.toFixed(1);
let md = `# A/B voice measurements\n\nGenerated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by \`tests/ab-voice.mjs\`${ORIG ? ' (before = previous release)' : ''}.\n\n`;
md += '| Clip | Processing | 4–12 kHz vs clean (dB) | 4–6 / 6–8 / 8–12 kHz | Gain jitter (dB) ↓ | Warble (dB) ↓ | Spectral distance 0.1–4 / 4–12 kHz (dB) ↓ | Pauses re speech (dB) ↓ | Word tails (dB) | Skipped noise removal |\n|---|---|---|---|---|---|---|---|---|---|\n';
for (const r of rows) md += `| ${r.clip} | ${r.config} | ${f1(r.hfDb)} | ${r.hfBandDb.map(f1).join(' / ')} | ${r.jitter.toFixed(2)} | ${r.warble.toFixed(2)} | ${r.lsdLow.toFixed(2)} / ${r.lsdHigh.toFixed(2)} | ${f1(r.pauseDb)} | ${f1(r.tailDb)} | ${r.skipped ? 'yes' : ''} |\n`;
if (exportRows.length) { md += '\n## Export formats (clean real clip, before any processing)\n\n| Format | 4–12 kHz change (dB) | 4–6 / 6–8 / 8–12 kHz |\n|---|---|---|\n'; for (const e of exportRows) md += `| ${e.format} | ${f1(e.hfDb)} | ${e.bands.map(f1).join(' / ')} |\n`; }
fs.writeFileSync(path.join(OUT, 'ab-voice.md'), md);
console.log(md);
