# The pitch and the demo video

What to say, in what order, and what to show. The positioning itself (what exists, what's new) is in the
README; the evidence is in [state of the art](state-of-the-art.md).

## The pitch (2 minutes)

1. **What exists.** AI video restyles whole clips, people included. Teams and FXjutsu keep real people over one restyled background. Masked editors give each region its own style, but nobody walks between the regions, and most regenerate the clip on every change.
2. **What's new.** The crossing: several painted worlds in one tripod shot, and real people walk from one into the next, changing as a whole when their feet cross. The world changes in space, not in time.
3. **The connection.** A tripod and a median make each world one image: drawn once by Stable Diffusion, painted under the people like the first-down line, live in a browser.
4. **The demo.** One unbroken walk across a line, a ring and painted patches, on our own footage. Then a side by side with per-frame Stable Diffusion, which flickers (planned).
5. **How it works.** Median → Stable Diffusion with ControlNet, once per world → people cut out by difference → the mask under their feet → one blend per pixel.
6. **Credit and limits.** Built on Stable Diffusion 1.5, ControlNet and LCM, and on earlier work that puts real people over a restyled scene. The camera must not move.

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

1. **People stay themselves.** Faces, clothes and motion are the camera's own pixels, only tinted. AI video tools usually redraw the people too, masked ones included.
2. **Masks you change while it plays.** Paint several worlds onto the scene, or use a line, a ring or a lens, and see the result at once. Masked video editors exist (LociArt, EditCtrl, Wan VACE), but each change means generating the clip again on a GPU.
3. **People cross between the masks.** Whoever steps into a region changes world as a whole, by where their feet are. We did not find this elsewhere; by hand it means rotoscoping every person.
4. **Any length, no flicker.** Each world is one image, so the background cannot flicker, and a long clip costs no more than a short one. Video models generate clips of a few seconds at a time.
5. **Free and instant.** It runs in a browser on a laptop: no GPU, no upload, no credits. Export saves an MP4.

**Use something else when** the camera moves (we need a tripod), you want the people restyled too (say, as cartoon characters), the world itself should move (waves, trees), or you need the image quality of current cloud models (our worlds are Stable Diffusion 1.5 on a CPU).
