# Cut 21: what is saved, and how to get it back

Cut 21 is the film for the presentation on Thursday 12/10. It is 1:29.5 long, 1280x720 at 24 fps, and narrated by
Jonah. This page lists what this branch holds, how to rebuild the narration from it, and what was lost when the
work machine was reset on 9 Dec.

## What is saved here

| Path | What it is | md5 |
|---|---|---|
| `cuts/cut21/worlds_cut21_jonah_v2_720.mp4` | **The film**: cut 21 with Jonah's narration, v2. The empty-scene line now says "with all the moving objects removed" (take 27). | `ada0cb118989688179a22f17c53d7804` |
| `cuts/cut21/worlds_cut21_jonah_720.mp4` | v1: the same, with the earlier wording "with the moving people removed" (take 9). | `ec1dafc21f29e18b4de9c7e58f34c52a` |
| `cuts/cut21/worlds_cut21_novoice_720.mp4` | The same picture with music only, no voice. The narration is mixed onto this. | `0b43feb5bd8cd656767a99dd1b09e1f4` |
| `narration/takes/New_Recording_9.m4a` | Jonah's first full read of the script. | |
| `narration/takes/New_Recording_10.m4a` … `_27.m4a` | One take per line, recorded after notes on take 9. Take 27 is the re-recorded empty-scene line. | |
| `narration/narration_cut21.json` | Where each line lands: take used, start and end in the film, gap to the next line. | |
| `tools/narration/build_narration.py` | Cuts each line from its take, evens out the level and places it on the film's timeline. | |
| `tools/narration/mix_narration.py` | Mixes the narration onto the music-only cut. It lowers the music under the words and copies the picture untouched. | |
| `tools/restore.sh` | Rebuilds the narrated film from the files above and checks it against the saved one. | |
| `tools/autosave.py` | Saves work-in-progress scripts to this branch every few minutes (see below). | |

All three films have the same picture, frame for frame (picture md5 `4dfadd6d13c3e7fa24e17ae9cc6244bb` from
`ffmpeg -i FILE -map 0:v -f md5 -`). The narrated mix measures −19.1 LUFS with peaks at −4.9 dBFS. The voice sits at
−21.5 LUFS and the music is 6 dB lower under the words.

This branch is in a public repository: anyone can watch the film and hear the takes.

## Timeline of cut 21

| Film time | What is on screen |
|---|---|
| 0:00 | Opening |
| 0:10.1 | Explainer: how Worlds works (narration starts at 0:10.4) |
| 0:53.9 | Demo: a rally |
| 0:57.1 | Demo: an object |
| 1:00.8 | Demo: a distance |
| 1:04.1 | Demo: a moment |
| 1:10.0 | Demo: an animated mask (shape) |
| 1:13.0 | Montage |
| 1:24.5 | End card |
| 1:29.5 | End |

All dissolves are 6 frames long.

## Rebuild the narrated film

Run this from a fresh clone of the `film-kit` branch. It needs only python3, numpy and ffmpeg:

    bash film/tools/restore.sh

It writes into a new temporary folder; give it a folder name to write there instead. It prints whether the narration
track matches the saved build sample for sample, and checks that the picture is the saved cut's. It also prints the
path of the rebuilt film.

## Change a line of narration

1. Put the new take in `narration/takes/`, named `New_Recording_N.m4a` with an unused number N.
2. In `tools/narration/build_narration.py`, find the line in `LINES` and change its take number to N. The fields
   are: the line's text, the take, an optional `(start, end)` in seconds to pick the line out of a long take, the
   film time where the words start, and options. The options are `far` (brightens the 9 Dec full take to match the
   per-line takes), `cut` (removes a pause) and `declip` (repairs a clipped consonant).
3. Run the two scripts:

       python3 -I film/tools/narration/build_narration.py film/narration/takes OUT_DIR
       python3 -I film/tools/narration/mix_narration.py film/cuts/cut21/worlds_cut21_novoice_720.mp4 \
           OUT_DIR/narration_cut21.wav OUT_DIR/worlds_cut21_jonah_v2_720.mp4

4. Check `OUT_DIR/narration_cut21.json`: each line should end before the next one starts, ideally with 0.2 s or more
   between them.

## What survives a machine reset, and what does not

The work runs on a cloud machine that can be reset without warning. That happened on 9 Dec, and the working folder
was emptied.

- **Kept:** everything pushed to GitHub. Files attached to the chat also came back after the reset.
- **Lost:** anything only in the working folder (scripts, renders, downloads), and anything installed by hand.

Lost on 9 Dec, and not recoverable from here:

- the build scripts for cuts 17 to 22, including the layer-card animation and the comparison shots;
- the source clips for the *a distance* and *an animated mask* demos. They are stock clips from Pexels, probably
  "crossing" by Kamus Cheung and "platform" by Inês Neto. Check the clip pages before crediting them.
- the earlier cut 21 with an AI voice. Jonah has the only copy.

Cut 21 itself survived because Jonah had a copy and attached it to the chat.

## How we work now

- Push each script to this branch as soon as it changes. Push only scripts and notes, never stock footage.
- During long work, run the autosave in the background. Every 10 minutes it copies the scripts and notes from a
  working folder into `film/work/NAME/` and pushes them:

      python3 -I film/tools/autosave.py WORKING_FOLDER --name NAME --every 10

  It copies only text files (scripts, notes, JSON) up to 2 MB each. It skips anything named like a key, token or
  password, and any file that contains one. It commits only on the `film-kit` branch. Add `--once` for a single pass.
- Commit each finished cut to `film/cuts/`, and send a copy to Jonah.
