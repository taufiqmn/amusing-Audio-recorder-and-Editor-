// Presets are expressed in the same 0–100 control scale the interface shows.
// natural:  "Naturalness", how much of the voice before noise removal is blended back in (0–100).
// exciter:  optional harmonic exciter in the Presence and air stage (0–100).
// gateRange / gateRelease: maximum gap attenuation (dB at 100 % volume evening) and its release time (ms).
// autoSkip: skip noise removal (and the gap gate) when the recording is already quiet (see stageParams).
// rnMix: share of RNNoise (the neural stage, best on bursty noise like traffic or voices) after log-MMSE.
export const DEFAULTS = { strength: 100, noise: 100, echo: 50, background: 4, clarity: 50, warmth: 50, deess: 50, evening: 60, target: -16, ceiling: -1, hp: 80, tier: 'standard', repair: true, natural: 0, exciter: 0, gateRange: 14, gateRelease: 120, autoSkip: true, rnMix: 0.35 };

export const PRESETS = {
  auto:      { name: 'Auto', icon: '✦', hint: 'Listens to the file and picks the settings' },
  natural:   { name: 'Natural voice', icon: '🌿', hint: 'Gentle cleanup that keeps your real voice, breaths and air', noise: 100, rnMix: 1, echo: 40, background: 12, clarity: 50, warmth: 40, deess: 25, evening: 45, target: -16, hp: 70, natural: 40, exciter: 20, gateRange: 6, gateRelease: 350 },
  podcast:   { name: 'Podcast', icon: '🎙', hint: 'Close, warm studio voice at −16 LUFS', noise: 100, echo: 60, background: 4, clarity: 55, warmth: 55, deess: 50, evening: 60, target: -16 },
  interview: { name: 'Interview', icon: '💬', hint: 'Two voices brought to the same level', noise: 100, echo: 50, background: 6, clarity: 50, warmth: 45, deess: 45, evening: 80, target: -16 },
  youtube:   { name: 'YouTube narration', icon: '▶', hint: 'Forward and crisp at −14 LUFS', noise: 100, echo: 60, background: 4, clarity: 65, warmth: 50, deess: 55, evening: 70, target: -14, exciter: 10 },
  lecture:   { name: 'Lecture or classroom', icon: '🎓', hint: 'Strong room-echo removal for big rooms', noise: 90, echo: 85, background: 8, clarity: 60, warmth: 45, deess: 40, evening: 70, target: -16 },
  audiobook: { name: 'Audiobook', icon: '📖', hint: 'Natural, quiet background, ACX-friendly peaks', noise: 100, echo: 70, background: 2, clarity: 45, warmth: 55, deess: 50, evening: 50, target: -20, ceiling: -3, gateRelease: 250 },
  phone:     { name: 'Phone or Zoom call', icon: '📞', hint: 'Restores body to thin call audio', noise: 100, echo: 45, background: 3, clarity: 40, warmth: 70, deess: 30, evening: 60, target: -16, hp: 110, exciter: 30 },
  singing:   { name: 'Singing or vocal', icon: '🎵', hint: 'Light cleanup that keeps dynamics and tails', noise: 70, echo: 25, background: 10, clarity: 45, warmth: 45, deess: 35, evening: 25, target: -14, hp: 70, natural: 20, gateRelease: 400 },
  music:     { name: 'Music-friendly', icon: '🎧', hint: 'Gentle: keeps music and ambience', noise: 40, echo: 0, background: 40, clarity: 25, warmth: 25, deess: 20, evening: 10, target: -14, hp: 40, repair: false },
  custom:    { name: 'Custom', icon: '⚙', hint: 'Your own settings' },
};
export const DEFAULT_PRESET = 'natural';

/** Auto: choose settings from the analysis numbers. Returns { controls, reasons }. */
export function autoControls(a) {
  const c = { ...DEFAULTS }, why = [];
  const snr = a.snrDb;
  c.noise = snr < 20 ? 100 : snr < 35 ? 90 : snr < 50 ? 70 : 45;
  c.rnMix = snr < 30 ? 0.8 : 0.35; // bursty noise (traffic, voices) in loud backgrounds is RNNoise's strength
  why.push(`background noise is ${snr < 20 ? 'strong' : snr < 35 ? 'clear' : snr < 50 ? 'light' : 'very low'} (speech ${snr.toFixed(0)} dB above it)`);
  c.echo = a.rt60 > 0.6 ? 90 : a.rt60 > 0.4 ? 65 : a.rt60 > 0.3 ? 40 : 15;
  why.push(`room echo about ${a.rt60.toFixed(2)} s`);
  // a slow-release gate keeps breaths and word endings
  c.gateRelease = 250; c.deess = 40;
  if (a.bandwidthHz && a.bandwidthHz < 5500) { c.warmth = 65; c.clarity = 40; c.hp = 100; c.exciter = 30; why.push('phone-quality bandwidth, so adding body and a little exciter instead of treble'); }
  else if (a.tiltDbPerOct < -9) { c.clarity = 65; c.exciter = 20; why.push('dull top end, so adding presence and air'); }
  if (a.speechFraction < 0.15) { Object.assign(c, { noise: 40, echo: 0, background: 40, evening: 10, clarity: 25, warmth: 25 }); why.push('little speech found, so using gentle music-friendly settings'); }
  return { controls: c, reasons: why };
}

