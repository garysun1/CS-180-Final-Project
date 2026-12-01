# The pitch and the demo video

What to say, in what order, and what to show. The positioning itself (what exists, what's new) is in the
README; the evidence is in [state of the art](state-of-the-art.md).

## The pitch (2 minutes)

1. **What exists.** AI video restyles whole clips, people included. Viral "world jumping" edits keep the person but swap the world at a moment in time. Teams and FXjutsu keep real people over one restyled background. Masked editors give each region its own style, but they redraw whoever stands in a region, and most regenerate the clip on every change.
2. **What's new.** The crossing: several painted worlds in one tripod shot, and real people walk from one into the next, changing as a whole when their feet cross. The world changes in space, not in time. We did not find this elsewhere.
3. **The connection.** An old trick meets a new model. With a tripod, each pixel's middle value over the clip is the empty scene, as one image. Stable Diffusion redraws it once per world, and the browser draws it under the people, like TV football's yellow first-down line: any length, no flicker.
4. **The demo.** On the recorded plaza, walkers cross a line, step into a ring and move between painted patches. Planned: one unbroken walk on our own footage (Sather Gate), and a side by side with per-frame Stable Diffusion, which flickers.
5. **How it works.** Median → Stable Diffusion with ControlNet, once per world → people cut out by difference → the mask under their feet → one blend per pixel.
6. **Credit and limits.** Built on Stable Diffusion 1.5, ControlNet and LCM; on Teams and FXjutsu, which put real people over a restyled scene; and on Photomontage and LociArt for painting styles onto regions. The camera must not move.

## The demo video (60–90 s, a screen recording of the interface)

| Time | What you see |
|---|---|
| 0:00 | The plaza plays, untouched. |
| 0:05 | Pick Winter and drag the line in. Walkers cross into the snow. |
| 0:20 | Switch to Portal: a ring of Van Gogh on the ground that people step into. |
| 0:35 | Paint: snow on the lawn, night on the building, a Van Gogh path down the road. People change world as they step from one to the next. |
| 0:50 | Layers: the filmed frame, the empty scene, the world, the people, the mask, the result. |
| 1:05 | "Your video": drop a clip, the empty scene appears, pick a world. |
| 1:20 | Export, and play the saved file. |

## Why use it

1. **People stay themselves.** Faces, clothes and motion are the camera's own pixels, only tinted. Whole-clip AI video redraws the people too; masked editors redraw whoever walks into a masked region.
2. **Masks you change while it plays.** Paint several worlds onto the scene, or use a line, a ring or a lens, and see the result at once. Masked video editors exist (LociArt, EditCtrl, Wan VACE), but they generate every frame on a GPU, and most redo the clip after each change.
3. **People cross between regions.** Whoever steps into a painted region or the ring changes world as a whole, by where their feet are (the line and the lens cut through people). By hand, this means cutting out every person, frame by frame.
4. **Any length, no flicker.** Each world is one image, so the background cannot flicker, and a world costs the same for a long clip as for a short one. Video models work on short clips, so a long video is made in pieces.
5. **Free and local.** Playing, painting and exporting run in a browser on an ordinary laptop: no cloud GPU, no upload, no credits. AI worlds are drawn beforehand, 1–2 min each on a CPU.

**Use something else when** the camera moves (we need a tripod), you want the people restyled too (say, as cartoon characters), the world itself should move (waves, trees), you need people relit to the world's light, not just tinted (AnyPortal, Beeble SwitchX), or you need the image quality of current cloud models (our worlds are Stable Diffusion 1.5 on a CPU).
