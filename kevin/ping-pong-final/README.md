# Ping Pong: Three Looks

Start with **ping-pong-style-reel.mp4**: a 25.3-second edit through three artistic treatments. The left half remains the original footage; the right half, including the foreground player, is rendered in each style. Motion comes from every original video frame, so the player performs the recorded rally.

**ping-pong-clean-highlights.mp4** contains the same cuts, in the same order, without effects at 1920×1080. All videos retain the source's first stereo audio track. Styled exports are 1280×720, 30 fps, H.264/AAC.

## Selected cuts

| File prefix | Source in–out | Duration | Reel treatment |
|---|---|---|---|
| 01-long-exchange | 04:14.600–04:25.000 | 10.4 s | Minecraft-inspired pixel art |
| 02-fast-returns | 01:56.600–02:03.800 | 7.2 s | Oil painting |
| 03-closing-rally | 05:40.800–05:48.500 | 7.7 s | Comic / cel shading |

Separate originals and styled cuts are in `clips/`. The longest rally also has oil and comic versions for direct comparison against the pixel version. Cuts prioritize exchanges and stop before extended retrievals or a person crossing close to the camera.

## Methods and limits

- **Minecraft-inspired pixel art:** fixed screen-space color blocks, color quantization, and light/shadow edges. The existing PPHumanSeg ONNX model identifies the foreground player for stronger block relief. This is a 2D pixel treatment, not a reconstructed 3D Minecraft avatar.
- **Oil painting:** a four-quadrant Kuwahara filter chooses the lowest-variance local region, preserving boundaries while flattening interiors into paint-like strokes. Warm colors and a fixed canvas texture complete the treatment.
- **Comic:** bilateral smoothing, fixed color bands, Canny outlines, and shadow halftones.
- The split is fixed at x=640 in the 1280-pixel export, with an eight-pixel feather on its right side. Style labels appear only on the edited side.
- Small, moving orange source regions are restored on the edited side to reduce loss of the ball to coarse filters. Detection is heuristic and can miss motion-blurred balls or include unrelated orange motion.
- These are procedural non-photorealistic video renderers. No neural style-transfer model or generative video model is used. Oil strokes and comic edges may shimmer during rapid motion; the original movement and timing remain intact.

## Reproduce

Run from the CS180 repository root:

```sh
.venv/bin/python ping-pong-final/make_clips.py --preview
.venv/bin/python ping-pong-final/make_clips.py
```

Requires OpenCV, NumPy, Pillow, ffmpeg, source `IMG_8757.MOV`, and existing `ping-pong-worlds/person-segmentation.onnx`. Label font uses macOS Arial Bold. Existing final clips are skipped; to change settings, move the affected exports aside before rerunning. `edit-manifest.json` records source times and render settings. The model's existing reference information is in `../ping-pong-worlds/person-model-readme.md`.
