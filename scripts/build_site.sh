#!/usr/bin/env bash
# Assembles the hosted editor as a static site in dist/ (what Vercel serves, see vercel.json):
#   index.html            portal/artifact/page.html in a minimal HTML skeleton
#   *.js                  the portal's page scripts (portal/*.js)
#   scenes.json, media/   the recorded scenes, committed in portal/hosted/ (scenes_k.json: the 43-style
#                         set, opened with ?styles=43)
#   vendor/               the video encoder Export loads (Mediabunny, fetched from npm), and the object
#                         detector that names objects (MediaPipe Tasks Vision, fetched from npm)
#   writeup/              the project write-up (writeup/index.html, its figures and the demo film), at /writeup/
#   models/               the detector's model (EfficientDet-Lite0, fetched from Google's model storage)
#   vendor/ort, models/depth  depth for your own videos (ONNX Runtime Web, Depth Anything V2 Small;
#                         scripts/fetch_depth_web.sh)
#
# The scene assets come from the offline pipeline (1-2 h on a CPU), so they are committed, not rebuilt
# here. After regenerating worlds, refresh them with:
#   python scripts/build_portal_artifact.py site && bash scripts/build_site.sh --refresh-assets site
#
#   bash scripts/build_site.sh [--refresh-assets BUILT_DIR] [OUT_DIR]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HOSTED="$ROOT/portal/hosted"
MB_VER=1.65.2
MP_VER=1.2.3

if [ "${1:-}" = "--refresh-assets" ]; then
  src="${2:?usage: build_site.sh --refresh-assets BUILT_DIR}"
  rm -rf "$HOSTED/media"
  mkdir -p "$HOSTED/media"
  cp "$src/scenes.json" "$HOSTED/"
  find "$src/media" -maxdepth 1 -type f -exec cp {} "$HOSTED/media/" \;
  du -sh "$HOSTED"
  exit 0
fi

OUT="${1:-$ROOT/dist}"
rm -rf "$OUT"
mkdir -p "$OUT/vendor"

# The page, wrapped the way the hosted artifact is (charset, viewport, base styles).
{
  printf '%s' '<!doctype html><html><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">'
  printf '%s\n' '<style>body{margin:0;font:14px system-ui}[hidden]{display:none!important}</style></head><body>'
  cat "$ROOT/portal/artifact/page.html"
  printf '%s\n' '</body></html>'
} > "$OUT/index.html"

for f in "$ROOT"/portal/*.js; do cp "$f" "$OUT/"; done
cp "$HOSTED/scenes.json" "$HOSTED/scenes_k.json" "$OUT/"
cp -r "$HOSTED/media" "$OUT/media"

# The write-up (the course's final deliverable), at /writeup/: plain HTML with its figures and the demo film
cp -r "$ROOT/writeup" "$OUT/writeup"

if [ -s "$ROOT/portal/vendor/mediabunny.min.mjs" ]; then
  cp "$ROOT/portal/vendor/mediabunny.min.mjs" "$OUT/vendor/"
else
  tmp="$(mktemp -d)"
  curl -fsSL --retry 4 -o "$tmp/pkg.tgz" "https://registry.npmjs.org/mediabunny/-/mediabunny-$MB_VER.tgz"
  tar -xzf "$tmp/pkg.tgz" -C "$tmp"
  cp "$tmp/package/dist/bundles/mediabunny.min.mjs" "$OUT/vendor/"
  rm -rf "$tmp"
fi

# The object detector (objects.js names objects with it; without it they are "Object 1", "Object 2"...)
mkdir -p "$OUT/models"
# (best effort: if a download fails, the site still builds and objects go unnamed)
if [ -s "$ROOT/portal/vendor/vision_bundle.mjs" ] && [ -d "$ROOT/portal/vendor/wasm" ]; then
  cp "$ROOT/portal/vendor/vision_bundle.mjs" "$OUT/vendor/"
  cp -r "$ROOT/portal/vendor/wasm" "$OUT/vendor/"
else
  tmp="$(mktemp -d)"
  if curl -fsSL --retry 4 -o "$tmp/pkg.tgz" "https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-$MP_VER.tgz" \
     && tar -xzf "$tmp/pkg.tgz" -C "$tmp"; then
    cp "$tmp/package/vision_bundle.mjs" "$OUT/vendor/"
    cp -r "$tmp/package/wasm" "$OUT/vendor/"
  else
    echo "warning: no object detector (tasks-vision $MP_VER); objects will be unnamed" >&2
  fi
  rm -rf "$tmp"
fi
if [ -s "$ROOT/portal/models/efficientdet_lite0.tflite" ]; then
  cp "$ROOT/portal/models/efficientdet_lite0.tflite" "$OUT/models/"
elif ! curl -fsSL --retry 4 -o "$OUT/models/efficientdet_lite0.tflite" \
    "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite"; then
  rm -f "$OUT/models/efficientdet_lite0.tflite"
  echo "warning: no object detector model; objects will be unnamed" >&2
fi

# Depth for your own videos (depth.js): ONNX Runtime Web and Depth Anything V2 Small (best effort too)
if [ -s "$ROOT/portal/vendor/ort/ort.webgpu.min.mjs" ] && [ -s "$ROOT/portal/models/depth/models.json" ]; then
  cp -r "$ROOT/portal/vendor/ort" "$OUT/vendor/"
  cp -r "$ROOT/portal/models/depth" "$OUT/models/"
else
  bash "$ROOT/scripts/fetch_depth_web.sh" "$OUT/vendor" "$OUT/models"
fi

echo "built $(find "$OUT" -type f | wc -l) files, $(du -sh "$OUT" | cut -f1), in $OUT"
