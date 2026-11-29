# Court Worlds

Upload a fixed-camera video of any net sport. The court is split at the net: the home side stays real, the away side becomes a world you describe with a prompt or a style image, and the away player becomes a character from that world.

## Pipeline

| Step | What happens | Built on |
|---|---|---|
| People | Every person is tracked and cut out on every frame. | YOLO11 (tracking), SAM 2.1 (masks) |
| Empty court | Per-pixel median of the frames with people masked out; gaps inpainted. | Classic background model |
| Net and split | The net is found on the empty court and segmented. The split line runs through the net's two ground contacts (lowest pixel at each end of its long axis). | Grounding DINO, SAM 2.1 |
| World | The empty court is redrawn once, so it cannot flicker. Depth and edges keep the court lines in place. An optional image sets the style. | SDXL + ControlNet (depth, canny), Depth Anything V2, IP-Adapter |
| Away character | A stylized full-body image of the away player is drawn from their own best frame, then a video model replaces the player with it, following their pose and relit to the world. | SDXL img2img, Wan2.2-Animate-14B (replacement mode, relighting LoRA) |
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
- **AI character render** draws a stylized reference of the away player, then runs Wan2.2-Animate (pose on an L40S, generation on an H100). An optional character prompt sets the character's look.

For the sample clips, `batch.py` calls the deployed functions with the settings in `samples/worlds.json`:

```sh
python batch.py analyze            # people, empty court, split line
python batch.py split pingpong     # apply home_point / line overrides
python batch.py worlds             # three worlds per clip
python batch.py render             # quick render with the picked world
python batch.py charref            # stylized away-player reference
python batch.py prep && python batch.py gen && python batch.py ai_render
```

## Measured on the samples

| Step | Time | GPU |
|---|---|---|
| Analyze (10 s clip) | 2 to 4 min | L4 |
| Three worlds | about 1.5 min | L40S |
| Quick render | under 1 min | CPU |
| Wan pose and mask | 1.5 to 2 min | L40S |
| Wan generation, 300 frames | 7 to 11 min with relighting, about 18 min without | H100 |

- Wan's relighting LoRA pulls the character back toward a photo-real person. Without it the character keeps the reference's style (neon outlines, voxel look), so relighting is off by default.
- Players are picked per side by size times how much their feet move, so line judges and ball kids that stand still are skipped.

## Samples

- `pingpong.mp4`: our rally, home on the left.
- `tennis.mp4`: ATP broadcast clip from the `abdullahtarek/tennis_analysis` repo.
- `badminton.mp4`: Fuzhou Open broadcast clip from the `cxxmarvinbest/Badminton-Tracking-And-Posture-Estimation--YOLOv11` repo.

## Limits

- The camera must not move.
- Wan2.2-Animate replaces one person; the away player is cropped out of the frame first, so it sees only them.
- Small far players give the character model few pixels to work with.
- The ball is found by difference from the empty court, so it can miss motion-blurred frames.
