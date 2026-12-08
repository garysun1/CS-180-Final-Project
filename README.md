# Worlds

**Film from a tripod, paint AI worlds onto the scene, and watch real people walk from one into the next. Each world is drawn once, so it cannot flicker.**

UC Berkeley CS180/280A final project, Fall 2026

## Demo

[Try it in the browser](https://cs-180-final-project.vercel.app) (no install) · [a 6-second clip made with the page's own Export](docs/media/crossing.mp4): a ring opens on the ground and the painted worlds pour out of it, then two people cross the line into Van Gogh

![The editor on the filmed plaza: Van Gogh beyond the line and the buildings in Cyberpunk. A man has just stepped across the line and wears Van Gogh's colours, and two rings spread from his feet over the painted grass; the woman on this side of the line is as filmed. A dot on the timeline marks the crossing.](docs/media/interface.jpg)

The hosted page is an editor. It opens on a filmed plaza with one world beyond a line, so the first person who walks across changes world in front of you.

- **Double-click anything** (the grass, the sky, the buildings, the people) and it becomes another world; double-click again (or scroll over it) for the next one. A single click selects it and opens its settings. **Surprise me** makes a whole scene.
- **Compare** splits the picture at a handle you drag: filmed on one side, painted on the other. **How it works** shows each step side by side, live: the filmed frame with its person mask, the empty scene, one world, the people cut out, and the result.
- **Objects:** anything that moves (people, cars) is found and named once per clip. Select one to choose how it behaves: it crosses into the worlds it enters (the default), stays real, or carries its own world everywhere.
- **Paint** a mask by hand, or draw a shape: a line, a portal on the ground, a circle, everything far away, the whole frame. Each mask has a **world** and an **edge** (sharp, or soft so the world grows out of the scene).
- **The crossing.** Whoever steps into a world takes its colours as a whole, with an ink outline, and the floor ripples out from their feet. The first crossing plays in slow motion, and a dot on the timeline marks every one.
- **The Sweep** (press **W**): the line glides across the whole plaza in about 3 seconds, and each person it passes steps into its world in turn, like a stadium wave. W again (or Undo) takes it back.
- **Present** (P) is for the projector: the picture alone, full screen and edge to edge, with large notices; in How it works the arrow keys (or a clicker's Page Down and Page Up) show one layer at a time with a large caption. P or Esc leaves it.
- **Share** copies a link (on a phone, opens the share sheet) that opens the same scene with the same worlds: it carries each clicked thing and its world, `#scene=plaza&w=o3:van-gogh,people:pixel`, not masks painted by hand.
- **Export** saves the video (MP4, or WebM where the browser lacks H.264), which opens with a ring on the ground from a walker's feet that lets the worlds out; a phone-shaped before/after; or the six seconds around the first crossing.

**Your own video** gets the same tools: its empty scene, objects and depth (Depth Anything V2, in the browser) are found once, and opening the same file again (it is never uploaded) brings its masks back; the scene menu lists recent ones.

On a phone the page is just the picture and a strip of worlds under it: tap anything, then a world in the strip (or tap again for the next one), or Surprise me. The live-camera kiosk keeps its own line, ring, lens and flood.

## AdaIN object morphs

In **Select**, click a stationary object in Plaza, Crowd, Street, or Tennis. Switch from **Presets** to **AdaIN Morph** in the object's settings. Hover or focus a style tile to preview the entire scene morphing. Choose a tile to apply it to the object, then set the start and duration in seconds. Scrub through the transition or use **Share → Export**. Objects can share a style and animate on separate schedules. All 28 reference images live in [`styles/adain/`](styles/adain/), alongside the [AdaIN style catalog](styles/adain/styles.json). The images are sourced from museum open-access collections, Wikimedia Commons, and OpenGameArt. Each catalog entry records the artwork, creator, source, reuse terms, and any crop. The editor shows those credits with the selected style.

The offline renderer encodes each clean background once, interpolates from its original features to the AdaIN features for each reference, and decodes a series of full-scene samples. The browser loads the selected style's WebP atlas on demand, blends between adjacent samples, and composites only the selected mask. The foreground matte keeps walkers in front. This effect uses the clean background of a fixed-camera scene. Live people, moving objects, reflections, and uploaded clips need their own per-frame style render.

### Rebuild the AdaIN assets

Install the Python dependencies and download the official PyTorch AdaIN encoder and decoder into `models/`.

```sh
python -m pip install -r requirements.txt -r requirements-adain.txt
mkdir -p models
curl -fL https://github.com/naoto0804/pytorch-AdaIN/releases/download/v0.0.0/vgg_normalised.pth -o models/vgg_normalised.pth
curl -fL https://github.com/naoto0804/pytorch-AdaIN/releases/download/v0.0.0/decoder.pth -o models/decoder.pth
python -m crossover.adain --scene plaza --style watercolor --size 448 --samples 16 --quality 76
bash scripts/build_site.sh
```

Omit `--scene` and `--style` to bake the full catalog. Run `python -m crossover.adain --previews-only` to regenerate the lightweight gallery previews from the existing atlases. The output lives in `portal/hosted/media/adain/` and is included in the static site build. Existing AdaIN atlases are kept when refreshing the main scene assets. For a new scene, first add its clip, clean plate, and object map to the hosted scenes.

## How it works

1. **The empty scene.** The camera is on a tripod, so each pixel's median over the clip (its middle value) is the scene with nobody in it: anyone who keeps moving drops out.
2. **The worlds.** Stable Diffusion 1.5, held to the scene's geometry by ControlNet, redraws that empty scene once per world: Van Gogh, cyberpunk, an ukiyo-e print, toy bricks, pointillism, chalk on a blackboard. Each world changes every surface's texture, not only its colour, so even one selected object shows which world it is in.
3. **The people.** A person is whatever differs from the empty scene. They keep the camera's own pixels, tinted to the world's light.
4. **The crossing.** You paint where each world shows, or click an object: a model labels every pixel of the empty scene once (Mask2Former), so one click gives the sky, the grass or the buildings a world. Each person takes the world under their feet, so they change world as a whole when they step into it; or click any person and all the people take the world, wherever they walk.
5. **The blend.** Each world is one image, so every frame is one blend per pixel, in WebGL, as the clip plays, at any clip length.

Each piece in detail, with credits and limits: [docs/how-it-works.md](docs/how-it-works.md).

## What exists, and what's new

| What exists | Examples | What it doesn't do |
|---|---|---|
| Restyle a whole clip with AI video | Runway Aleph, Luma Modify, Meta Restyle | Keep the people as filmed: the whole frame is redrawn on a GPU, people included |
| Real people over one AI background | Microsoft Teams "Decorate your background", FXjutsu "Toon World", AnyPortal | Put different worlds in different places: one world fills the background |
| A different style in each masked region | LociArt, EditCtrl, Wan VACE; Xia et al. (real time, 2020) | Switch a person, as filmed, into a region's world when they walk in: a region restyles whoever stands in it |
| "World jumping" edits | Runway's World Jumping trend, Higgsfield's location swap | Change the world in space, within one shot: they change it at a moment in time |

**What's new: the crossing.** Paint several worlds onto one tripod shot, and each real person, kept as filmed, changes world as a whole when their feet cross into a new region, as the clip plays. The world changes in space, not in time. We searched papers and repos, and products and social posts through search results, and did not find a tool that does this; by hand, effects artists cut out each person frame by frame.

**The unexpected connection.** A decades-old trick lets an image model do a video model's job. With a tripod, the median removes the moving people and leaves one still image of the empty scene. Stable Diffusion redraws that one image once per world, and the browser draws it under the real people, the way TV draws the yellow first-down line on the field under the players. So the clip plays in a browser at any length, and the background cannot flicker. Teams and FXjutsu also draw the background once; the regions and the crossing are what we add.

Evidence (the ten closest works, with links, and what we could not check): [docs/state-of-the-art.md](docs/state-of-the-art.md). The pitch and the demo shot list: [docs/pitch.md](docs/pitch.md).

## Status

- **Built:** the editor (click-to-world, Surprise me, the Sweep, masks painted by hand or with a shape, each with a world and an edge; undo, a timeline with the crossings, Compare, How it works, Share links, Present mode, three exports with the Reveal, a phone layout, objects that move found and followed), the kiosk's rules (Line, Portal, Lens, Depth, Whole frame, Layers), three recorded scenes (public clips), your own video (remembered in this browser, depth found in the browser, filter worlds: Sketch, Pixel, Glass, Comic, Thermal, Neon, Blueprint, ASCII; it has no object labels yet, so there a click can only pick the people), and a live-camera kiosk that makes worlds for the room in front of it.
- **Next:** one `main` with the whole team's work, the presentation (12/8–12/10) and the report (12/15).
- **Later (after the course):** AI worlds and object labels for your own video inside the page; better Depth (near stays real, far becomes the world) and Morph (the world grows in instead of cutting), both already in the interface in early form; a moving camera (Meta Ray-Ban glasses).
- **Plan:** [docs/roadmap.md](docs/roadmap.md).

## Run it

**In the browser:** [the hosted editor](https://cs-180-final-project.vercel.app) needs no install. It is `portal/artifact/page.html` with the scenes in `portal/hosted/`, assembled by `scripts/build_site.sh` and served by Vercel.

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
python -m crossover.objects out/clips/vtest/clean_bg.png out/clips/vtest   # its objects, for the Object shape
python -m crossover.generate --clean out/clips/vtest/clean_bg.png --depth out/clips/vtest/depth_disparity.npy \
    --styles ukiyoe,lego --strengths 0.5,0.7 --init filter --out out/clips/vtest/gen    # then list your picks in gen/picks.txt
# the same three steps for the other scenes: data/clips/raw/crowd04.mp4 (--name crowd04), cartraffic01 likewise
python scripts/build_portal_artifact.py site --harness && python -m http.server -d site 8000   # open /harness.html
bash scripts/build_site.sh --refresh-assets site   # copy the scenes into portal/hosted/ (committed; Vercel serves them)
```

**Tests.** The browser test runs against the rebuilt demo served as above:

```bash
python -m pytest tests
node portal/artifact/test.cjs http://127.0.0.1:8000/harness.html portal/clips/fallback.mp4 out/test
```

## Layout

```
portal/        the interface (browser, WebGL): app.js the engine, editor.js the hosted editor
  artifact/    the hosted page and its browser test
  hosted/      the recorded scenes the hosted page plays (from build_portal_artifact.py)
  index.html   the live-camera kiosk
crossover/     Python: empty scene, depth, worlds, colour fields, the kiosk's server
scripts/       fetch clips and models; build the hosted page (build_site.sh: the Vercel site)
tests/         unit tests
docs/          how it works, the pitch, state of the art, roadmap, the course proposal
```
