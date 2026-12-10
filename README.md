# Worlds

**A video editor where you choose which parts of a scene an AI style repaints and which parts stay real.**

UC Berkeley CS 180 final project, Fall 2026 · **[Try it in the browser](https://cs-180-worlds.vercel.app)** (no install)

![The editor on the plaza clip: the lawns in Van Gogh, the road in toy bricks and the gravel in mosaic. The people walking through are as filmed. On the right, the list of the scene's objects and the world each one has.](docs/media/editor.jpg)

Each style is painted once, onto a picture of the empty scene. After that, every edit is a mask, so trying an idea costs nothing and the clip plays in the browser.

## What you can do

- **Click** an object (a lawn, the stands, a building) to select it, then pick a style in the panel. **Double-click** gives it the next style in the panel's order. Every object is also in the Objects list. Each scene has five or six AI styles and eight live filters (shaders, no AI). The 43-style set opens with `?styles=43`.
- **Paint** (B): pick a style, then paint with the brush or a shape. Strokes in one style make one mask; picking a style changes nothing already painted (Select changes a mask's style), and N starts a new mask in the same style. The Object shape gives each thing you click the style, in a mask of its own. **Erase** (E). **Clear** sets every mask back to filmed (undo brings them back).
- **Timed** (T): a world you pick starts at the playhead, so an object can change during the clip.
- **Compare** (C) the filmed and edited picture, see **How it works** (H) layer by layer, **Surprise me** (S: each press shows the next of a few looks picked for the scene), **Present** (P).
- **Share** a link that opens the same edit (`#scene=plaza&w=o1:van-gogh`), or **Export** an MP4.
- **Your own video:** open a file from your computer (it is not uploaded). It gets depth, its moving objects and the filter styles in the browser (shaders, not AI), but no object list or AI styles, so it opens in Paint.

People and anything else that moves always keep the camera's pixels. Saved compositions: [docs/compositions.md](docs/compositions.md).

## How it works

Every frame is built from four layers. Three are made once per clip; the fourth, the mask, is what you edit.

1. **Empty scene:** each pixel's median over the clip. The camera is on a tripod, so anyone who keeps moving drops out.
2. **Worlds:** Stable Diffusion XL redraws the empty scene once per style (InstantStyle for the style, ControlNet with depth from Depth Anything V2 and edges for the layout). Each object keeps its own broad colour, so the style shows as texture.
3. **Objects:** still parts of the scene are found once with Grounding DINO and SAM 2.1 (19 to 31 per scene). Moving people and cars are cut out in every frame (YOLO11 and SAM 2.1).
4. **Mask:** how much of the world shows at each pixel.

A WebGL shader blends them per pixel: `out = F + w·(1 − a)·(R − B)`, with F the filmed frame, B the empty scene, R the world, a the cut-out and w the mask. Where w = 0, or on a person, the output is exactly the filmed pixel.

| | Video | Customization | People untouched | Moving camera |
|---|---|---|---|---|
| Photo editors (Photoshop, Krita; MAST) | ✗ | ✓ | – | – |
| Video-call backgrounds (Zoom, Google Meet) | ✓ | ✗ | ✓ | ✓ |
| AI video editors (Runway, Luma, Meta AI) | ✓ | ✗ | ✗ | ✓ |
| Masked video models (Wan VACE; LociArt) | ✓ | ✓ | ✗ | ✓ |
| **Worlds** | ✓ | ✓ | ✓ | ✗ |

The price is the tripod: a moving camera breaks the empty scene.

## Run it

The hosted site is `portal/artifact/page.html` and the recorded scenes in `portal/hosted/`, assembled into `dist/` by `scripts/build_site.sh` and served by Vercel; a push to `main` deploys it. To run it locally:

```bash
bash scripts/build_site.sh dist && python3 -m http.server -d dist 8000
```

The SDXL worlds and the Grounding DINO + SAM 2.1 objects were made offline, with scripts that are not in this repository. `crossover/` holds the earlier pipeline (Stable Diffusion 1.5 + ControlNet, `python -m crossover.prepare`, `crossover.generate`) and the live-camera kiosk:

```bash
pip install -r requirements.txt -r requirements-gen.txt
bash portal/fetch_vendor.sh && bash scripts/fetch_depth_model.sh
python -m crossover.portal_server          # the kiosk, at http://localhost:8000
```

The scenes in `portal/hosted/` are committed; the header of `scripts/build_site.sh` says how to replace them.

**Tests:** `python -m pytest tests`, `node portal/objects_test.mjs`, `node portal/depth_test.mjs`. Browser checks: `portal/artifact/editor_e2e.cjs` (picking styles, Paint, Clear) and `portal/artifact/uploads_e2e.cjs` (your own video), both against a built site, and `portal/smoke_test.cjs` (the kiosk); each file's header says how to run it.

**Layout:** `portal/` the editor (`app.js` engine, `editor.js` interface, `timed.js`, `compositor.js`) and `artifact/` the hosted page; `crossover/` Python pipeline and kiosk server; `scripts/` fetching and building; `tests/`; `docs/` the saved compositions and the course guidelines, and in `docs/history/` the proposal, pitch, roadmap, survey and how-it-works pages from before the 5 December redesign.

## Experiments not merged

- **`kevin` branch:** sports-video experiments, including Court Worlds (one side of the court real, the other an AI world), Wan2.2-Animate characters and SDXL keyframe restyles.
- **`codex/flux-video-morphs` branch:** AdaIN and FLUX morphs for still objects in the scene.

## Credits

Jonah, Gary, Kevin and Lucas. As the course encourages, AI coding agents wrote much of the code, directed and reviewed by the team.

Built on the median background ([Piccardi, 2004](https://zenodo.org/records/891536)), [Stable Diffusion](https://arxiv.org/abs/2112.10752), [ControlNet](https://arxiv.org/abs/2302.05543), [LCM-LoRA](https://arxiv.org/abs/2311.05556), [InstantStyle](https://arxiv.org/abs/2404.02733), [Depth Anything V2](https://arxiv.org/abs/2406.09414), [Grounding DINO](https://arxiv.org/abs/2303.05499), [SAM 2](https://arxiv.org/abs/2408.00714) and [YOLO11](https://docs.ultralytics.com/models/yolo11/).

| Scene | Clip |
|---|---|
| Plaza | `vtest.avi`, [OpenCV samples](https://github.com/opencv/opencv/tree/4.x/samples/data) (Apache-2.0) |
| Crowd, Street | `crowd04`, `cartraffic01`, [Small Crowd and Traffic Video Footages](https://huggingface.co/datasets/parsafaramarzi/Small-Crowd-and-Traffic-Video-Footages) (MIT) |
| Tennis | a broadcast rally; we have not confirmed its source or licence |