export function presetControls(key, base = DEFAULTS) {
  const p = PRESETS[key] || {}; const c = { ...base };
  for (const k of Object.keys(DEFAULTS)) if (p[k] !== undefined) c[k] = p[k];
  return c;
}

/** Recording is already clean enough that noise removal would only cost naturalness. */
export const QUIET_SNR_DB = 45, QUIET_FLOOR_DB = -62;
export const isQuiet = (a) => isFinite(a?.snrDb) && isFinite(a?.noiseFloorDb) && a.snrDb >= QUIET_SNR_DB && a.noiseFloorDb <= QUIET_FLOOR_DB;

/** Translate 0–100 controls + analysis into stage parameters. */
export function stageParams(c, a = {}) {
  const hasTop = !a.bandwidthHz || a.bandwidthHz >= 12000;
  const notes = [];
  // 1. Skip noise processing entirely on recordings that are already quiet.
  const skipNoise = c.autoSkip !== false && isQuiet(a) && c.noise > 0;
  if (skipNoise) notes.push(`The background is already very quiet (noise floor ${a.noiseFloorDb.toFixed(0)} dBFS, speech ${a.snrDb.toFixed(0)} dB above it), so noise removal and the gap gate were skipped to keep the voice natural.`);
  // 2. Echo removal only where there is a room to remove: a dry room (RT60 under ~0.2 s) has no late
  //    reverb, and the late-reverb model would then subtract the voice's own sustained vowels.
  const rtK = isFinite(a.rt60) && a.rt60 > 0 ? Math.max(0, Math.min(1, (a.rt60 - 0.2) / 0.15)) : 1;
  if (c.echo > 0 && rtK < 1 && c.autoSkip !== false) notes.push(rtK === 0 ? `The room is dry (echo about ${a.rt60.toFixed(2)} s), so echo removal was skipped.` : `The room is fairly dry (echo about ${a.rt60.toFixed(2)} s), so echo removal was reduced to ${Math.round(rtK * 100)}%.`);
  const echo = c.echo > 0 ? (c.echo / 100) * (c.autoSkip !== false ? rtK : 1) : 0;
  const natural = Math.max(0, Math.min(1, (c.natural ?? 0) / 100));
  return {
    hp: c.hp ?? 80,
    denoise: skipNoise ? 0 : c.noise / 100, rnMix: c.rnMix ?? 0.35,
    echo, rt60: Math.max(0.3, a.rt60 || 0.5),
    // 3. The recording's background spectrum: the noise tracker never rises into bins clearly above it.
    background0: a.noiseSpectrum || null, mmseFloorDb: c.mmseFloor,
    background: c.background / 100, natural,
    presenceDb: (c.clarity / 100) * 4, airDb: hasTop ? (c.clarity / 100) * 3.5 : 0, exciter: (c.exciter ?? 0) / 100,
    warmthDb: (c.warmth / 100) * 5, mudDb: -(c.warmth / 100) * 4,
    deess: c.deess / 100,
    level: c.evening / 100, compRatio: 1 + (3 * c.evening) / 100,
    gateDb: skipNoise ? 0 : (c.evening / 100) * (c.gateRange ?? 14) * (1 - 0.5 * natural),
    gateReleaseMs: c.gateRelease ?? 120, gateHoldMs: (c.gateRelease ?? 120) > 200 ? 250 : 150,
    target: c.target, ceiling: c.ceiling, strength: c.strength / 100,
    humHz: a.humHz || 0, repair: c.repair !== false, clipLevel: a.clipping > 20 && a.clipLevel ? a.clipLevel * 0.999 : 1.01,
    speechDb: isFinite(a.speechDb) ? a.speechDb : -26, noiseFloorDb: isFinite(a.noiseFloorDb) ? a.noiseFloorDb : -70, backgroundDb: isFinite(a.backgroundDb) ? a.backgroundDb : (isFinite(a.noiseFloorDb) ? a.noiseFloorDb + 3 : -67), tier: c.tier || 'standard', notes, skipNoise,
  };
}
