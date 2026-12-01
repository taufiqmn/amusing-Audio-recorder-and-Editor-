// Regression checks for the "robotic / not crisp" fixes (docs/TUNING.md). Seeded synthetic fixtures only,
// so they run anywhere; tests/ab-voice.mjs adds real recordings when they are available.
import fs from 'node:fs';
import { enhance as studioEnhance, FS } from '../public/studio/js/engine/chain.js';
import { Analyzer } from '../public/studio/js/engine/analyze.js';
import { Spectral, PresenceAir, DeEsser } from '../public/studio/js/engine/stages.js';
import { PRESETS as SP, DEFAULT_PRESET as SD, stageParams, presetControls } from '../public/studio/js/engine/presets.js';
import { enhance as editorEnhance } from '../public/js/enhance.js';
import { PRESETS as EP, DEFAULT_PRESET as ED } from '../public/js/presets.js';
import { presenceAir } from '../public/js/dsp.js';
import createRN from '../public/studio/js/vendor/rnnoise.js';
import * as F from './fixtures.mjs';
import { voiceMeasures, gainJitter, hfRatioDb, bandGainDb } from './voice-metrics.mjs';

const Module = await createRN({ wasmBinary: fs.readFileSync(new URL('../public/studio/js/vendor/rnnoise.wasm', import.meta.url)) });
const results = []; let fails = 0;
const check = (id, name, ok, measured, threshold) => { results.push({ id, name, pass: !!ok, measured, threshold }); if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} [${id}] ${name}: ${measured} (need ${threshold})`); };
console.log('Voice quality (naturalness, crispness)');

async function studio(x, preset, controls = {}) {
  const n = x.length, out = new Float32Array(n); let o = 0;
  const open = async function* () { for (let i = 0; i < n; i += 9600) yield [x.slice(i, Math.min(n, i + 9600))]; };
  const rep = await studioEnhance({ open, nCh: 1, Module, totalSamples: n, preset, controls, sink: (b) => { out.set(b.main[0], o); o += b.main[0].length; } });
  return { y: out, rep };
}
function spectral(x, opts) { const s = new Spectral(1, FS, opts), n = x.length, L = s.latency, y = new Float32Array(n + L + 4800); let p = 0; for (let i = 0; i < n + L; i += 4800) { const b = new Float32Array(4800); b.set(x.subarray(i, Math.min(n, i + 4800))); y.set(s.process([b])[0], p); p += 4800; } return y.slice(L, L + n); }
const analyse = (x) => { const a = new Analyzer(1, FS); a.process([x]); return a.result(); };

const { x: clean, mask } = F.cleanSpeech(FS, 14, 5);
const N = clean.length;
const quietRoom = F.addNoise(clean, mask, F.white(N, 3), 62); // a good USB mic in a quiet room
const noisy = F.addNoise(clean, mask, F.pink(N, 4), 10);

/* ---- presets ---- */
check('VQ/PRESET', 'Natural voice is the default preset (Studio and editor)', SD === 'natural' && ED === 'natural' && SP.natural && EP.natural, `${SD} / ${ED}`, 'natural');
check('VQ/PRESET', 'Natural voice is gentler than Podcast (Naturalness on, softer de-esser and gate, slow release)', SP.natural.natural > 0 && SP.natural.deess < SP.podcast.deess && SP.natural.gateRange < 14 && SP.natural.gateRelease > 200 && EP.natural.naturalness > 0 && EP.natural.deess < EP.podcast.deess && EP.natural.gate < EP.podcast.gate && EP.natural.gateRelease > 180, `naturalness ${SP.natural.natural}%/${EP.natural.naturalness * 100}%, de-ess ${SP.natural.deess}/${SP.podcast.deess}, gate ${EP.natural.gate}/${EP.podcast.gate} dB, release ${EP.natural.gateRelease} ms`, 'gentler');

/* ---- 1. the spectral denoiser no longer eats a clean voice ---- */
{
  const A = analyse(quietRoom);
  const old = spectral(quietRoom, { mmse: 1 }), fixed = spectral(quietRoom, { mmse: 1, background: A.noiseSpectrum });
  const mo = voiceMeasures(clean, old, FS), mf = voiceMeasures(clean, fixed, FS);
  check('VQ/TRACKER', 'log-MMSE on a quiet recording: voice-gated noise tracker keeps the voice', mf.lsdLow < 0.6 * mo.lsdLow && mf.warble < 0.6 * mo.warble, `spectral distance ${mo.lsdLow.toFixed(2)} → ${mf.lsdLow.toFixed(2)} dB, warble ${mo.warble.toFixed(2)} → ${mf.warble.toFixed(2)}`, '< 60% of before');
}

/* ---- 2. auto-skip on quiet recordings ---- */
{
  const A = analyse(quietRoom); const P = stageParams(presetControls('podcast'), A);
  check('VQ/SKIP', 'Studio: quiet recording skips noise removal and the gate', P.skipNoise && P.denoise === 0 && P.gateDb === 0 && P.notes.length > 0, `floor ${A.noiseFloorDb.toFixed(0)} dBFS, SNR ${A.snrDb.toFixed(0)} dB → denoise ${P.denoise}, gate ${P.gateDb}`, 'skipped');
  const Pn = stageParams(presetControls('podcast'), analyse(noisy));
  check('VQ/SKIP', 'Studio: noisy recording is still cleaned', !Pn.skipNoise && Pn.denoise === 1, `denoise ${Pn.denoise}`, '1');
  const r = editorEnhance(quietRoom, FS, { ...EP.podcast }, Module); const r2 = editorEnhance(noisy, FS, { ...EP.podcast }, Module);
  check('VQ/SKIP', 'editor: quiet recording skips noise removal, noisy one does not', r.report.skippedNoise && !r2.report.skippedNoise, `${r.report.skippedNoise} / ${r2.report.skippedNoise}`, 'true / false');
  const dry = Pn.echo, wet = stageParams(presetControls('podcast'), { ...analyse(noisy), rt60: 0.8 }).echo;
  check('VQ/ECHO', 'echo removal is off in a dry room and on in a live one', dry === 0 && wet > 0.5, `echo ${dry} (dry) / ${wet.toFixed(2)} (RT60 0.8 s)`, '0 / > 0.5');
}

/* ---- 3. Natural voice vs Podcast on noisy speech: less flutter, no lost crispness ---- */
{
  const pod = await studio(noisy, 'podcast'), nat = await studio(noisy, 'natural');
  const jp = gainJitter(noisy, pod.y, FS, clean), jn = gainJitter(noisy, nat.y, FS, clean);
  const mn = voiceMeasures(clean, nat.y, FS);
  check('VQ/ARTIFACT', 'Studio Natural voice flutters less than Podcast (gain jitter)', jn < 0.75 * jp, `${jp.toFixed(2)} → ${jn.toFixed(2)} dB`, '< 75% of Podcast');
  // HF taken away by noise removal itself: the same preset with noise removal off is the reference
  const off = await studio(noisy, 'natural', { noise: 0 }); const hfLoss = mn.hfDb - voiceMeasures(clean, off.y, FS).hfDb;
  check('VQ/HF', 'Studio Natural voice: noise removal takes ≤ 1 dB of 4–12 kHz (crispness)', hfLoss > -1, `${hfLoss.toFixed(2)} dB`, '> −1 dB');
  check('VQ/TAIL', 'Studio Natural voice keeps word tails and breaths better than Podcast', mn.tailDb > voiceMeasures(clean, pod.y, FS).tailDb, `${voiceMeasures(clean, pod.y, FS).tailDb.toFixed(1)} → ${mn.tailDb.toFixed(1)} dB`, 'higher');
  const ep = editorEnhance(noisy, FS, { ...EP.podcast }, Module), en = editorEnhance(noisy, FS, { ...EP.natural }, Module);
  const ejp = gainJitter(noisy, ep.audio, FS, clean), ejn = gainJitter(noisy, en.audio, FS, clean);
  check('VQ/ARTIFACT', 'editor Natural voice flutters less than Podcast (gain jitter)', ejn < 0.75 * ejp, `${ejp.toFixed(2)} → ${ejn.toFixed(2)} dB`, '< 75% of Podcast');
  const eoff = editorEnhance(noisy, FS, { ...EP.natural, denoise: 0 }, Module); const ehf = voiceMeasures(clean, en.audio, FS).hfDb - voiceMeasures(clean, eoff.audio, FS).hfDb;
  check('VQ/HF', 'editor Natural voice: noise removal takes ≤ 1 dB of 4–12 kHz', ehf > -1, `${ehf.toFixed(2)} dB`, '> −1 dB');
  check('VQ/LOUD', 'Natural voice output on target and finite', en.audio.every(Number.isFinite) && Math.abs(en.report.outputLufs + 16) < 0.5 && Math.abs(nat.rep.after.loudness + 16) < 0.5, `editor ${en.report.outputLufs.toFixed(2)}, Studio ${nat.rep.after.loudness.toFixed(2)} LUFS`, '−16 ± 0.5');
}

/* ---- 4. Naturalness slider ---- */
{
  const a = await studio(noisy, 'podcast', { natural: 0 }), b = await studio(noisy, 'podcast', { natural: 100 });
  const ja = gainJitter(noisy, a.y, FS, clean), jb = gainJitter(noisy, b.y, FS, clean);
  // (jitter also counts the compressor and leveler moving the gain, so it never reaches 0)
  check('VQ/NATURALNESS', 'Studio Naturalness 100% cuts the flutter on the voice', jb < 0.75 * ja, `jitter ${ja.toFixed(2)} → ${jb.toFixed(2)} dB`, '< 75%');
  const e0 = editorEnhance(noisy, FS, { ...EP.podcast, naturalness: 0 }, Module), e1 = editorEnhance(noisy, FS, { ...EP.podcast, naturalness: 1 }, Module);
  check('VQ/NATURALNESS', 'editor Naturalness 100% cuts the flutter on the voice', gainJitter(noisy, e1.audio, FS, clean) < 0.75 * gainJitter(noisy, e0.audio, FS, clean), `jitter ${gainJitter(noisy, e0.audio, FS, clean).toFixed(2)} → ${gainJitter(noisy, e1.audio, FS, clean).toFixed(2)} dB`, '< 75%');
  // pauses keep the noise removal: Naturalness only blends while someone speaks
  const pa = voiceMeasures(clean, a.y, FS).pauseDb, pb = voiceMeasures(clean, b.y, FS).pauseDb, pin = voiceMeasures(clean, noisy, FS).pauseDb;
  check('VQ/NATURALNESS', 'Studio Naturalness 100% still cleans the pauses', pb < pin - 6, `pauses ${pin.toFixed(1)} (input) → ${pa.toFixed(1)} (0%) / ${pb.toFixed(1)} dB (100%)`, '≥ 6 dB under the input');
}

/* ---- 5. Presence and air stage ---- */
{
  // a dull microphone: everything above 6 kHz rolled off
  let dull = Float32Array.from(clean); for (let k = 0; k < 4; k++) { const y = new Float32Array(N); let z = 0; const a = Math.exp((-2 * Math.PI * 6000) / FS); for (let i = 0; i < N; i++) { z = a * z + (1 - a) * dull[i]; y[i] = z; } dull = y; }
  const pa = new PresenceAir(1, FS, { presenceDb: 3, airDb: 3 }).process([Float32Array.from(dull)])[0];
  const ex = new PresenceAir(1, FS, { presenceDb: 3, airDb: 3, exciter: 0.6 }).process([Float32Array.from(dull)])[0];
  const m1 = voiceMeasures(dull, pa, FS), m2 = voiceMeasures(dull, ex, FS);
  const gp = bandGainDb(dull, pa, FS, 2500, 4500), ga = bandGainDb(dull, pa, FS, 11000, 13000), gl = bandGainDb(dull, pa, FS, 150, 600);
  check('VQ/PRESENCE', 'Presence and air (+3/+3 dB): lifts 2.5–4.5 kHz and 11–13 kHz, leaves the lows', gp > 2 && ga > 2 && Math.abs(gl) < 0.6, `presence +${gp.toFixed(1)} dB, air +${ga.toFixed(1)} dB, lows ${gl.toFixed(1)} dB`, '> +2, > +2, ±0.6');
  check('VQ/EXCITER', 'exciter adds new energy at 8–12 kHz on a dull voice', m2.hfBandDb[2] - m1.hfBandDb[2] > 3, `+${(m2.hfBandDb[2] - m1.hfBandDb[2]).toFixed(1)} dB over EQ alone`, '> +3 dB');
  // no aliasing: a 7 kHz tone through the exciter makes 14 kHz, nothing at 48k−14k folds
  const tone = Float32Array.from({ length: FS }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 7000 * i) / FS));
  const t = new PresenceAir(1, FS, { exciter: 1 }).process([Float32Array.from(tone)])[0];
  const amp = (x, f) => { let re = 0, im = 0; for (let i = 12000; i < 36000; i++) { re += x[i] * Math.cos((2 * Math.PI * f * i) / FS); im += x[i] * Math.sin((2 * Math.PI * f * i) / FS); } return 20 * Math.log10(Math.hypot(re, im) / 12000 + 1e-12); };
  check('VQ/EXCITER', 'exciter makes the 2nd harmonic only (no aliasing)', amp(t, 14000) - amp(t, 7000) > -30 && amp(t, 21000) - amp(t, 7000) < -60 && amp(t, 13000) - amp(t, 7000) < -60, `14 kHz ${(amp(t, 14000) - amp(t, 7000)).toFixed(0)} dB, 21 kHz ${(amp(t, 21000) - amp(t, 7000)).toFixed(0)} dB re 7 kHz`, 'H2 present, others < −60 dB');
  const e = presenceAir(dull, FS, { presenceDb: 3, airDb: 3, exciter: 0.6 }); const me = voiceMeasures(dull, e, FS);
  check('VQ/EXCITER', 'editor presenceAir matches the Studio stage', Math.abs(me.hfDb - m2.hfDb) < 0.3, `${me.hfDb.toFixed(2)} vs ${m2.hfDb.toFixed(2)} dB`, 'within 0.3 dB');
}

/* ---- 6. de-esser keeps crispness ---- */
{
  const y = new DeEsser(1, FS, { amount: 0.5 }).process([Float32Array.from(clean)])[0]; const m = voiceMeasures(clean, y, FS);
  check('VQ/DEESS', 'de-esser at 50% costs at most 2 dB of 4–12 kHz', m.hfDb > -2, `${m.hfDb.toFixed(2)} dB`, '> −2 dB');
}

fs.mkdirSync(new URL('./report/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('./report/voice-quality-results.json', import.meta.url), JSON.stringify(results, null, 1));
console.log(fails ? `${fails} voice-quality check(s) failed` : 'All voice-quality checks passed');
process.exit(fails ? 1 : 0);
