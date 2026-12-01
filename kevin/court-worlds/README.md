# Court Worlds

Upload a fixed-camera video of any net sport. The court is split at the net: the home side stays real, the away side becomes a world you describe with a prompt or a style image, and the away player becomes a character from that world.

## Pipeline

| Step | What happens | Built on |
|---|---|---|
| People | Every person is tracked and cut out on every frame. | YOLO11 (tracking), SAM 2.1 (masks) |
| Empty court | Per-pixel median of the frames with people masked out; gaps inpainted. | Classic background model |
| Net and split | The net is found on the empty court and segmented. The split line runs through the net's two ground contacts (lowest pixel at each end of its long axis). | Grounding DINO, SAM 2.1 |
| World | The empty court is redrawn once, so it cannot flicker. Depth and edges keep the court lines in place. An optional image sets the style. | SDXL + ControlNet (depth, canny), Depth Anything V2, IP-Adapter |
| Away player, styled (default) | The real away player is redrawn in the world's style on keyframes, and the style is carried to every other frame by patch-based synthesis guided by the real frames. Pose, racket and timing come from the footage. | SDXL + ControlNet + IP-Adapter on keyframes, EbSynth (CUDA), DIS optical flow |
| Away player, AI character | A stylized full-body image of the away player is drawn from their own best frame, then a video model replaces the player with it, following their pose. | SDXL img2img, Wan2.2-Animate-14B (replacement mode) |
| Composite | Real frame and world are joined at the line with Laplacian (multi-band) blending. The away player's shadow is carried onto the world; the ball keeps its real pixels with a soft glow; the real net and the home player are drawn on top. | Burt & Adelson multi-band blending |

Home and away are per player, not per pixel: the home player is always real, the away player always in the world's style.

## Run it

Needs a Modal account (`modal setup`).

```sh
modal secret create court-worlds-key KEY=<pick-a-key>     # protects the web page
modal run app.py --stage fetch_wan                        # once: Wan2.2-Animate weights (~57 GB) to the volume
modal deploy app.py                                       # prints the web page URL
```

Open the URL, enter the key, then: upload a clip, check the split line and click the home side, type a world (and optionally drop a style image), pick one of three worlds, and render.

- **Quick render** recolours the real away player to the world's light. About a minute.
- **Styled render** redraws the real away player in the world's style (see below). About 5 minutes.
- **AI character render** draws a stylized reference of the away player, then runs Wan2.2-Animate (pose on an L40S, generation on an H100). An optional character prompt sets the character's look.

For the sample clips, `batch.py` calls the deployed functions with the settings in `samples/worlds.json`:

```sh
python batch.py analyze            # people, empty court, split line
python batch.py split pingpong     # apply home_point / line overrides
python batch.py worlds             # three worlds per clip
python batch.py render             # quick render with the picked world
python batch.py charref            # stylized away-player reference
python batch.py rprep && python batch.py rkeys && python batch.py rprop && python batch.py styled_render
python batch.py prep && python batch.py gen && python batch.py ai_render
```

## Styled render: keyframes and EbSynth

1. **Crop.** A fixed-size window follows the away player (centre smoothed over time) and is enlarged to 384 x 512. The player and their racket are cut out again on the enlarged crop: SAM 2.1 from the player's box, rackets and paddles from YOLO (COCO "tennis racket") and Grounding DINO ("racket. paddle. bat.").
2. **Keyframes.** One every 8 frames, sooner when the silhouette changes shape (IoU below 0.4 after aligning centres).
3. **Style.** SDXL redraws the keyframes, 8 to a 1536 x 1024 canvas so they share one look. Every canvas starts with the first keyframe, already styled, as an anchor. Depth and edge ControlNets hold the pose and racket outline; IP-Adapter on the character reference sets the look.
4. **Propagation.** EbSynth rebuilds each in-between frame from patches of the styled keyframe, choosing where they go by guides: the real crop, its edges, the player mask, a position map carried by optical flow, and the previous styled frame warped by flow. Each gap is synthesized forward from one key and backward from the next and blended by distance. Gaps run in parallel on GPUs.
5. **Composite.** The styled crop is pasted through the player + racket mask; the real racket is drawn over it (lit like the world) so it never disappears.

### Transform: a new character instead of a redrawn player

The styled render keeps the player's own clothes, because the edge ControlNet traces them and img2img starts from their colours. To turn the player into a different character instead:

