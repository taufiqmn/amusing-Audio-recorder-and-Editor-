# Tuning record

## 2.1.0 — "Robotic and not crisp": diagnosis, changes and measurements (Nov 2026)

**Problem reported:** after Enhance the voice sounds thin, "underwater / robot", and less clear and airy than the original.

### How it was measured
- **Material.** The seeded fixtures in `tests/fixtures.mjs` (synthetic voice + pink noise 10 dB, fan 5 dB, room 0.8 s), and **real speech**: a clean, full-band 48 kHz read-speech clip (`clean_freesound_33711.wav`) and a 34 s real street/room noise recording (`noise_freesound_2530.wav`), both from the DeepFilterNet repository's test assets (`tests/get-samples.sh` downloads them to `samples/`, which is not committed). Conditions: **clean mic** (as is), **noisy room** (the real noise mixed in at 10 dB and 0 dB SNR) and **echoey room** (the real speech through a 0.6 s exponential-decay room response). Limits: the noise is real but mixed digitally, and the room is simulated. These are not recordings made in your room; please also judge by ear.
- **Before** = the previous release (commit `d2110e6`), **after** = this version; same input, same code path (`tests/ab-voice.mjs`, `ORIG=<old checkout>`). The full table is in `tests/report/ab-voice.md`; spectrograms (top: input, middle: old Podcast, bottom: Natural voice) are in `tests/report/screens/spectrogram-*.png`.
- **Measures** (`tests/voice-metrics.mjs`, all on frames where the clean reference is speaking, after level matching):
  - *4–12 kHz vs clean*: energy at 4–12 kHz relative to the 1–4 kHz mids, minus the same for the clean voice (negative = duller). The mids rather than the whole low band, so extra warmth below 500 Hz does not count as "dull".
  - *Gain jitter*: how fast the per-band gain the processor applies (output ÷ input) jumps between 10.7 ms frames. Musical noise, warbling and the "robot" flutter score high, and 0 means untouched. This is the main **artifact measure**. Unlike a distance to the clean voice, it ignores how much noise is left.
  - *Warble*: the same jump measure against the clean voice (it includes leftover noise).
  - *Spectral distance*: log-spectral distance to the clean voice, 0.1–4 and 4–12 kHz.
  - *Pauses*: level in pauses relative to speech (lower = more noise removed).
  - *Word tails*: level in the 300 ms after each word, relative to the clean voice.

### Diagnosis (in the order asked)

**1. Over-aggressive defaults, stacked noise stages, gating — the main cause.**
- On the **clean** real clip, the old Studio Podcast preset changed the voice by 5.5 dB of spectral distance with gain jitter **1.20**, although the clip has almost no noise (floor −83 dBFS). The log-MMSE stage on its own removed only 0.02 dB of energy but scored 3.65 dB of distance and jitter 0.53. It was not removing noise. It was removing the quiet parts of the voice: the gaps between harmonics and the consonant detail.
- The cause is the noise tracker: a 20th-percentile tracker that may rise 9 dB/s. During a long phrase it climbs into the voice, and the +6.5 dB bias correction then puts the "noise" estimate above the quiet parts of the speech. That is the robot/underwater sound.
- Room-echo removal had the same effect in a dry room. On the clean clip (RT60 0.14 s), Podcast's echo removal at 60% added jitter 0.78 on its own, because the late-reverb model subtracts the voice's own sustained vowels.
- De-esser: at 50% with the old −8 dB trigger it took **2.7 dB off all of 4–12 kHz** on real speech, not only harsh S sounds.
- Gate: on these clips the old gates did not chop words audibly (word-tail levels stayed within about 1 dB of the input), but they were fast (120–180 ms release, 80–150 ms hold). They now release slowly in the natural presets.

