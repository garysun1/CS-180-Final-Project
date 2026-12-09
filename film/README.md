# Film kit: the 1:30 presentation film

For Gary, to try his own cut of the 1:30 film we show on Thursday 12/10. Everything here is a work in progress
from the night of 7–8 Dec. The shot-by-shot script is in [SCRIPT.md](SCRIPT.md).

## Saved: cut 21, the film for 12/10

The finished film is [`cuts/cut21/worlds_cut21_jonah_v2_720.mp4`](cuts/cut21/worlds_cut21_jonah_v2_720.mp4): cut 21,
1:29.5, narrated by Jonah. Beside it are a music-only version, Jonah's takes (`narration/takes/`) and the scripts that
turn the takes into the narration track. [RECOVERY.md](RECOVERY.md) lists the checksums, explains how to rebuild the
film or swap a line (`bash film/tools/restore.sh`), and notes what was lost when the work machine was reset on 9 Dec.

The sections below describe the earlier kit (rough cut 5, from 8 Dec). The scripts that built cuts 17 to 21 from it were lost in the reset.

## The plan (Jonah's current order)

1. **Hook:** Lucas hand-tracing "CS 180" in the air.
2. **Gary's explanation** of the tool, from his previous demo (V5), with its demos refilmed in the new interface
   (new features; people flicker less as they walk through masks).
3. **A rotating geometric shape** as the mask (brush or shape tools).
4. **Touching the doors:** Kevin's corridor demo.
5. **Neon city:** the buildings get style-matched one by one (segmentation: Select, double-click, Timed).
6. **Styles roll in from the horizon** (depth tool).
7. **Tennis** (brush tool).
8. **Gary's train-station montage** to close.

## What is in this folder

| Path | What it is |
|---|---|
| [SCRIPT.md](SCRIPT.md) | Shot-by-shot script in the order above: durations, picture, tool, narration, disclosures, links to the clips. |
| `notes/narration_v15.md` | Narration for Gary's part, line by line against V5's timings (0:01–0:56). Three lines are new. |
| `notes/script_1m30.md` | An earlier full script (draft 4, corridor-first order). Useful for lines and the "still to check" list. |
| `notes/veo_shotlist.md` | Prompts for generated stand-in clips (shape, doors, object, depth) and what each needs before it can be edited. |
| `media/sources/hook_cs180_tracing.mp4` | Team footage: Lucas tracing CS 180 in a stairwell (phone, portrait, 19.7 s). Untouched copy. |
| `media/sources/gary_demo_v5.mp4` | Gary's V5 demo (76 s, 1280x720, 24 fps), re-encoded from the .mov to H.264. |
| `media/sources/kevin_corridor_screen_recording.mp4` | Kevin's corridor screen recording (16 s), re-encoded from the .mov to H.264. |
| `media/captures/*.mp4` + `*.json` | Frame-by-frame captures of our editor, encoded at 30 fps; the `.json` beside each is its capture manifest (per frame: clip time, cursor, events). See below. |
| `tools/edit16.py` | Builds rough cut 5 (the current draft). Imports `edit13.py`, which imports `edit.py`. |
| `tools/edit13.py`, `edit14.py`, `edit15.py` | Earlier cuts (13 = corridor-first talk film; 14/15 = first cuts around V5). Shared helpers live in 13. |
| `tools/edit.py` + `tools/fonts/` | The older talk cut; now mostly a helper library: fonts (Instrument Sans, OFL licence included), labels, the cursor sprite. |
| `tools/capscripts/` | Playwright scripts that drive a local copy of the site and save one screenshot per frame (`capture4.cjs` = 6 Dec build shots, `capture7.cjs` = neon city, `capture8.cjs` = flips and blend, `geo_page.js` = the scripted shape masks). |
| `tools/scene/objects_dino_sam.py` | Per-object id map for a scene's empty plate: Grounding DINO boxes, then SAM 2.1 masks, in the editor's `objects.png` format. |
| `tools/hook/` | Started on the hook: `track.cjs` / `track_pose.cjs` (hand / pose positions per frame) and `world.py` (a Van Gogh world for the stairwell plate, SD 1.5 + ControlNet canny + LCM-LoRA). |

### The captures

