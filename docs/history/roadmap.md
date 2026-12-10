# Roadmap

*Written before the 5 December redesign and kept as a record. The current project is described in the [README](../../README.md).*

**Built:** the interface (Paint, Line, Portal, Lens, Depth, Whole frame, Layers, Export), three recorded
scenes, your own video, the live-camera kiosk, and a 60-second trailer of the interface.

## What remains for the course

| When | What |
|---|---|
| By 12/6 | One `main` with the whole team's work; the final demo video |
| 12/8 or 12/10 | The 2-minute presentation ([the pitch](pitch.md)) |
| 12/15 | The final report |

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
- **From the research.** A per-frame Stable Diffusion baseline to measure flicker against; painting a
  whole region with one click (Segment Anything, run once on the empty scene); cleaner people with a
  matting model given the empty scene.
