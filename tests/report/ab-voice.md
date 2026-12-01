# A/B voice measurements

Generated 2026-11-30 16:21 UTC by `tests/ab-voice.mjs` (before = previous release).

| Clip | Processing | 4–12 kHz vs clean (dB) | 4–6 / 6–8 / 8–12 kHz | Gain jitter (dB) ↓ | Warble (dB) ↓ | Spectral distance 0.1–4 / 4–12 kHz (dB) ↓ | Pauses re speech (dB) ↓ | Word tails (dB) | Skipped noise removal |
|---|---|---|---|---|---|---|---|---|---|
| synthetic · pink noise 10 dB | input (unprocessed) | -0.8 | -0.7 / -1.0 / -0.4 | 0.00 | 1.94 | 8.08 / 20.42 | -12.3 | +20.1 |  |
| synthetic · pink noise 10 dB | Studio · Podcast (before) | -1.8 | -0.8 / -3.2 / -0.8 | 1.19 | 2.09 | 7.55 / 8.60 | -28.3 | +6.4 |  |
| synthetic · pink noise 10 dB | Studio · Auto (before) | -4.1 | -3.3 / -5.7 / -2.2 | 0.28 | 1.95 | 8.36 / 20.61 | -12.7 | +19.6 |  |
| synthetic · pink noise 10 dB | Editor · Podcast (before) | -6.8 | -5.6 / -8.2 / -5.9 | 1.58 | 2.07 | 6.53 / 7.21 | -31.5 | +12.4 |  |
| synthetic · pink noise 10 dB | Studio · Podcast (after) | -1.5 | -1.1 / -2.1 / -0.9 | 1.08 | 2.05 | 7.02 / 8.87 | -27.5 | +10.5 |  |
| synthetic · pink noise 10 dB | Studio · Auto (after) | -3.3 | -3.0 / -3.9 / -2.3 | 0.32 | 1.94 | 8.06 / 19.88 | -13.5 | +18.9 |  |
| synthetic · pink noise 10 dB | Studio · Natural voice | -2.1 | -1.9 / -2.4 / -1.7 | 0.79 | 2.01 | 6.11 / 14.89 | -23.4 | +14.4 |  |
| synthetic · pink noise 10 dB | Editor · Podcast (after) | -6.9 | -6.4 / -7.6 / -6.5 | 1.58 | 2.07 | 6.73 / 7.18 | -31.4 | +12.4 |  |
| synthetic · pink noise 10 dB | Editor · Natural voice | -4.1 | -3.8 / -4.5 / -3.6 | 0.86 | 1.95 | 7.40 / 15.81 | -24.3 | +15.4 |  |
| synthetic · fan 5 dB | input (unprocessed) | -0.0 | -0.0 / -0.0 / -0.0 | 0.00 | 0.71 | 1.69 / 0.70 | -10.3 | +21.9 |  |
| synthetic · fan 5 dB | Studio · Podcast (before) | -4.9 | -3.8 / -6.5 / -3.3 | 1.24 | 1.29 | 5.67 / 5.23 | -24.3 | +6.3 |  |
| synthetic · fan 5 dB | Studio · Auto (before) | -4.1 | -3.3 / -5.6 / -2.5 | 0.38 | 0.77 | 2.44 / 2.06 | -12.0 | +20.5 |  |
| synthetic · fan 5 dB | Editor · Podcast (before) | -6.7 | -6.2 / -7.8 / -5.0 | 0.89 | 1.06 | 4.57 / 4.24 | -20.9 | +18.8 |  |
| synthetic · fan 5 dB | Studio · Podcast (after) | -4.7 | -4.4 / -5.3 / -3.7 | 0.96 | 1.06 | 5.60 / 4.61 | -24.0 | +9.2 |  |
| synthetic · fan 5 dB | Studio · Auto (after) | -2.9 | -2.8 / -3.3 / -2.3 | 0.40 | 0.77 | 2.47 / 1.93 | -13.1 | +19.7 |  |
| synthetic · fan 5 dB | Studio · Natural voice | -3.8 | -3.8 / -4.1 / -3.1 | 0.62 | 0.88 | 3.85 / 5.18 | -15.8 | +17.5 |  |
| synthetic · fan 5 dB | Editor · Podcast (after) | -6.3 | -6.5 / -6.6 / -5.1 | 0.88 | 1.05 | 4.87 / 4.20 | -21.0 | +18.7 |  |
| synthetic · fan 5 dB | Editor · Natural voice | -3.2 | -3.3 / -3.4 / -2.7 | 0.60 | 0.87 | 3.40 / 4.14 | -20.4 | +18.8 |  |
| synthetic · room 0.8 s | input (unprocessed) | -0.1 | -0.1 / -0.1 / -0.2 | 0.00 | 1.89 | 4.72 / 7.49 | -12.1 | +26.3 |  |
| synthetic · room 0.8 s | Studio · Podcast (before) | -5.2 | -4.0 / -6.7 / -3.9 | 0.93 | 2.10 | 6.03 / 9.30 | -16.2 | +21.8 |  |
| synthetic · room 0.8 s | Studio · Auto (before) | -4.9 | -3.8 / -6.5 / -3.6 | 0.91 | 2.04 | 5.38 / 7.49 | -16.6 | +21.1 |  |
| synthetic · room 0.8 s | Editor · Podcast (before) | -18.0 | -16.7 / -19.1 / -18.2 | 0.84 | 2.15 | 6.24 / 6.60 | -13.6 | +24.8 |  |
| synthetic · room 0.8 s | Studio · Podcast (after) | -4.5 | -4.0 / -5.1 / -3.9 | 0.71 | 1.96 | 5.50 / 7.59 | -15.7 | +22.2 |  |
| synthetic · room 0.8 s | Studio · Auto (after) | -4.1 | -3.7 / -4.6 / -3.6 | 0.82 | 1.98 | 5.40 / 7.42 | -16.2 | +21.5 |  |
| synthetic · room 0.8 s | Studio · Natural voice | -4.5 | -4.2 / -4.7 / -4.3 | 0.45 | 1.92 | 5.47 / 8.04 | -13.7 | +24.4 |  |
| synthetic · room 0.8 s | Editor · Podcast (after) | -18.0 | -17.3 / -18.6 / -18.0 | 0.84 | 2.15 | 6.44 / 6.53 | -13.5 | +24.8 |  |
| synthetic · room 0.8 s | Editor · Natural voice | -5.2 | -4.9 / -5.5 / -5.0 | 0.40 | 1.95 | 5.51 / 7.68 | -13.1 | +25.3 |  |
| real · clean mic | input (unprocessed) | 0.0 | 0.0 / 0.0 / 0.0 | 0.00 | 0.00 | 0.00 / 0.00 | -44.8 | 0.0 |  |
| real · clean mic | Studio · Podcast (before) | +0.2 | +0.7 / -1.3 / +1.7 | 1.20 | 1.20 | 5.53 / 5.51 | -44.3 | -0.9 |  |
| real · clean mic | Studio · Auto (before) | +0.1 | +0.6 / -1.4 / +1.6 | 0.65 | 0.65 | 2.98 / 2.98 | -42.4 | +0.8 |  |
| real · clean mic | Editor · Podcast (before) | -0.0 | +0.8 / -1.5 / +1.3 | 0.39 | 0.39 | 2.83 / 2.85 | -49.4 | +1.9 |  |
| real · clean mic | Studio · Podcast (after) | +0.7 | +0.5 / -0.0 / +1.7 | 0.25 | 0.25 | 3.12 / 2.97 | -40.3 | +3.7 | yes |
| real · clean mic | Studio · Auto (after) | +1.0 | +0.7 / +0.5 / +1.9 | 0.24 | 0.24 | 2.94 / 2.82 | -40.4 | +3.6 | yes |
| real · clean mic | Studio · Natural voice | +1.1 | +0.8 / +0.8 / +1.7 | 0.30 | 0.30 | 2.67 / 3.91 | -41.3 | +3.0 | yes |
| real · clean mic | Editor · Podcast (after) | +0.4 | +0.5 / -0.4 / +1.3 | 0.25 | 0.25 | 3.27 / 3.16 | -42.3 | +2.7 | yes |
| real · clean mic | Editor · Natural voice | +0.5 | +0.5 / +0.2 / +1.0 | 0.25 | 0.25 | 2.36 / 3.35 | -43.4 | +1.8 | yes |
| real · noisy room (street noise 10 dB) | input (unprocessed) | -0.0 | +0.0 / -0.0 / -0.0 | 0.00 | 1.66 | 6.26 / 6.20 | -17.7 | +19.0 |  |
| real · noisy room (street noise 10 dB) | Studio · Podcast (before) | +0.2 | +0.4 / -1.2 / +1.8 | 1.62 | 2.14 | 6.53 / 7.16 | -32.5 | +16.2 |  |
| real · noisy room (street noise 10 dB) | Studio · Auto (before) | +0.2 | +0.3 / -1.1 / +1.8 | 1.20 | 1.91 | 5.36 / 5.74 | -28.0 | +16.2 |  |
| real · noisy room (street noise 10 dB) | Editor · Podcast (before) | -0.0 | +0.7 / -1.6 / +1.3 | 1.29 | 1.73 | 5.22 / 5.67 | -48.3 | +10.9 |  |
| real · noisy room (street noise 10 dB) | Studio · Podcast (after) | +0.7 | +0.2 / +0.0 / +1.8 | 1.21 | 1.81 | 5.21 / 5.77 | -21.5 | +19.3 |  |
| real · noisy room (street noise 10 dB) | Studio · Auto (after) | +1.1 | +0.5 / +0.6 / +2.0 | 1.15 | 1.76 | 4.70 / 5.21 | -27.7 | +16.2 |  |
| real · noisy room (street noise 10 dB) | Studio · Natural voice | +1.1 | +0.7 / +0.9 / +1.8 | 0.67 | 1.69 | 5.54 / 6.11 | -22.5 | +18.1 |  |
| real · noisy room (street noise 10 dB) | Editor · Podcast (after) | +0.4 | +0.5 / -0.3 / +1.4 | 1.29 | 1.72 | 5.40 / 5.69 | -48.4 | +10.7 |  |
| real · noisy room (street noise 10 dB) | Editor · Natural voice | +0.6 | +0.6 / +0.3 / +1.1 | 0.73 | 1.65 | 5.92 / 6.50 | -29.7 | +13.8 |  |
| real · noisy room (street noise 0 dB) | input (unprocessed) | -0.0 | +0.3 / -0.2 / -0.1 | 0.00 | 2.59 | 10.54 / 10.59 | -9.6 | +27.0 |  |
| real · noisy room (street noise 0 dB) | Studio · Podcast (before) | -0.2 | -0.3 / -1.6 / +1.4 | 1.67 | 2.76 | 7.85 / 8.34 | -20.8 | +24.6 |  |
| real · noisy room (street noise 0 dB) | Studio · Auto (before) | -0.2 | -0.3 / -1.5 / +1.4 | 1.22 | 2.61 | 7.67 / 7.92 | -18.0 | +24.6 |  |
| real · noisy room (street noise 0 dB) | Editor · Podcast (before) | -0.1 | +0.7 / -1.6 / +1.2 | 1.67 | 2.53 | 7.48 / 7.53 | -24.8 | +24.0 |  |
| real · noisy room (street noise 0 dB) | Studio · Podcast (after) | +0.5 | -0.5 / -0.1 / +1.8 | 1.42 | 2.62 | 7.43 / 7.93 | -14.6 | +26.4 |  |
| real · noisy room (street noise 0 dB) | Studio · Auto (after) | +0.9 | -0.2 / +0.5 / +2.0 | 1.39 | 2.57 | 6.96 / 7.39 | -20.2 | +22.7 |  |
| real · noisy room (street noise 0 dB) | Studio · Natural voice | +1.0 | +0.4 / +0.9 / +1.7 | 0.77 | 2.56 | 9.26 / 9.52 | -12.6 | +25.9 |  |
| real · noisy room (street noise 0 dB) | Editor · Podcast (after) | +0.5 | +0.5 / -0.3 / +1.4 | 1.67 | 2.52 | 7.61 / 7.50 | -25.0 | +23.8 |  |
| real · noisy room (street noise 0 dB) | Editor · Natural voice | +0.6 | +0.7 / +0.3 / +1.1 | 0.88 | 2.49 | 9.37 / 9.53 | -16.0 | +25.1 |  |
| real · echoey room (0.6 s) | input (unprocessed) | -0.1 | -0.1 / -0.0 / -0.2 | 0.00 | 2.70 | 8.24 / 8.28 | -37.4 | +17.5 |  |
| real · echoey room (0.6 s) | Studio · Podcast (before) | +0.0 | +0.6 / -1.4 / +1.4 | 1.23 | 2.85 | 7.81 / 8.09 | -42.1 | +13.3 |  |
| real · echoey room (0.6 s) | Studio · Auto (before) | -0.1 | +0.5 / -1.6 / +1.2 | 1.10 | 2.71 | 7.05 / 7.06 | -40.2 | +12.9 |  |
| real · echoey room (0.6 s) | Editor · Podcast (before) | -0.4 | +0.5 / -1.8 / +0.7 | 1.09 | 2.83 | 8.11 / 8.25 | -46.0 | +16.6 |  |
| real · echoey room (0.6 s) | Studio · Podcast (after) | +0.4 | +0.4 / -0.2 / +1.3 | 0.90 | 2.66 | 8.01 / 8.15 | -36.7 | +14.8 | yes |
| real · echoey room (0.6 s) | Studio · Auto (after) | +0.6 | +0.5 / +0.2 / +1.3 | 1.03 | 2.66 | 7.50 / 7.63 | -37.5 | +13.9 | yes |
| real · echoey room (0.6 s) | Studio · Natural voice | +0.9 | +0.7 / +0.7 / +1.3 | 0.44 | 2.68 | 8.86 / 9.58 | -36.2 | +17.1 | yes |
| real · echoey room (0.6 s) | Editor · Podcast (after) | +0.1 | +0.3 / -0.5 / +0.9 | 1.08 | 2.83 | 8.25 / 8.27 | -45.6 | +17.0 |  |
| real · echoey room (0.6 s) | Editor · Natural voice | +0.4 | +0.4 / +0.1 / +0.7 | 0.54 | 2.73 | 8.23 / 8.84 | -43.0 | +16.9 |  |

## Export formats (clean real clip, before any processing)

| Format | 4–12 kHz change (dB) | 4–6 / 6–8 / 8–12 kHz |
|---|---|---|
| MP3 128 kbps (LAME, as in the app) | +0.0 | -0.0 / +0.0 / +0.0 |
| MP3 192 kbps (LAME, as in the app) | -0.0 | -0.0 / -0.0 / +0.0 |
| MP3 256 kbps (LAME, as in the app) | -0.0 | -0.0 / +0.0 / -0.0 |
| Opus 64 kbps (libopus, stand-in for the browser encoder) | +0.0 | +0.0 / +0.0 / +0.0 |
| Opus 96 kbps (libopus, stand-in for the browser encoder) | -0.0 | +0.1 / -0.0 / -0.0 |
| Opus 128 kbps (libopus, stand-in for the browser encoder) | +0.0 | +0.0 / +0.0 / +0.0 |
