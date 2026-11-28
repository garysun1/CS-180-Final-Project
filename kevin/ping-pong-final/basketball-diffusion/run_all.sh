#!/bin/sh
set -eu
PROJECT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
EXPERIMENT_PYTHON="$PROJECT_DIR/.venv/bin/python"
if [ ! -x "$EXPERIMENT_PYTHON" ]; then
    uv venv "$PROJECT_DIR/.venv" --python 3.11
    uv pip install --python "$EXPERIMENT_PYTHON" -r "$PROJECT_DIR/requirements-lock.txt"
fi
"$EXPERIMENT_PYTHON" "$PROJECT_DIR/prepare_source.py"
HF_HUB_DISABLE_XET=1 "$EXPERIMENT_PYTHON" "$PROJECT_DIR/prepare_models.py"
"$EXPERIMENT_PYTHON" -m pytest -q "$PROJECT_DIR/test_sampler.py" "$PROJECT_DIR/test_video.py"
PYTORCH_ENABLE_MPS_FALLBACK=1 "$EXPERIMENT_PYTHON" "$PROJECT_DIR/benchmark.py"
PYTORCH_ENABLE_MPS_FALLBACK=1 "$EXPERIMENT_PYTHON" "$PROJECT_DIR/render_video.py"
PYTORCH_ENABLE_MPS_FALLBACK=1 "$EXPERIMENT_PYTHON" "$PROJECT_DIR/render_style_grid.py"
"$EXPERIMENT_PYTHON" "$PROJECT_DIR/make_report.py"
"$EXPERIMENT_PYTHON" "$PROJECT_DIR/verify_exports.py"
