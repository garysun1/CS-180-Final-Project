#!/usr/bin/env bash
# Depth for your own videos, in the browser (portal/depth.js): ONNX Runtime Web and Depth Anything V2
# Small. Best effort: on any failure the editor keeps its fallback (higher in the frame = farther).
#   bash scripts/fetch_depth_web.sh VENDOR_DIR MODELS_DIR
# Writes VENDOR_DIR/ort/ (the runtime) and MODELS_DIR/depth/ with models.json naming the file each
# backend loads: fp16 on the GPU (WebGPU), int8 on the CPU (WebAssembly), both onnx-community exports
# (Apache-2.0); if those can't be fetched, the full-precision export the offline pipeline uses, for both.
set -uo pipefail
VENDOR="${1:?usage: fetch_depth_web.sh VENDOR_DIR MODELS_DIR}"; MODELS="${2:?}"
ORT_VER=1.20.1
HF=https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx
GH=https://github.com/fabio-sim/Depth-Anything-ONNX/releases/download/v2.0.0/depth_anything_v2_vits.onnx
get() { curl -fsSL --retry 4 -o "$2.part" "$1" && mv "$2.part" "$2"; }
mkdir -p "$VENDOR/ort" "$MODELS/depth"
if [ ! -s "$VENDOR/ort/ort.webgpu.min.mjs" ]; then
  tmp="$(mktemp -d)"
  if get "https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-$ORT_VER.tgz" "$tmp/pkg.tgz" && tar -xzf "$tmp/pkg.tgz" -C "$tmp"; then
    cp "$tmp/package/dist/ort.webgpu.min.mjs" "$tmp/package/dist/ort-wasm-simd-threaded.jsep.mjs" \
       "$tmp/package/dist/ort-wasm-simd-threaded.jsep.wasm" "$VENDOR/ort/"
    cp "$tmp/package/LICENSE" "$VENDOR/ort/LICENSE" 2>/dev/null || true
  else
    echo "warning: no ONNX Runtime Web $ORT_VER; your videos get no depth map" >&2
  fi
  rm -rf "$tmp"
fi
cd "$MODELS/depth"
if [ -s models.json ]; then exit 0; fi
if { [ -s depth_fp16.onnx ] || get "$HF/model_fp16.onnx" depth_fp16.onnx; } && { [ -s depth_int8.onnx ] || get "$HF/model_int8.onnx" depth_int8.onnx; }; then
  echo '{"webgpu": "depth_fp16.onnx", "wasm": "depth_int8.onnx"}' > models.json
elif [ -s depth_anything_v2_vits.onnx ] || get "$GH" depth_anything_v2_vits.onnx; then
  echo '{"webgpu": "depth_anything_v2_vits.onnx", "wasm": "depth_anything_v2_vits.onnx"}' > models.json
else
  echo "warning: no depth model; your videos get no depth map" >&2
fi
exit 0
