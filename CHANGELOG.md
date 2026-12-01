# Changelog

## 2.1.0: Natural voice + Autotune
- **Less robotic, crisper Enhance** (editor and Studio), measured in `docs/TUNING.md`:
  - Studio noise tracker can no longer climb into the voice (it removed the quiet parts of clean speech: the "underwater/robot" sound).
  - Noise removal and the gap gate are skipped on recordings that are already quiet; echo removal is skipped in dry rooms.
  - New default preset **Natural voice**; new **Naturalness** slider (blends the original voice back in while you speak; pauses stay clean); de-esser only reacts to harsh S sounds; slower gate release keeps breaths and word endings.
  - New **Presence and air** stage after noise removal (2–5 kHz lift + air shelf) with an optional alias-free **harmonic exciter**.
- **Autotune** page (`/studio/#autotune`, and an Autotune button in the recorder header): YIN pitch detection with octave-error guard, key detection, key/scale, retune speed, amount, humanize, reference pitch, live pitch graph, A/B, undo, WAV/MP3/FLAC/Opus download, send back to the timeline. Formant-preserving TD-PSOLA in the worker, streamed.
- Tests: `tests/autotune.test.mjs`, `tests/voice-quality.test.mjs`, `tests/e2e_autotune.py`, A/B run `tests/ab-voice.mjs`; `npm test` now runs every file even if one fails.
- Service-worker versions bumped (`takeflow-v2.1.0`, `enhance-studio-v1.1.0`).

## 2.0.0: Timeline home page + Enhance Studio
- Home page is now a clip-based timeline editor: cutter (C), select (S), undo, record at the playhead, Fill gaps switch, customizable keyboard shortcuts.
- The earlier Takeflow editor moved to `/classic`.
- `/studio/` added: Enhance (bulk), Convert, Mic Check (see 1.1.0 below).

## 1.1.0 — Enhance Studio
- New `/studio/` with Enhance (bulk queue, folders, presets incl. Auto, A/B, spectrograms, stems, noise sample, ZIP), Convert (WAV/FLAC/MP3/M4A/Opus/OGG, tags, normalize, trim, video audio extraction) and Mic Check (with record-then-enhance).
- New streaming engine: repair, log-MMSE + RNNoise noise removal, room-echo removal, tone, de-esser, leveler, compressor, gap expander, true-peak limiter, exact two-pass loudness, naturalness guard.
- Strict Content-Security-Policy for the Studio; self-hosted fonts; no runtime network calls.
- Editor: link to the Studio; service-worker cache version bumped.

## 1.0.0 — Takeflow
- Voice recorder and editor with punch-in recording, enhancement presets and WAV/FLAC/MP3/Opus export.
