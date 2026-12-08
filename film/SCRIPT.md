# Worlds: the 1:30 film, shot by shot

Jonah's order, for a 1:30 cut shown at the presentation on Thursday 12/10. Durations are targets that add up to
about 1:30 with a short end card; the current draft runs 1:34.6. Links are relative to this folder. See
[README.md](README.md) for the tools, the paths to change, and what is not in the repo.

Ground rules for every shot: say which build each picture comes from, say when a mask or cursor was moved by a
script or added in the edit, and do not claim anything is live or real time. The editor needs a fixed camera.

| # | Shot | Target | Source |
|---|---|---|---|
| 1 | Hook: CS 180 in the air | 4 s | [hook](media/sources/hook_cs180_tracing.mp4) |
| 2 | Gary's explanation | 40–42 s | [Gary's V5](media/sources/gary_demo_v5.mp4), [flips](media/captures/flips.mp4), [blend](media/captures/blend.mp4) |
| 3 | Rotating shape | 5 s | [penrose](media/captures/penrose.mp4) |
| 4 | Touching the doors | 5 s | [Kevin's corridor](media/sources/kevin_corridor_screen_recording.mp4) |
| 5 | Neon city | 6 s | [crowd7](media/captures/crowd7.mp4) |
| 6 | Styles roll in from the horizon | 5 s | [tunnel2](media/captures/tunnel2.mp4) |
| 7 | Tennis | 5 s | not in the repo (see shot 7) |
| 8 | Gary's train-station montage | 15 s | [Gary's V5](media/sources/gary_demo_v5.mp4) |
| | End card | 3 s | |

Current draft (rough cut 5): **not in the repo**, because it contains 6.5 s of a Tennis TV broadcast clip and this
repository is public. Ask Jonah for it, or rebuild it with `tools/edit16.py --draft` (see the README).

---

## 1. Hook (4 s)

- **On screen:** Lucas in a stairwell traces "CS 180" in the air with his hand. Portrait phone video (1078x1920), so
  it needs a crop or a pillarbox at 16:9.
- **Tool:** to be decided. `tools/hook/` has hand and pose tracking per frame (`track.cjs`, `track_pose.cjs`) and
  `world.py`, which paints a Van Gogh world for the stairwell plate (SD 1.5 + ControlNet canny + LCM-LoRA).
- **Narration:** none.
- **Disclose:** team footage. If the trail or the world is added in the edit from tracked positions rather than made
  in our editor, say so on screen.
- **Video:** [hook](media/sources/hook_cs180_tracing.mp4) (19.7 s; pick about 4 s). In the draft this is still a grey
  placeholder slate.

## 2. Gary's explanation (40–42 s)

- **On screen:** Gary's V5 from 0:00 to 0:42.6, then 0:54.95–0:56.3 ("Let's see this in action"). The draft crops
  V5's burnt-in captions (top 1280x590) and replaces the one-frame flash at 11.58 s. The plan is to swap V5's demos
  for ones refilmed in the new interface: [flips](media/captures/flips.mp4) for the opening platform flips (0:01–0:03.5)
  and [blend](media/captures/blend.mp4) for the blend (0:36–0:42). People flicker less in the new build.
