# RIFT RALLY — Skybound Arena

A 10.4-second half-real, half-imaginary animation with a faceted material transition, plus earlier full-world experiments. Source: rally at 04:14.600–04:25.000 in `IMG_8757.MOV`. The primary hybrid export retains the recorded left player and room. The right player becomes an articulated block avatar in the sky arena. A roughly 250-pixel band joins them through an intermediate crystal-like material. Clothing colors, dark hair, and paddle colors carry over from the recording.

## Primary outputs

- `rift-rally-half-real-hybrid.mp4`: **start here**. Real left side, faceted intermediate material band, imaginary right side; original stereo sound, 1280×720, 30 fps.
- `hybrid-preview-162.jpg`: representative frame of the revised half-real direction.
- `hybrid-manifest.json`: actual compositing method, boundaries, and preservation checks.

The intermediate band uses the live source frame's structure, interpolation of Lab color means/standard deviations toward the fantasy palette, stable triangular surface facets, samples of the fantasy material, and emissive seams. It is a procedural synthesized material bridge, not a learned latent-space style interpolation. Source table anchors and avatar joints share source-image coordinates so the rally connects across the seam. The leftmost 480 pixels stay exactly original before encoding; the transition sits approximately at x=505–755, centered near the table net, with a small, slowly varying contour.

### Earlier full-world experiments

- `rift-rally-sky-arena.mp4`: complete world replacement, 1280×720, 30 fps, with original stereo sound.
- `rift-rally-before-after.mp4`: synchronized original and animation side by side.
- `rift-rally-transformation.mp4`: expanding portal reveal from original footage into the arena.
- `preview-162.jpg`: representative finished frame.
- `assets/sky-world.png`: generated environment artwork, copied into this project.
- `assets/world-prompt.txt`: exact image-generation prompt.

## What generated what

The **built-in image_gen tool** generated the environment matte painting from the source frame as a camera-composition reference. No generative video model or paid API script was used. The image prompt is saved verbatim in `assets/world-prompt.txt`; the generated art remains unchanged as a project asset.

[MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) tracks skeletal landmarks separately in left/right foreground-player crops. The full model detected the left player on 288/312 frames and the right player on 255/312 frames after rejecting implausible partial-body detections. Missing poses are interpolated; coordinates are smoothed over time. The official model bundle was downloaded from Google's MediaPipe model storage.

`render_arena.py` builds and draws cuboid heads, torsos, upper/lower limbs, shoes, and paddles from the tracked joints. Hoodie colors and pixel faces are hand-authored. The avatars use projected geometry (2.5D), not a complete reconstructed 3D body or an existing Minecraft character model. Hidden limbs, particularly the left player's cropped arm, are inferred. Motion can stretch at joints or drift when landmarks are unreliable.

Paddle-color observations help place hands and rackets; gaps are interpolated. The orange-ball detector observes 195/312 frames after improved pose filtering; one- or two-frame gaps can be interpolated, while longer gaps remain unrendered. False detections and missed motion-blurred balls remain possible, so ball continuity is approximate.

The portal ring, glowing table, atmospheric square particles, waterfall spray, and ball glow are procedural OpenCV effects. The background itself is a single generated matte with animated overlays, not a generated moving 3D environment.

Original footage remains in `../clips/01-long-exchange-original.mp4`. No source footage or prior edits were overwritten or published.

## Reproduce

An isolated Python 3.11 environment lives in `.venv/`; existing CS180 shared environment was left intact.

```sh
# From CS180 repository root:
ping-pong-final/sky-arena/.venv/bin/python ping-pong-final/sky-arena/track_motion.py
ping-pong-final/sky-arena/.venv/bin/python ping-pong-final/sky-arena/render_hybrid.py --preview
ping-pong-final/sky-arena/.venv/bin/python ping-pong-final/sky-arena/render_hybrid.py

# Optional earlier full-world study:
ping-pong-final/sky-arena/.venv/bin/python ping-pong-final/sky-arena/render_arena.py --preview
ping-pong-final/sky-arena/.venv/bin/python ping-pong-final/sky-arena/render_arena.py
ping-pong-final/sky-arena/.venv/bin/python ping-pong-final/sky-arena/make_presentations.py
```

Dependencies: MediaPipe, OpenCV, NumPy, SciPy, Pillow, ffmpeg. Font: macOS Arial Bold. The renderer caches color/object tracks in `assets/prop-tracks-v3.npz`; move that cache aside to recompute it after changing detection settings. The world artwork and downloaded model are required assets.

Tracking summary, rendering settings, and export validation are saved as JSON alongside the outputs.