| File | Scene and build | What happens | Discloses |
|---|---|---|---|
| `crowd7.mp4` | Crowd at night, 7 Dec build, editor view | Select tool with Timed on; six buildings double-clicked one at a time while the clip plays at 1x; the editor picks each style. | The cursor is **not** in the frames: draw it in the edit from `crowd7.json` (`cursor`, `button`). Masks cleared and Timed switched on off camera. Captured frame by frame. |
| `flips.mp4` | Crowd, 7 Dec build, Present view | As filmed, then the whole scene in three worlds, about a second each; people stay as filmed. | Masks drawn by a script into the editor's paint masks, not with an editor tool. |
| `blend.mp4` | Crowd, 7 Dec build, Present view | One blob-shaped mask, Art Deco inside it. | Mask drawn by a script, not an editor tool. |
| `penrose.mp4` | Plaza, 6 Dec build, Present view | Penrose tiles (Van Gogh / Cyberpunk) that split and turn 72 degrees. | Mask drawn by a script every frame (`geo_page.js`), not an editor tool. |
| `tunnel2.mp4` | Street, 6 Dec build, Present view | The world rolls in from the horizon toward the camera. | Depth click and Softer edge set off camera; the depth threshold is moved by a script every frame (with the editor's own depth fill). |

All captures are 1920x1080. They were rendered in software, one render per frame, so the playback speed is right
but the editor did not run this fast live.

## The current draft (rough cut 5)

Built with, from `film/tools/`:

    python3 -I edit16.py --draft      # -> film/out/worlds_v16_draft.mp4 and worlds_v16_draft_edl.json

Its order today: hook placeholder (4 s) → Gary's explanation, V5 0–42.6 s plus "Let's see this in action"
(54.95–56.3 s) → four titled stand-ins: *A shape* (penrose), *A moment* (corridor), *A rally* (tennis),
*An object* (6 Dec crowd capture), *A distance* (tunnel2) → Gary's montage, V5 56.9–76.0 s with its music → end card.
94.6 s in all. The draft mp4 is **not** in this repo: it contains the Tennis TV broadcast clip (see below).

Still placeholder:
- the hook is a grey slate with text;
- the shape, object and distance shots are stand-ins ("Veo clip to come") until new footage is in;
- Gary's explanation still shows V5's original demos, not the refilmed `flips` / `blend` captures;
- the end card text is a draft (it still says the cut-outs flicker).

## Before the scripts run on your machine

The scripts were written in a scratch folder and still have its paths. The code is unchanged here; change these
constants (paths are relative to `film/tools/`):

| File:line | Constant | Change it to |
|---|---|---|
| `edit13.py:11` | `UP` (uploads folder) | the folder holding the source videos, or edit the file names below |
| `edit13.py:14` | `CORRIDOR` | `../media/sources/kevin_corridor_screen_recording.mp4` |
| `edit13.py:15` | `ROOM` (drawing-room recording) | not in this kit; only `edit13.py` uses it |
| `edit14.py:21`, `edit16.py:24` | `V5` | `../media/sources/gary_demo_v5.mp4` (absolute path is safest) |
| `edit13.py:8`, `:12` | `V13`, `V12`, `WORK`, `OUT` | nothing: derived from the file's location, so `WORK` = `film/work`, `OUT` = `film/out` (create `film/out` first) |
| `edit13.py:56`, `:57`; `edit.py:67`, `:106` | read `film/cap3/custom/manifest.json` and `film/cap2/manifest.json` at import | these older captures are **not** in this kit, so `import edit13` fails without them. Ask Jonah for the two manifests, or stub them. |
| `edit16.py:25` | `CAP4` = `film/cap4` | expects frame folders `film/cap4/{penrose,tunnel2,crowd}/fNNNN.jpg` + `manifest.json` (see below) |
| `edit.py:45` | `PLAZA` | `../../portal/hosted/media/plaza.mp4` (only the old talk cut uses it) |
| `edit.py:46` | `BEFORE` | not in this kit (old talk cut only) |
| `edit.py:47` | `MONO` | a monospace font on your machine (DejaVu Sans Mono on Linux) |
| `scene/objects_dino_sam.py:200` | label font | DejaVu Sans Bold path on your machine |
| `capscripts/lib.cjs:3`; `hook/track.cjs:1`; `hook/track_pose.cjs:1` | Playwright `require` path | `require('playwright')` after `npm i playwright` |
| `capscripts/lib.cjs:5`; `capture7.cjs:3`; `capture8.cjs:4` | `BASE` (`127.0.0.1:8302` = 6 Dec build, `:8307` = 7 Dec build) | wherever you serve `portal/` (any static server) |
| `capscripts/lib.cjs:6` | `OUT` (captures go to `.../cap4`; `capture7/8` write to the sibling `cap7`) | e.g. `film/cap4` |
| `capscripts/capture8.cjs:10` | `BLOB` (the blend shot's mask image) | not in this kit |
| `hook/track.cjs:5`, `hook/track_pose.cjs:5` | `127.0.0.1:8307/_hook/index.html` | the tracking page is not in this kit |
| `hook/world.py:4` | `HF_HUB_OFFLINE=1` | remove it, or download the models first |

To rebuild the draft from this kit you also need:
- frame folders from the capture mp4s, e.g.
  `ffmpeg -i ../media/captures/penrose.mp4 -start_number 0 -q:v 2 ../cap4/penrose/f%04d.jpg` and
  `cp ../media/captures/penrose.json ../cap4/penrose/manifest.json` (same for `tunnel2`; the frames are a re-encode, so slightly softer than the originals);
- `film/cap4/crowd` (the 6 Dec crowd capture): not in this kit; use `crowd7` instead and draw its cursor with `edit.draw_cursor`, as `edit13.py:200` does;
- `film/work/rec_corridor/`: `edit13.extract()` makes it (1.5 s in, 11 s, crop `747:419:11:99`, 30 fps, scaled to 1920 wide);
- `film/work/rec_miami/`: the tennis demo as 25 fps JPEG frames; not in this kit;
- Python with numpy and Pillow, and ffmpeg.

## Not in this repo, and why

- `media/sources/tennis_brush_mask_demo.mp4` and the rough-cut mp4: this repository is public, and both contain a
  Tennis TV broadcast clip (the tennis demo is built on it; the draft uses 6.5 s of it). Ask Jonah for them directly.
- The older captures (`cap`, `cap2`, `cap3`, `cap4/crowd`), the drawing-room recording, and the hook's tracking page.
