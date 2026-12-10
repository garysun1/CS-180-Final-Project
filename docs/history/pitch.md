# The pitch and the demo video

*Written before the 5 December redesign and kept as a record. The current project is described in the [README](../../README.md).*

What to say, in what order, and what to show. The positioning itself (what exists, what's new) is in the
README; the evidence is in [state of the art](state-of-the-art.md).

## The pitch (2 minutes)

1. **What exists.** AI video restyles whole clips, people included. Viral "world jumping" edits keep the person but swap the world at a moment in time. Teams and FXjutsu keep real people over one restyled background. Masked editors give each region its own style, but they redraw whoever stands in a region, and most regenerate the clip on every change.
2. **What's new.** The crossing: several painted worlds in one tripod shot, and real people walk from one into the next, changing as a whole when their feet cross. The world changes in space, not in time. We did not find this elsewhere.
3. **The connection.** An old trick meets a new model. With a tripod, each pixel's middle value over the clip is the empty scene, as one image. Stable Diffusion redraws it once per world, and the browser draws it under the people, like TV football's yellow first-down line: any length, no flicker.
4. **The demo (live, about 40 s).** Press **P** for the projector (the picture alone, full screen). Open on the plaza with Van Gogh beyond a line: the first walker to cross slows down, takes Van Gogh's colours and sends a ripple over the grass. If nobody is crossing, press **W**: the line glides across the plaza and everyone it passes steps into Van Gogh in turn (W again takes it back). Click the buildings: they become another world; click again: the next one rolls in from the horizon. *Surprise me* for a whole scene; *Compare* and drag the handle: filmed on one side, painted on the other. *Share* puts it on a phone.
5. **How it works.** Press **H** (*How it works*; in Present mode the arrow keys or a clicker show one layer at a time): the filmed frame and its person mask, the empty scene (the median), one world (Stable Diffusion with ControlNet, made once), the people cut out by difference, and the result, all live. The mask under each person's feet picks their world; every pixel is one blend.
6. **Credit and limits.** Built on Stable Diffusion 1.5, ControlNet and LCM; on Teams and FXjutsu, which put real people over a restyled scene; and on Photomontage and LociArt for painting styles onto regions. The camera must not move.

## The demo video (a 60-second trailer of the interface)

Every shot is the interface on the recorded scenes, cut to a 120 BPM beat.

| Time | What you see |
|---|---|
| 0:00 | The plaza; the walkers fade into the empty scene; the worlds flip on the beat. |
| 0:08 | "What if one line…": the line is dragged in, and a walker crosses into winter. A walker steps into a Van Gogh ring. |
| 0:22 | "Or paint your own": three worlds painted by hand on the plaza. |
| 0:32 | In slow motion, a woman walks into the painted snow: "The world changes. You don't." |
| 0:36 | Layers; the other scenes and worlds; Export. |
| 0:46 | Van Gogh floods out from one walker's feet; the title; a QR code to the live demo. |

## Why use it

1. **People stay themselves.** Faces, clothes and motion are the camera's own pixels, only tinted. Whole-clip AI video redraws the people too; masked editors redraw whoever walks into a masked region.
2. **Masks you change while it plays.** Paint several worlds onto the scene, or use a line, a ring or a lens, and see the result at once. Masked video editors exist (LociArt, EditCtrl, Wan VACE), but they generate every frame on a GPU, and most redo the clip after each change.
3. **People cross between regions.** Whoever steps into a painted region or the ring changes world as a whole, by where their feet are (the line and the lens cut through people). By hand, this means cutting out every person, frame by frame.
4. **Any length, no flicker.** Each world is one image, so the background cannot flicker, and a world costs the same for a long clip as for a short one. Video models work on short clips, so a long video is made in pieces.
5. **Free and local.** Playing, painting and exporting run in a browser on an ordinary laptop: no cloud GPU, no upload, no credits. AI worlds are drawn beforehand, 1–2 min each on a CPU.

**Use something else when** the camera moves (we need a tripod), you want the people restyled too (say, as cartoon characters), the world itself should move (waves, trees), you need people relit to the world's light, not just tinted (AnyPortal, Beeble SwitchX), or you need the image quality of current cloud models (our worlds are Stable Diffusion 1.5 on a CPU).