**2. Spectral stages removing energy above 5 kHz.** Not the cause:
- The noise stages took **≤ 0.8 dB** of 4–12 kHz (`VQ/HF` in `tests/voice-quality.test.mjs`).
- The editor's 44.1 → 48 → 44.1 kHz round trip for RNNoise changes 4–16 kHz by **0.00 dB**; only 18–20 kHz drops 2 dB.
- The log-MMSE stage uses a 1024-point sqrt-Hann STFT at **75% overlap** with real-valued gains, so the phase is untouched.
- RNNoise's own 50%-overlap frames are fixed inside the model. That is one more reason to blend it with the original during speech rather than raise its share.

**3. Compressor, leveler and limiter.** Not the cause of dullness:
- On real speech brought to −16 LUFS, the true-peak limiter reduced gain by at most 4.7 dB and *raised* the 4–12 kHz share by 0.5 dB, whatever the release (60–300 ms).
- The two-pass loudness search lands within 0.1 LU, so the limiter does not leave the whole signal quieter.
- On the very peaky synthetic voice, the limiter does catch its loud "s" bursts (−1.1 dB at 4–12 kHz). Real speech did not show this.
- The dynamics stages do account for most of the remaining jitter once noise removal is blended out (about 0.8 dB with Naturalness 100%).

