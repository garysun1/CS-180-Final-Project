#!/usr/bin/env bash
# Rebuild the voiced cut 21 on a fresh machine from what is saved on this branch, and check it.
# Needs python3, numpy and ffmpeg (no other models or downloads).
# usage: bash film/tools/restore.sh [OUT_DIR]        (default: a new temporary folder)
set -euo pipefail
root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
out=${1:-$(mktemp -d)}; mkdir -p "$out"
cut="$root/film/cuts/cut21"
python3 -c 'import numpy' 2>/dev/null || pip install -q numpy

python3 -I "$root/film/tools/narration/build_narration.py" "$root/film/narration/takes" "$out" >/dev/null
python3 -I "$root/film/tools/narration/mix_narration.py" "$cut/worlds_cut21_novoice_720.mp4" \
  "$out/narration_cut21.wav" "$out/worlds_cut21_jonah_v2_720.mp4"

# the narration track should be the saved one, sample for sample (a different ffmpeg can differ slightly)
want=8e5b4d94108a751fbcae8637649830fe   # v2, built 9 Dec with ffmpeg 6.1.1
got=$(md5sum "$out/narration_cut21.wav" | cut -d' ' -f1)
[ "$want" = "$got" ] && echo "narration track: identical to the saved build" \
  || echo "narration track: differs from the saved build ($got); listen before using it"

# the picture must be the saved cut's, frame for frame
a=$(ffmpeg -v error -i "$cut/worlds_cut21_jonah_v2_720.mp4" -map 0:v -f md5 -)
b=$(ffmpeg -v error -i "$out/worlds_cut21_jonah_v2_720.mp4" -map 0:v -f md5 -)
[ "$a" = "$b" ] && echo "picture: identical to the saved cut" || { echo "picture differs from the saved cut"; exit 1; }
echo "rebuilt: $out/worlds_cut21_jonah_v2_720.mp4"
