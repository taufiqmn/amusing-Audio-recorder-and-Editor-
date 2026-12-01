#!/usr/bin/env bash
# Downloads three public test clips (48 kHz) into samples/ for tests/ab-voice.mjs. They are not committed
# (samples/ is in .gitignore) and are used for measurement only.
#  - clean_freesound_33711.wav  clean read speech, full band (from the DeepFilterNet repository's assets)
#  - noise_freesound_2530.wav   real street/room noise, 34 s (same source)
#  - noisy_snr0.wav             the two mixed at 0 dB by DeepFilterNet's authors (×2 speech gain)
# Source: https://github.com/Rikorose/DeepFilterNet/tree/main/assets . The clips come from freesound.org via
# that project; check the licence there before redistributing them. Put your own recordings in samples/ too.
set -e
cd "$(dirname "$0")/.."
mkdir -p samples
for f in clean_freesound_33711.wav noise_freesound_2530.wav noisy_snr0.wav; do
  [ -s "samples/$f" ] || curl -fsSL -o "samples/$f" "https://raw.githubusercontent.com/Rikorose/DeepFilterNet/main/assets/$f"
done
ls -l samples
