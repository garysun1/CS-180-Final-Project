# How it works

The README has the short version. This page has each piece in detail, what it is built on, and the limits.

## What we added (in three sentences)

1. **Masks over pre-drawn worlds.** You paint where each world shows while the clip plays, and nothing is regenerated; everywhere else is the camera's own pixels.
2. **People cross as a whole.** A person is whatever differs from the empty scene. We read the mask under their feet and show the whole person in that world, tinted to its light.
3. **One blend per pixel.** Each world is a single image, so every frame is one blend per pixel: it runs live in a browser, on a laptop, at any clip length.

## How each feature works

| Feature | How it works | Origin | Code |
|---|---|---|---|
| **Empty scene** | Per-pixel median of about 150 frames spread over the clip. Anyone who keeps moving disappears. | Built on the classic median background | `crossover/background.py`; for your own video, `portal/plate.js` |
| **Worlds** | Stable Diffusion 1.5 redraws the empty scene, starting from a filtered copy of it that already has the world's look (flat woodblock inks, toy bricks, coloured dots, chalk lines, a posterised painting, neon), since from the raw scene the ControlNets pull the result back to a photo. The worlds (Van Gogh, Cyberpunk, Ukiyo-e, Toy bricks, Pointillism, Chalkboard) were picked so that a single object shows its world. Two ControlNets hold the geometry in place: depth (Depth Anything V2) and edges. LCM needs only 8 steps, so one world takes 1–2 min on a CPU, once per world. | Built on Stable Diffusion 1.5, ControlNet, LCM and Depth Anything V2 | `crossover/generate.py`, `depth.py`, `styles.py` |
| **Filter worlds** | Six worlds computed in the shader, on the empty scene and on people alike, for your own video and in every scene: Sketch (graphite edges and hatching on paper), Pixel (big pixels in a small palette), Glass (stained-glass cells and lead lines), Comic, Thermal, Neon, Blueprint (white lines on blue paper) and ASCII (a character per cell). Each changes the texture of every surface, not only its colour, so a single selected object shows its world; a colour grade (night, sepia) would only darken or tint it. | Ours, from classic image filters | `portal/compositor.js` (`filterPlate`, `person`) |
| **People** | A pixel is a person if its colour differs enough from the empty scene. Brightness counts less, so shadows stay out of the mask. Small specks are removed and bodies filled in. | Built on background subtraction; the kiosk adds MediaPipe's selfie segmenter | `portal/app.js` (`combineMasks`) |
| **People's light** | A smooth grid of colour transforms is fitted from the empty scene to the world (robust least squares) and applied to people, so a lamp's warm pool tints whoever walks under it. | Ours: a simple form of colour matching (harmonisation) | `crossover/colormap.py`, baked into each scene |
| **Shadows** | Near people, the frame is darker than the empty scene by some ratio. The world is darkened by the same ratio, so shadows carry over in the world's colours. | Built on shadow compositing (Chuang et al., 2003) | `portal/compositor.js` |
| **Masks** | Each rule gives a weight *w* between 0 (real) and 1 (world) per pixel. **Paint:** one grey image per mask, painted by hand (the editor: each mask has its own world and an edge, from a sharp cut to a soft edge where the world grows out of the scene; the kiosk: one mask per world). A stroke paints its world in and erases the others there, so the newest paint wins. Each painted world is drawn as one more pass, blended over the last by its mask. **Line:** which side of the line. **Portal:** inside an ellipse on the ground. **Lens:** inside a circle. **Whole:** everywhere. | Ours: a mask per world. Painting regions builds on Photomontage and Cliplets | `portal/paint.js`, `portal/app.js` (`ruleWeight`), `portal/compositor.js` |
| **Crossing** | People are grouped into blobs. Each person takes the mask value under their feet, so they change world all at once (Paint, Portal and Depth; Line and Lens cut through people). | Ours | `portal/app.js` (`analysePeople`, `personRule`) |
| **Objects** | A model labels every pixel of the empty scene once with what it is (Mask2Former trained on ADE20K: sky, road, grass, building, sign, street lamp, car and so on). In the editor a click on the picture makes everything with that label a mask of its own (the sky, all the grass, the parked cars), in the world that changes it most among those not yet used (the mean difference between the world and the empty scene inside it); a second click gives it the next world. Paint's Object shape instead adds it to the selected mask. Tiny pieces take their surroundings' label and a majority filter smooths the outlines. It is one more shape stroke, painted with an anti-aliased edge, so undo, redo and saving work as for any shape; clicking it again takes it back. Your own video has no labels yet, so there only the people can be selected. | Built on Mask2Former and ADE20K | `crossover/objects.py`, `portal/app.js` (`selectObject`, `objectRegion`), `portal/paint.js` |
| **The people** | Clicking any person makes a mask that is the people's: they wear its world and transition, wherever they walk; everyone the mask finds moving is one group, so people passing each other cannot swap or merge a selection. In a generated world they are repainted along its colours from dark to light (a gradient map) with its brushwork on top; in a filter world the filter is applied to them. Only the person is redrawn: the mask's soft edge and their shadow stay the camera's. | Ours | `portal/app.js` (`selectObject`, `peopleKey`, `rampOf`), `portal/compositor.js` (`matched`) |
| **Composite** | out = (1 − *w*)·F + *w*·[P + (1 − *a*)(R − Q)·S]. F is the frame, R the world, *a* the person mask, P the person in the world's colours, Q the empty scene in the world's colours, S the shadow. Where *w* = 0 the output is the camera pixel. | Ours, from the matting equation | `portal/compositor.js` |
| **Layers** | The same shader draws each term of the composite as its own tile. | Ours | `portal/compositor.js` |
| **Crossing effects** | A crossing is a person whose feet move into a world, from the filmed scene or from another world (once the new one holds for two analysed frames, since the edge between masks jitters). Then a short RGB-split burst plays on that person only, two rings spread over the floor of the world they entered from their feet (an ellipse squashed onto the ground, drawn behind people), and the timeline marks the moment. The first crossing after a scene opens plays at a third of the speed. When a mask gets another world (a second click, the gallery, undo), the new world rolls in over the old from the far end of the scene to the near, along the depth map (the kiosk's world-change wave, on that mask alone). People who step into a painted world take its colours (the gradient map of **The people**) with a thin ink outline, so they stay visible on busy AI textures. | Ours | `portal/app.js` (`onCrossing`, `rippleAt`), `portal/compositor.js` |
| **Export** | The clip's file is decoded once, frame by frame in order. Each frame: find the people, draw, encode; between frames the page stays responsive. Nothing runs in real time, so no frame is dropped on a slow machine. The browser's own decoder and encoder (WebCodecs) write H.264 MP4 (VP9 WebM if H.264 is missing). The editor's video opens with a 1.2-s wipe from the filmed scene to the result; *Before & after* stacks the filmed clip over the result in a phone-shaped frame; *Crossing clip* is that, from 2 s before the first crossing to 4 s after. | Built on Mediabunny and WebCodecs | `portal/export.js` |

## What we build on

| Piece | Built on (code, model or idea) |
|---|---|
| The empty scene | The per-pixel median, a classic background model |
| The worlds | Stable Diffusion 1.5, ControlNet, LCM; Depth Anything V2 |
| Real people over a restyled scene | Microsoft Teams "Decorate your background" (2024); FXjutsu "Toon World" (2026) |
| Painting regions | Interactive Digital Photomontage (2004); Cliplets (2012); LociArt (2026) |
| Click to select an object | Mask2Former (2022) trained on ADE20K; click-to-select is common in editors (Segment Anything) |
| Painting under the people | The yellow first-down line in football broadcasts (1998) |

## Limits

- The camera must not move. Swaying trees, water, and anyone standing still for most of the clip end up in the empty scene.
- Stable Diffusion 1.5 is the largest model that runs on a CPU. It sometimes invents changes, and some styles barely work.
- The real side of the frame is the camera's own pixels. On the world side, people are tinted, not relit.
