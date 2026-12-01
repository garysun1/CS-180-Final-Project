# Cross the Line

**Film from a tripod, paint AI worlds onto the scene, and watch real people walk from one into the next. Each world is drawn once, so it cannot flicker.**

UC Berkeley CS180/280A final project, Fall 2026

## Demo

[Try it in the browser](https://claude.ai/artifact/X5CC9ZXuQ7xwdemQcU9apw) (no install) · demo video (coming)

![The interface: three worlds painted on the filmed plaza: a neon building, a Van Gogh path and a snowy lawn](docs/media/interface.jpg)

Pick a scene and a world, then **Paint** where the world shows, or use a line, a ring on the ground or a lens. People change world as they walk into it. **Export** saves the result as an MP4.

## How it works

1. **The empty scene.** The camera is on a tripod, so the per-pixel median of the clip is the scene with nobody in it.
2. **The worlds.** Stable Diffusion 1.5, held to the scene's geometry by ControlNet, redraws that empty scene once per world: winter, night, Van Gogh.
3. **The people.** A person is whatever differs from the empty scene. They keep the camera's own pixels, tinted to the world's light.
4. **The crossing.** You paint where each world shows. Each person takes the world under their feet, so they change world as a whole when they step into it.
5. **The blend.** Each world is one image, so every frame is one blend per pixel, in WebGL: live in a browser, at any clip length.

Each piece in detail, with credits and limits: [docs/how-it-works.md](docs/how-it-works.md).

## What exists, and what's new

| What exists | Examples | What it doesn't do |
|---|---|---|
| Restyle a whole clip with AI video | Runway Aleph, Luma Modify, Meta Restyle | Keep the people as filmed: the whole frame is redrawn on a GPU, people included |
| Real people over an AI-restyled background | Microsoft Teams "Decorate your background", FXjutsu "Toon World", AnyPortal | Put different worlds in different places: one world fills the background |
| A different style in each masked region | LociArt, EditCtrl, Wan VACE; Xia et al. (real time, 2020) | Let people walk between the regions, each changing world as a whole |
| "World jumping" edits | Runway's World Jumping trend, Higgsfield's location swap | Change the world in space: they change it at a cut, in time |

**What's new: the crossing.** Paint several worlds onto one tripod shot, and each real person changes world as a whole when their feet cross into a new region, in their own pixels, live. The world changes in space, not in time. We searched papers, products, repos and social posts and did not find this.

**The unexpected connection.** A tripod and a per-pixel median, a decades-old background trick, turn a generative image model into a live video tool. Stable Diffusion draws each world once, and the page paints it under the people, like the yellow first-down line in football broadcasts. So it runs in a browser, at any clip length, and the background cannot flicker.

Evidence (the ten closest works, with links, and what we could not check): [docs/state-of-the-art.md](docs/state-of-the-art.md). The pitch and the demo shot list: [docs/pitch.md](docs/pitch.md).

## Status

- **Built:** the interface (Paint, Line, Portal, Lens, Whole frame, Layers, Export), three recorded scenes, your own video (with colour-filter worlds and dropped images), and a live-camera kiosk that makes worlds for the room in front of it.
- **Next:** AI worlds for your own video inside the page, our own footage (Sather Gate), the demo video.
- **Later:** depth (near stays real, far becomes the world), morph (the world grows in instead of cutting), a moving camera (Meta Ray-Ban glasses).
- **Plan, with dates:** [docs/roadmap.md](docs/roadmap.md).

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

**Tests.** The browser test runs against the rebuilt demo served as above:

```bash
python -m pytest tests
node portal/artifact/test.cjs http://127.0.0.1:8000/harness.html portal/clips/fallback.mp4 out/test
```

## Layout

```
portal/        the interface (browser, WebGL)
  artifact/    the hosted page and its browser test
  index.html   the live-camera kiosk
crossover/     Python: empty scene, depth, worlds, colour fields, the kiosk's server
scripts/       fetch clips and models; build the hosted page
tests/         unit tests
docs/          how it works, the pitch, state of the art, roadmap, proposal, lab notes
```
