# Roadmap

**Built:** the interface (Paint, Line, Portal, Lens, Depth, Whole frame, Layers, Export), three recorded
scenes, your own video, the live-camera kiosk, and a 44-second demo video of the interface.

## What remains for the course

| When | What |
|---|---|
| Done 12/3 | One `main` with the whole team's work (PRs #3, #4 and #5) |
| Done 12/3 | The 44-second demo video (at the top of the README) |
| In progress | A new demo film |
| Thursday 12/10 | The 2-minute presentation ([the pitch](pitch.md)) |
| Tuesday 12/15 | The final deliverable ([what the course asks for](course-guidelines.md)) |

## After the course

- **AI worlds for your own video.** The page sends your empty scene to the kiosk's server
  (`crossover.portal_server` already does this for the camera) and gets Stable Diffusion worlds back,
  1–2 min each on a CPU.
- **One command per scene.** `python -m crossover.scene clip.mp4 --styles ukiyoe,lego` would run
  `prepare`, `objects` and `generate` and add the clip to the hosted page.
- **Better Depth and Morph.** A depth slider; the depth seam blended per frequency band (from the depth
  study); a middle image for the Crowd and Street worlds, so they grow in smoothly too.
- **A moving camera (Meta Ray-Ban glasses).** When the head mostly turns, stitch the frames into one
  panorama with homographies (as in the mosaics project), restyle it once and warp it back into each
  frame. Walking needs local warps or a layered video model (Neural Atlases, CoDeF). First test: 20 s
  of turning on the spot.
- **From the research.** A per-frame Stable Diffusion baseline to measure flicker against; double-click
  regions for your own video too (the recorded scenes have them, from Mask2Former's labels; Segment
  Anything could run once on its empty scene); cleaner people with a matting model given the empty scene.