**4. Export.** Not the cause. On the clean real clip, MP3 at 128/192/256 kbps (the app's LAME) and Opus at 64/96/128 kbps (libopus, standing in for the browser encoder) all changed 4–12 kHz by **0.0 dB**. LAME's automatic low-pass sits above that range (about 17 kHz at 128 kbps). The Studio defaults are MP3 192 kbps and Opus at the chosen bitrate. The editor defaults are MP3 192 and Opus 96.

### What changed
| Where | Change | Why (measured) |
|---|---|---|
| Studio log-MMSE noise tracker | The analysis pass now measures the recording's **background spectrum**. In bins more than 9 dB above it, the tracker may fall but not rise, so it cannot climb into the voice. | Clean real speech, log-MMSE alone: distance 3.65 → 0.52 dB, jitter 0.53 → 0.09 |
| Auto-skip | **No noise removal and no gap gate** when the recording is already quiet (Studio: speech ≥ 45 dB over the floor and floor ≤ −62 dBFS; editor: 10th percentile ≤ −62 dBFS, 90th ≥ 40 dB above it, and a dry room, since RNNoise also removes some echo). A note on the result says so. | Clean real clip: Studio Podcast jitter 1.20 → 0.25 |
| Echo removal | Scaled by the measured RT60: off below 0.2 s, full from 0.35 s. A note says so. | The dry clean clip no longer loses sustained vowels; the 0.4–1.2 s echo tests still pass |
| De-esser | Trigger −8 → **−5 dB** band-to-full ratio (both engines) | 4–12 kHz cost at 50%: −2.7 → −1.6 dB |
| **Natural voice** preset (new default, Studio and editor) | Full noise removal underneath (log-MMSE + RNNoise 100%), **Naturalness 40%**, de-esser 25%, gate 6 dB with 350 ms release / 250 ms hold, Presence and air 50%, exciter 20% | See results |
| **Naturalness** slider (0–100%) | Blends the voice from *before* noise removal back in, time-aligned, **only while someone is speaking**: a level detector between "background + 3 dB" and "speech − 6 dB", 5 ms attack, 150 ms release, so word endings count as speech. Pauses keep the full noise removal. It also halves the gate depth at 100%. | Synthetic 10 dB: jitter 1.20 → 0.82 at 100% while the pauses stay 7 dB under the input |
| **Presence and air** stage (replaces the old Clarity EQ; the slider keeps its place) | After noise removal: peaking +4 dB max at 3.2 kHz, Q 0.7 (about 2–5 kHz), and a high shelf +3.5 dB max at 9 kHz (skipped on phone-band audio). Optional **harmonic exciter**: the 2.5–9 kHz band is squared, normalised by its own level, high-passed at 5 kHz and mixed in. Squaring makes only 2nd-order products (≤ 18 kHz), so nothing aliases: a 7 kHz tone gives its 14 kHz harmonic, and 21 kHz stays at −161 dB. | +3.0 dB at 2.5–4.5 kHz, +2.5 dB at 11–13 kHz, lows ±0.1 dB; exciter +6.1 dB at 8–12 kHz on a dull mic |
| Auto | RNNoise share 80% when speech is less than 30 dB above the floor (35% otherwise); de-esser 40%; gate release 250 ms; exciter on dull or phone-band audio | Bursty noise (traffic, voices) is RNNoise's strength |
| Editor | Same Natural voice preset, Naturalness (speech-gated), Presence and air, exciter, auto-skip, gate release/hold per preset, −5 dB de-ess trigger; old presets keep their character with Presence and air in place of the fixed 4.2 kHz/11 kHz boosts | |

### Results on real speech (from `tests/report/ab-voice.md`)
| Condition | Processing | Gain jitter ↓ | 4–12 kHz vs clean | Pauses re speech ↓ | Word tails |
|---|---|---|---|---|---|
| Clean mic | Studio Podcast, before | 1.20 | +0.2 dB | −44.3 | −0.9 |
| | Studio Podcast, after | **0.25** | +0.7 | −40.3 (noise removal skipped) | +3.7 |
| | **Studio Natural voice** | 0.30 | **+1.1** | −41.3 (skipped) | +3.0 |
| | Editor Podcast, before → after | 0.39 → **0.25** | 0.0 → +0.4 | −49.4 → −42.3 | +1.9 → +2.7 |
| | **Editor Natural voice** | 0.25 | +0.5 | −43.4 | +1.8 |
| Noisy room, street noise 10 dB | Studio Podcast, before | 1.62 | +0.2 | −32.5 | +16.2 |
| | Studio Podcast, after | 1.21 | +0.7 | −21.5 | +19.3 |
| | Studio Auto, before → after | 1.20 → 1.15 | +0.2 → +1.1 | −28.0 → −27.7 | |
| | **Studio Natural voice** | **0.67** | **+1.1** | −22.5 | +18.1 |
| | Editor Podcast, before → after | 1.29 → 1.29 | 0.0 → +0.4 | −48.3 → −48.4 | |
| | **Editor Natural voice** | **0.73** | +0.6 | −29.7 | +13.8 |
| Noisy room, street noise 0 dB | Studio Podcast, before → after | 1.67 → 1.42 | −0.2 → +0.5 | −20.8 → −14.6 | |
| | Studio Auto, before → after | 1.22 → 1.39 | −0.2 → +0.9 | −18.0 → −20.2 | |
| | **Studio Natural voice** | **0.77** | +1.0 | −12.6 | |
| Echoey room 0.6 s | Studio Podcast, before → after | 1.23 → 0.90 | 0.0 → +0.4 | −42.1 → −36.7 | +13.3 → +14.8 |
| | **Studio Natural voice** | **0.44** | +0.9 | −36.2 | +17.1 |
| | Editor Podcast → Natural voice | 1.08 → **0.54** | +0.1 → +0.4 | −45.6 → −43.0 | |

**Reading it:**
- Flutter (gain jitter) against the old Podcast preset:
  - Studio Natural voice: 54–75% lower in every condition.
  - Editor Natural voice: 36–50% lower.
  - Studio Podcast on a clean recording: 79% lower.
- No processing makes the voice duller any more: 4–12 kHz is now at or above the clean voice (+0.4 to +1.1 dB).

**Trade-offs (honest):**
- On loud, bursty street noise the new **Studio Podcast removes less noise in the pauses** than before (−21.5 vs −32.5 dB re speech at 10 dB SNR). The old noise estimate drifted high, which removed more noise in pauses but also ate the voice; that was the robotic sound.
- For very noisy rooms use **Auto**, which now uses more RNNoise (pauses −27.7 vs −28.0 before), or raise *Noise removal*. At 0 dB SNR, Auto removes more noise than before (−20.2 vs −18.0) but flutters a little more (jitter 1.39 vs 1.22).
- At 0 dB SNR (noise as loud as the voice), Natural voice keeps noticeably more noise (−12.6 dB); a cleaner result there needs a stronger neural denoiser than ships today.
- No listening test was possible here; please judge by ear (see the checklist in the pull request).

### Studio checks after the change
- Same 6 known failures as before the change (`TEST_REPORT.md`); values are slightly better on 4 of them (for example echo 1.2 s correlation 0.842 → 0.847).
- All SI-SDR, floor, loudness, true-peak, seam, stem and repeat checks pass.

---

## Previous tuning record (2.0.0, still valid unless changed above)

All values were chosen by running the seeded fixtures in `tests/fixtures.mjs` and comparing numbers in `tests/studio-engine.test.mjs`.

| Stage | Final value | Evidence |
|---|---|---|
| High-pass | 80 Hz, 4th-order Butterworth (phone preset 110 Hz, music 40 Hz) | removes rumble; voice fixtures carry nothing below 70 Hz |
| Noise tracker | per-bin 20th-percentile tracker in dB (+0.2 dB/frame up, −0.8 down; ×4 during the first second), bias correction +6.5 dB (×4.48) | a minimum-follower under-estimated noise by ~7 dB and removed almost nothing; the quantile tracker gave +9 to +31 dB SI-SDR |
| log-MMSE | decision-directed ξ (α = 0.98, ξmin −25 dB), noise over-estimate ×1.25, gain floor −26 dB at full strength | floor drop ≥ 15 dB on hiss/fan/hum |
| RNNoise blend | 35 % of full strength in Standard (100 % in Fast) | 0 % lost floor reduction on non-stationary noise; 100 % capped SI-SDR (RNNoise scores only 6.3 dB on the clean synthetic voice); 35 % kept every case above +6 dB |
| Echo removal | late-reverb model, 50 ms boundary, over-subtraction = control × 1.6 for RT60 < 0.6 s, × 0.7 for RT60 > 1 s, floor −12 dB | RT60 −37 % / −44 % / −75 % at 0.4 / 0.8 / 1.2 s; voice correlation 0.863 / 0.852 / 0.842 |
| Learned noise sample | profile × (1 + 2·amount), extra −6 dB gain floor | +1.9 dB before the change, passes ≥ 3 dB after |
| Warmth | low shelf 160 Hz up to +5 dB, cut at 320 Hz up to −4 dB (control 0–100) | presets use 45–70 % |
| Clarity | presence 4 kHz up to +5 dB; air shelf 11 kHz up to +4 dB only when measured bandwidth ≥ 12 kHz | prevents boosting hiss on phone audio |
| De-esser | dynamic notch 6.5 kHz, threshold −8 dB band-to-full ratio | |
| Leveler | 400 ms window, 200 ms look-ahead, ±9 dB, 350 ms smoothing, works around the measured speech level (clamped −40…−16 dBFS) | a hum fixture once produced "no speech" (−120 dB) and crushed the audio; fallback to the 90th-percentile level fixed it |
| Compressor | threshold speech level + 4 dB, ratio 1 + 3 × evening (≈ 2.8:1), 15 ms / 100 ms | |
| Gap expander | threshold speech level − 26 dB, 150 ms hold, 10 ms look-ahead, range 14 × evening dB | breaths reduced, not removed |
| Limiter | 4× oversampled detector, 2.5 ms look-ahead, 60 ms release, ceiling × 0.995 | true peak ≤ ceiling in every test |
| Loudness | exact two-pass gain from stored K-weighted energies; limiter loss corrected by search (cached ≤ 10 min, one probe pass beyond) | within 0.25 LU on every preset |
| Naturalness guard | voice-band (100 Hz–4 kHz) magnitude correlation ≥ 0.9 to the original, musical noise ≤ 6 blips/s | Auto backs off strength and says so |
