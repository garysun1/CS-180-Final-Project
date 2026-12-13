# Worlds

A browser-based editor for selectively restyling static-camera video. Paint, click or keyframe where an AI style goes; everything else stays as filmed.

<a href="https://cs-180-worlds.vercel.app"><img src="docs/media/icons/square-arrow-out-up-right.svg" height="14" alt=""> <b>Open the editor</b></a>&nbsp;&nbsp;&nbsp;&nbsp;<a href="https://cs-180-worlds.vercel.app/writeup/"><img src="docs/media/icons/file-text.svg" height="14" alt=""> <b>Read the write-up</b></a>

![The editor on the Plaza clip: tools along the top, the scene's regions and moving objects on the right, and the timeline below.](docs/media/editor.jpg)

UC Berkeley CS 180 final project, Fall 2026, by Gary Sun, Jonah Cha, Kevin Chu and Lucas Zheng.

## Overview

AI video restyling tools regenerate every frame. Subjects are redrawn along with the background, and every edit needs another GPU pass. Worlds takes the opposite trade-off:

- **Several styles per shot.** Each style is placed by a mask: a painted shape, a segmented object, a depth range or a keyframed change over time.
- **Subjects are never redrawn.** No image model processes the moving people and vehicles. By default a subject that steps into a styled region takes on only that style's colours; it can instead stay exactly as filmed, or carry a world of its own. Pixels outside every mask are the camera's own.
- **One generation per style.** Each style is generated once per clip, so edits need no further inference, playback runs in the browser, and the styled background is temporally stable.

The price is a static camera.

| Kind of tool | Examples | Video | Region control | People never redrawn |
|---|---|:-:|:-:|:-:|
| Photo editors | Photoshop, Krita; MAST | ✗ | ✓ | – |
| Video-call backgrounds | Zoom, Google Meet | ✓ | ✗ | ✓ |
| AI video editors | Runway, Luma, Meta AI | ✓ | ✗ | ✗ |
| Masked video models | Wan VACE; LociArt | ✓ | ✓ | ✗ |
| **Worlds** | | ✓ | ✓ | ✓ |

## How it works

For a static camera, the per-pixel temporal median of a clip recovers the empty background. Worlds restyles that one image and composites the moving foreground over it. Each frame is built from four layers; the first three are computed once per clip, and the fourth is the user's edit.

1. **Background:** the per-pixel temporal median over about 150 frames.
2. **World:** Stable Diffusion 1.5 restyles the background once per style, with two ControlNets (Depth Anything V2 depth and an edge map) to keep the geometry and LCM-LoRA for few-step sampling.
3. **Segmentation:** static regions are segmented once with Grounding DINO and SAM 2, so they can be selected with a click. Moving people and vehicles are matted in every frame with YOLO11 and SAM 2.
4. **Mask:** the per-pixel weight of the world.

A WebGL fragment shader composites them at every pixel:

```
out = (1 − w)·F + w·[a·P + (1 − a)·R]
```

with *F* the camera frame, *R* the world, *a* the foreground matte, *w* the mask, and *P* the subject's appearance: *F* if kept as filmed, or by default *F* under a smooth grid of colour transforms fitted from the background to the world. A subject's *w* is sampled at its ground contact point, so it changes state as a whole when it steps into a mask.

| Filmed | Background | World | Composite |
|---|---|---|---|
| ![](docs/media/fig1-filmed.jpg) | ![](docs/media/fig1-empty.jpg) | ![](docs/media/fig1-world.jpg) | ![](docs/media/fig1-out.jpg) |

*Plaza clip: the road takes the Chalkboard world; the people on it are kept as filmed.*

Generating one style takes 78–158 s (median 95 s) on a 4-core CPU. An automated browser test checks that pixels outside every mask are identical to the camera frame.

## Features

- **Select** (V): click a region or a moving object, then pick a style. Double-click gives it the next style. Moving objects can cross, stay as filmed or carry their own world.
- **Paint** (B) with a brush or shapes; **Erase** (E); **Clear** sets every mask back to filmed.
- **Timed** (T): a world that starts at the playhead.
- **Compare** (C), **How it works** (H), **Surprise me** (S), **Present** (P).
- **Share** a link that reopens the same edit, or **Export** an MP4.
- **Your own video:** open a file from your computer (it is not uploaded). It gets depth, moving objects and the shader styles in the browser.

Each scene has five or six diffusion styles and eight procedural shader styles; `?styles=43` opens an extended set of 43.

## Getting started

The hosted site is `portal/artifact/page.html` plus the recorded scenes in `portal/hosted/`, assembled into `dist/` by `scripts/build_site.sh`. Vercel deploys `main`. To run it locally:

```bash
bash scripts/build_site.sh dist && python3 -m http.server -d dist 8000
```

The SD 1.5 + ControlNet pipeline and the live-camera kiosk are in `crossover/`:

```bash
pip install -r requirements.txt -r requirements-gen.txt
bash portal/fetch_vendor.sh && bash scripts/fetch_depth_model.sh
python -m crossover.prepare data/clips/raw/crowd01.mp4 --name crowd01   # background and depth
python -m crossover.generate --clean out/clips/crowd01/clean_bg.png \
    --depth out/clips/crowd01/depth_disparity.npy                       # one world per style
python -m crossover.portal_server                                     # the kiosk, at localhost:8000
```

The Grounding DINO + SAM 2 segmentations were made offline with scripts that are not in this repository. The header of `scripts/build_site.sh` explains how to replace the committed scenes. Each scene's moving objects ship with it (`media/<scene>_tracks.json`), so a first visit does not track the whole clip in the browser: Tennis has SAM 2 tracks, and the others the editor's own pass, saved by `portal/artifact/export_tracks.cjs`.

### Tests

```bash
python -m pytest tests
node portal/objects_test.mjs
node portal/depth_test.mjs
```

Browser checks against a built site: `portal/artifact/editor_e2e.cjs` and `portal/artifact/uploads_e2e.cjs`; `portal/smoke_test.cjs` covers the kiosk. Each file's header says how to run it.

## Repository layout

```
portal/       the editor: app.js (engine), editor.js (interface), timed.js, compositor.js
  artifact/   the hosted page and its browser tests
  hosted/     the recorded scenes (clips, worlds, mattes, segmentations)
crossover/    Python pipeline and kiosk server
scripts/      fetching and site build
tests/        Python tests
docs/         saved compositions, course guidelines, and docs/history/ (proposal, pitch, survey)
```

Unmerged experiments live on branches: `kevin` (sports-video worlds: Court Worlds, Wan2.2-Animate characters, SDXL keyframe restyles) and `codex/flux-video-morphs` (AdaIN and FLUX morphs for still objects).

## Limitations

The background is a single still image. That makes Worlds cheap and temporally stable, but a moving camera breaks the background estimate, and styled regions cannot move, so water, foliage and screens freeze.

## Data

| Scene | Source and licence |
|---|---|
| Plaza | `vtest.avi`, [OpenCV samples](https://github.com/opencv/opencv/tree/4.x/samples/data) (Apache-2.0) |
| Crowd | `crowd04`, [Small Crowd and Traffic Video Footages](https://huggingface.co/datasets/parsafaramarzi/Small-Crowd-and-Traffic-Video-Footages) (MIT) |
| Street | `cartraffic01`, same dataset (MIT) |
| Tennis | 30 s of [Zverev vs Medvedev, Australian Open 2024](https://www.youtube.com/watch?v=80_yDGIz_Rk), Australian Open on YouTube (standard YouTube licence; a short excerpt used for non-commercial coursework) |

## Acknowledgements

Built on the temporal-median background ([Piccardi, 2004](https://zenodo.org/records/891536)), [Stable Diffusion](https://arxiv.org/abs/2112.10752), [ControlNet](https://arxiv.org/abs/2302.05543), [Depth Anything V2](https://arxiv.org/abs/2406.09414), [LCM-LoRA](https://arxiv.org/abs/2311.05556), [Grounding DINO](https://arxiv.org/abs/2303.05499), [SAM 2](https://arxiv.org/abs/2408.00714) and [YOLO11](https://docs.ultralytics.com/models/yolo11/).