1. **Designs.** Four full-body characters are drawn in the player's pose from a text prompt (`transform_prompt`), starting from a flat grey silhouette and guided only by an OpenPose skeleton (YOLO11-pose keypoints redrawn in OpenPose's format) and soft depth. Pick one.
2. **Keyframes.** Same canvases as above, but from the grey silhouette, with the canny ControlNet swapped for OpenPose and the chosen design fed through IP-Adapter (0.7) so every keyframe wears the same outfit.
3. EbSynth and the composite are unchanged: they only use the real frames to decide where each styled patch goes, so a completely different outfit still moves with the real body.

The character keeps the player's outline, so anything much wider than the body (a cape, a square voxel head) is cut at the edge.

```sh
python batch.py designs pingpong     # restyle/designs_sheet.jpg; set "design" in samples/worlds.json
python batch.py tkeys pingpong && python batch.py rprop pingpong && python batch.py styled_render pingpong
```

### Video-game mode: chibi body and 16-bit pass

`samples/worlds.json` → `pingpong_game` turns the away half into a pixel-art game: the player becomes a short, big-headed cartoon hero and the away side is drawn as 16-bit sprites, while the home side stays real.

- **Chibi body.** YOLO11-pose keypoints (smoothed over time) are moved to game proportions: legs 0.6, torso 0.85, head 1.8 scaled about the chin, feet kept on the ground. A moving-least-squares warp (affine, Schaefer et al. 2006) bends the crop and its masks so each keypoint lands on its new place. Everything after (keyframes, EbSynth, composite) works on the bent body, so it still moves with the real swing; the OpenPose skeleton for the keyframes is drawn from the bent keypoints.
- **One look across canvases.** The first keyframe canvas uses the keyframes showing the most body. Every later canvas holds one of those, already styled, fixed as its first tile during denoising (its latents are re-noised and written back after each step, as in RePaint), so self-attention copies its outfit.
- **16-bit pass.** At render time the away side is reduced to 6 px blocks on a grid fixed to the frame (so blocks do not crawl as the player moves) and snapped to a 32-colour palette taken once from the world and the character.

```sh
python batch.py rprep pingpong_game && python batch.py worlds pingpong_game && python batch.py designs pingpong_game
python batch.py tkeys pingpong_game && python batch.py rprop pingpong_game && python batch.py styled_render pingpong_game
```

The outfit still drifts somewhat between canvases (cap colour); a small LoRA trained on the first canvas would lock it.

## Measured on the samples

| Step | Time | GPU |
|---|---|---|
| Analyze (10 s clip) | 2 to 4 min | L4 |
| Three worlds | about 1.5 min | L40S |
| Quick render | under 1 min | CPU |
| Styled: cut-out (player, racket) | 2 to 4 min | L4 |
| Styled: keyframes (35 to 60 per clip) | 1 to 2 min | L40S |
| Styled: EbSynth, all frames | 1 to 2 min (on CPU it was about 75 min) | L4, one per keyframe gap |
| Wan pose and mask | 1.5 to 2 min | L40S |
| Wan generation, 300 frames | 7 to 11 min with relighting, about 18 min without | H100 |

- Wan regenerates the whole player from a pose skeleton every frame. On small far players (tennis, about 70 px tall) it guesses the body, drifts from the real pose and loses the racket; the styled render avoids this because every pixel is copied from a keyframe drawing of the real player.
- The character reference drives the style more than img2img strength does: IP-Adapter feeds it into every attention layer.
- Wan's relighting LoRA pulls the character back toward a photo-real person. Without it the character keeps the reference's style (neon outlines, voxel look), so relighting is off by default.
- Players are picked per side by size times how much their feet move, so line judges and ball kids that stand still are skipped.

## Samples

The sample videos are not in this repository (two are broadcast footage, one shows people who did not agree to a public upload). Put your own fixed-camera clips in `samples/<name>.mp4` and add an entry to `samples/worlds.json`, or upload through the web page.

- `pingpong.mp4`: our rally, home on the left.
- `tennis.mp4`: ATP broadcast clip from the `abdullahtarek/tennis_analysis` repo.
- `badminton.mp4`: Fuzhou Open broadcast clip from the `cxxmarvinbest/Badminton-Tracking-And-Posture-Estimation--YOLOv11` repo.

## Limits

- The camera must not move.
- Wan2.2-Animate replaces one person; the away player is cropped out of the frame first, so it sees only them.
- Small far players give the character model few pixels to work with.
- The ball is found by difference from the empty court, so it can miss motion-blurred frames.
