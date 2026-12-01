# Cross the Line

**Film from a tripod, paint AI worlds onto the scene, and watch real people walk from one into the next. Each world is drawn once, so it cannot flicker.**

[Try it in the browser](https://claude.ai/artifact/X5CC9ZXuQ7xwdemQcU9apw) · demo video (coming) · UC Berkeley CS180/280A final project, Fall 2026

![The interface: three worlds painted on the filmed plaza: a neon building, a Van Gogh path and a snowy lawn](docs/media/interface.jpg)

## What it is

Cross the Line is a browser tool for videos shot from a fixed camera. It redraws the empty scene as AI worlds such as winter, night, the 1920s or a Van Gogh painting. You decide where each world shows: paint several worlds on with a brush, or put one on one side of a line, inside a ring on the ground, under a lens, or over the whole frame. The real people are cut out of the video and put back, tinted to the light of the world they stand in. Anyone who walks across the line walks into another world.

## What exists, and what's new

| What exists | Examples | What it doesn't do |
|---|---|---|
| Restyle a whole clip with AI video | Runway Aleph, Luma Modify, Meta Restyle | Keep the people as filmed: the whole frame is redrawn on a GPU, people included |
| Real people over an AI-restyled background | Microsoft Teams "Decorate your background", FXjutsu "Toon World", AnyPortal | Put different worlds in different places: one world fills the background |
| A different style in each masked region | LociArt, EditCtrl, Wan VACE; Xia et al. (real time, 2020) | Let people walk between the regions, each changing world as a whole |
| "World jumping" edits | Runway's World Jumping trend, Higgsfield's location swap | Change the world in space: they change it at a cut, in time |

**What's new: the crossing.** Paint several worlds onto one tripod shot, and each real person changes world as a whole when their feet cross into a new region, in their own pixels, live. The world changes in space, not in time. We searched papers, products, repos and social posts and did not find this.

**The unexpected connection.** A tripod and a per-pixel median, a decades-old background trick, turn a generative image model into a live video tool. Stable Diffusion draws each world once, and the page paints it under the people, like the yellow first-down line in football broadcasts. So it runs in a browser, at any clip length, and the background cannot flicker.

The ten closest works, with links, how we differ and what we could not check, are in [docs/state-of-the-art.md](docs/state-of-the-art.md).

## What we added

1. **A mask per world.** You paint where each pre-drawn world shows; everywhere else is the camera's own pixels.
2. **People cross as a whole.** A person is whatever differs from the empty scene. We read the mask under their feet and show the whole person in that world, tinted to its light.
3. **One blend per pixel.** Each world is a single image, so every frame is one blend per pixel: it runs live in a browser, on a laptop, at any clip length.

## What we build on

| Piece | Built on |
|---|---|
| The empty scene | The per-pixel median, a classic background model |
| The worlds | Stable Diffusion 1.5, ControlNet, LCM; Depth Anything V2 |
| Real people over a restyled scene | Microsoft Teams "Decorate your background" (2024); FXjutsu "Toon World" (2026) |
| Painting regions | Interactive Digital Photomontage (2004); Cliplets (2012); LociArt (2026) |
| Painting under the people | The yellow first-down line in football broadcasts (1998) |

## Why use it

1. **People stay themselves.** Faces, clothes and motion are the camera's own pixels, only tinted. AI video tools usually redraw the people too, masked ones included.
2. **Masks you change while it plays.** Paint several worlds onto the scene, or use a line, a ring or a lens, and see the result at once. Masked video editors exist (LociArt, EditCtrl, Wan VACE), but each change means generating the clip again on a GPU.
3. **People cross between the masks.** Whoever steps into a region changes world as a whole, by where their feet are. We did not find this elsewhere; by hand it means rotoscoping every person.
4. **Any length, no flicker.** Each world is one image, so the background cannot flicker, and a long clip costs no more than a short one. Video models generate clips of a few seconds at a time.
5. **Free and instant.** It runs in a browser on a laptop: no GPU, no upload, no credits. Export saves an MP4.

**Use something else when** the camera moves (we need a tripod), you want the people restyled too (say, as cartoon characters), the world itself should move (waves, trees), or you need the image quality of current cloud models (our worlds are Stable Diffusion 1.5 on a CPU).

## Using it

1. **Load a scene:** one of three recorded clips, or your own tripod video ("Your video").
2. **Pick a world:** generated once by Stable Diffusion, a colour filter, or an image you drop in.
3. **Choose where it shows:** **Paint** it on, then pick another world and paint again: several worlds at once (right-drag erases, Ctrl+Z undoes). Or pick Line, Portal (a ring on the ground), Lens or Whole frame and drag to move it.
4. **Watch:** people take on the world's light as they cross into it. **Layers** shows how each frame is built.
5. **Export:** saves what you see as a video file (MP4), every frame of the clip drawn once.

## The demo video (60–90 s, a screen recording of the interface)

| Time | What you see |
|---|---|
| 0:00 | The plaza plays, untouched. |
| 0:05 | Pick Winter and drag the line in. Walkers cross into the snow. |
| 0:20 | Switch to Portal: a ring of Van Gogh on the ground that people step into. |
| 0:35 | Paint: snow on the lawn, night on the building, a Van Gogh path down the road. People change world as they step from one to the next. |
| 0:50 | Layers: the filmed frame, the empty scene, the world, the people, the mask, the result. |
| 1:05 | "Your video": drop a clip, the empty scene appears, pick a world. |
| 1:20 | Export, and play the saved file. |

## The pitch (2 minutes)

1. **What exists.** AI video restyles whole clips, people included. Teams and FXjutsu keep real people over one restyled background. Masked editors give each region its own style, but nobody walks between the regions, and most regenerate the clip on every change.
2. **What's new.** The crossing: several painted worlds in one tripod shot, and real people walk from one into the next, changing as a whole when their feet cross. The world changes in space, not in time.
3. **The connection.** A tripod and a median make each world one image: drawn once by Stable Diffusion, painted under the people like the first-down line, live in a browser.
4. **The demo.** One unbroken walk across a line, a ring and painted patches, on our own footage. Then a side by side with per-frame Stable Diffusion, which flickers (planned).
5. **How it works.** Median → Stable Diffusion with ControlNet, once per world → people cut out by difference → the mask under their feet → one blend per pixel.
6. **Credit and limits.** Built on Stable Diffusion 1.5, ControlNet and LCM, and on earlier work that puts real people over a restyled scene. The camera must not move.

## How each feature works

| Feature | How it works | Origin | Code |
|---|---|---|---|
| **Empty scene** | Per-pixel median of about 150 frames spread over the clip. Anyone who keeps moving disappears. | Built on the classic median background | `crossover/background.py`; for your own video, `portal/plate.js` |
| **Worlds** | Stable Diffusion 1.5 redraws the empty scene, starting from a colour-filtered copy of it. Two ControlNets hold the geometry in place: depth (Depth Anything V2) and edges. LCM needs only 8 steps, so one world takes 1–2 min on a CPU, once per world. | Built on Stable Diffusion 1.5, ControlNet, LCM and Depth Anything V2 | `crossover/generate.py`, `depth.py`, `styles.py` |
| **People** | A pixel is a person if its colour differs enough from the empty scene. Brightness counts less, so shadows stay out of the mask. Small specks are removed and bodies filled in. | Built on background subtraction | `portal/app.js` (`combineMasks`) |
| **People's light** | A smooth grid of colour transforms is fitted from the empty scene to the world (robust least squares) and applied to people, so a lamp's warm pool tints whoever walks under it. | Ours | `crossover/colormap.py`, baked into each scene |
| **Shadows** | Near people, the frame is darker than the empty scene by some ratio. The world is darkened by the same ratio, so shadows carry over in the world's colours. | Built on shadow compositing (Chuang et al., 2003) | `portal/compositor.js` |
| **Masks** | Each rule gives a weight *w* between 0 (real) and 1 (world) per pixel. **Paint:** one grey image per world, painted by hand. A stroke paints its world in and erases the others there, so the newest paint wins. Each painted world is drawn as one more pass, blended over the last by its mask. **Line:** which side of the line. **Portal:** inside an ellipse on the ground. **Lens:** inside a circle. **Whole:** everywhere. | Ours: a mask per world. Painting regions builds on Photomontage and Cliplets | `portal/paint.js`, `portal/app.js` (`ruleWeight`), `portal/compositor.js` |
| **Crossing** | People are grouped into blobs. Each person takes the mask value under their feet, so they change world all at once (Paint and Portal). | Ours | `portal/app.js` (`analysePeople`, `personRule`) |
| **Composite** | out = (1 − *w*)·F + *w*·[P + (1 − *a*)(R − Q)·S]. F is the frame, R the world, *a* the person mask, P the person in the world's colours, Q the empty scene in the world's colours, S the shadow. Where *w* = 0 the output is the camera pixel. | Ours, from the matting equation | `portal/compositor.js` |
| **Layers** | The same shader draws each term of the composite as its own tile. | Ours | `portal/compositor.js` |
| **Crossing glitch** | When someone's feet cross into the world, a short RGB-split burst plays on that person only. | Ours | `portal/app.js` (`onCrossing`) |
| **Export** | The clip's file is decoded once, frame by frame in order. Each frame: find the people, draw, encode; between frames the page stays responsive. Nothing runs in real time, so no frame is dropped on a slow machine. The browser's own decoder and encoder (WebCodecs) write H.264 MP4 (VP9 WebM if H.264 is missing). | Built on Mediabunny and WebCodecs | `portal/export.js` |

## Status

- **Built:**
  - everything in the table above;
  - three recorded scenes;
  - your own video (with colour-filter worlds and dropped images);
  - exporting the result as a video;
  - a live-camera kiosk that makes worlds for the room in front of it.
- **Next:** generating AI worlds for your own video inside the page.
- **Later:** both have early versions in the interface.
  - **Depth:** near stays real, far becomes the world.
  - **Morph:** the world grows in through the model's own partial drawings instead of cutting.
  - **A moving camera (Meta Ray-Ban glasses):** the method assumes a tripod. For a head-worn camera, each frame
    would be registered to one shared canvas, a panorama stitched from homographies when the head mostly turns
    (as in the mosaics project). The canvas is restyled once and warped back into every frame. A camera that walks
    needs a 3D or layered-video model instead.
- **Plan:** how each piece gets built, with dates, is in [docs/roadmap.md](docs/roadmap.md).

## Run it

**In the browser:** [the hosted demo](https://claude.ai/artifact/X5CC9ZXuQ7xwdemQcU9apw) needs no install.

**Locally, the kiosk with a live camera.** It generates worlds for whatever the camera sees:

```bash
pip install -r requirements.txt -r requirements-gen.txt
bash portal/fetch_vendor.sh && bash scripts/fetch_depth_model.sh
python -m crossover.portal_server          # open http://localhost:8000
```

**Rebuild the hosted demo from the clips.** This takes 1–2 h on a CPU, almost all of it generating worlds.

```bash
bash scripts/fetch_sample.sh && bash scripts/fetch_clips.sh && bash scripts/fetch_depth_model.sh
bash portal/fetch_vendor.sh               # the in-browser segmenter and the video encoder for Export
python -m crossover.prepare data/sample/vtest.avi --name vtest          # empty scene + depth -> out/clips/vtest/
python -m crossover.generate --clean out/clips/vtest/clean_bg.png --depth out/clips/vtest/depth_disparity.npy \
    --styles winter,night --init filter --out out/clips/vtest/gen    # then list your picks in gen/picks.txt
# the same two steps for the other scenes: data/clips/raw/crowd04.mp4 (--name crowd04), cartraffic01 likewise
python scripts/build_portal_artifact.py site --harness && python -m http.server -d site 8000   # open /harness.html
```

## Layout

```
portal/        the interface (browser, WebGL)
  artifact/    the hosted page and its browser test
  index.html   the live-camera kiosk
crossover/     Python: empty scene, depth, worlds, colour fields, the kiosk's server
scripts/       fetch clips and models; build the hosted page
tests/         unit tests
docs/          the course proposal, research and lab notes
```

## Limits

- The camera must not move. Swaying trees, water, and anyone standing still for most of the clip end up in the empty scene.
- Stable Diffusion 1.5 is the largest model that runs on a CPU. It sometimes invents changes, and some styles barely work.
- The real side of the frame is the camera's own pixels. On the world side, people are tinted, not relit.

What exists and what we added: [state of the art](docs/state-of-the-art.md). Earlier experiments: [lab notes](docs/lab-notes.md).