- **Tool:** the editor as a whole: layers (empty scene, world, objects, mask) and the blend.
- **Narration** (from [notes/narration_v15.md](notes/narration_v15.md), at V5 times; **(new)** lines need recording,
  the rest is Gary's voice in V5):

  | V5 time | Line |
  |---|---|
  | 0:01–0:03.5 | Restyling a whole video is nothing new, so we built Worlds. |
  | 0:04–0:10.6 | It's a video editor where you choose which parts of a scene get restyled, and which parts stay real. |
  | 0:12–0:15 | Here's how it works. Every frame is built from four layers. |
  | 0:16–0:18.5 | The empty scene, with all of the people removed. |
  | 0:19–0:25.5 | A world: the empty scene redrawn once with Stable Diffusion, held in place by its depth and edges. |
  | 0:26–0:29.7 | The objects: every person and train, tracked through the video. |
  | 0:30–0:36 | **(new)** And the mask, which says where the world shows: a shape you draw, an object you click, or a distance from the camera. |
  | 0:36–0:42 | **(new)** Every pixel is just a blend of the real video and the world, so it plays back right in the browser. |
  | 0:43–0:55 | **(new)** All of it stays editable: several worlds in one scene, people inside or outside them, and masks that change over time. |
  | 0:55–0:56 | Let's see this in action. |

  The draft cuts V5's editing block (0:42.6–0:54.95), so the 0:43–0:55 line has no picture there yet; keep it only
  if that block comes back.
- **Disclose:** end card: "How it works: from Gary's demo video (screen recordings and diagrams by our team)." On the
  refilmed demos: "Our editor, 7 Dec build · Present view · masks drawn by a script, not an editor tool."
- **Videos:** [Gary's V5](media/sources/gary_demo_v5.mp4), [flips](media/captures/flips.mp4) (4.0 s),
  [blend](media/captures/blend.mp4) (3.5 s).

## 3. Rotating geometric shape (5 s)

- **On screen:** the plaza; Penrose tiles split and turn 72 degrees, Van Gogh and Cyberpunk inside them, people as
  filmed. Optional title: *A shape*.
- **Tool:** a shape mask. The plan says brush or shape tools; this capture is **not** an editor tool: the mask is
  drawn by a script every frame (`tools/capscripts/geo_page.js`) into the editor's paint masks.
- **Narration:** none (music).
- **Disclose:** "Our editor, 6 Dec build · Present view · mask drawn by a script every frame, not an editor tool."
  If it is refilmed with the real brush or shape tool, change the label to say so.
- **Video:** [penrose](media/captures/penrose.mp4) (6.1 s, 1920x1080; the draft crops x 240–1680 for the 4:3 picture).

## 4. Touching the doors (5 s)

- **On screen:** Kevin's corridor. Someone walks down the hallway and touches a door; the wall turns to an oil
  painting and the door's window to stained glass, then the floor and ceiling change. Optional title: *A moment*.
- **Tool:** Timed. Each change is placed by hand in the editor at a chosen frame and spreads from the click.
- **Narration:** none.
- **Disclose:** "Screen recording by our team · 7 Dec build · each change placed by hand in the editor (Timed)." The
  person does not trigger the changes. The corridor's styles cite a Wellcome Collection reference (CC BY 4.0):
  credit it on the end card.
- **Video:** [Kevin's corridor](media/sources/kevin_corridor_screen_recording.mp4) (16 s, editor UI included; the
  draft crops the picture with `crop=747:419:11:99` and uses about 4.5–10 s).

## 5. Neon city (6 s)

- **On screen:** the crowd scene at night in the editor; six buildings double-clicked one at a time while the clip
  plays at 1x, each taking a style. Optional title: *An object*.
- **Tool:** segmentation: Select, double-click, Timed on. The editor picks each building's style (best-matched unused
  world).
- **Narration:** none.
- **Disclose:** "Our editor, 7 Dec build · captured frame by frame · cursor drawn in the edit." The cursor is **not**
  in the frames: draw it from the `cursor` and `button` fields of
  [crowd7.json](media/captures/crowd7.json) (`edit.draw_cursor`). Masks were cleared and Timed switched on off camera.
- **Video:** [crowd7](media/captures/crowd7.mp4) (6.5 s, 1920x1080). The draft still uses an older 6 Dec crowd
  capture, which is not in the repo.

## 6. Styles roll in from the horizon (5 s)

- **On screen:** a street to the horizon; the world rolls in from far away toward the camera, over the real cars.
  Optional title: *A distance*.
- **Tool:** depth (Softer edge).
- **Narration:** none.
- **Disclose:** "Our editor, 6 Dec build · Present view · depth threshold moved by a script every frame." The depth
  click and Softer edge were set off camera; the script uses the editor's own depth fill.
- **Video:** [tunnel2](media/captures/tunnel2.mp4) (6.1 s, 1920x1080).

## 7. Tennis (5 s)

- **On screen:** a tennis rally with a world painted in with the brush. Optional title: *A rally*.
- **Tool:** brush.
- **Narration:** none.
- **Disclose:** "Brush mask in our editor, by our team · broadcast clip: Tennis TV", on the shot and on the end card.
- **Video:** skipped. `media/sources/tennis_brush_mask_demo.mp4` is not committed: it is built on a Tennis TV
  broadcast clip and this repository is public. Ask Jonah for the file. The draft uses its 1.2–7.7 s.

## 8. Gary's train-station montage (15 s)

- **On screen:** Gary's subway montage, V5 0:56.9–1:16.0 (19.1 s; trim to about 15 s), with its own music, in sync
  with its cuts.
- **Tool:** the editor on the subway scene (several worlds, timed changes).
- **Narration:** none; the music comes up to full here. Under shot 2, the draft loops the same music quietly
  (V5 0:57.0–1:15.5).
- **Disclose:** "Subway montage: from Gary's demo video · screen recording by our team · newer build."
- **Video:** [Gary's V5](media/sources/gary_demo_v5.mp4).

## End card (3 s)

Worlds · Jonah, Gary, Kevin, Lucas · CS 180 · Fall 2026. Small print: fixed camera only; what was scripted or
added in the edit (shots 2, 3, 5, 6); the credits from shots 2, 4, 7 and 8. The draft still says "Our cut-outs
of people still flicker": update it if the new build's people really flicker less, without overselling it.
