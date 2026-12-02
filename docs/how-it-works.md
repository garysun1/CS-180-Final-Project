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
| **Worlds** | Stable Diffusion 1.5 redraws the empty scene, starting from a colour-filtered copy of it. Two ControlNets hold the geometry in place: depth (Depth Anything V2) and edges. LCM needs only 8 steps, so one world takes 1–2 min on a CPU, once per world. | Built on Stable Diffusion 1.5, ControlNet, LCM and Depth Anything V2 | `crossover/generate.py`, `depth.py`, `styles.py` |
| **People** | A pixel is a person if its colour differs enough from the empty scene. Brightness counts less, so shadows stay out of the mask. Small specks are removed and bodies filled in. | Built on background subtraction; the kiosk adds MediaPipe's selfie segmenter | `portal/app.js` (`combineMasks`) |
| **People's light** | A smooth grid of colour transforms is fitted from the empty scene to the world (robust least squares) and applied to people, so a lamp's warm pool tints whoever walks under it. | Ours: a simple form of colour matching (harmonisation) | `crossover/colormap.py`, baked into each scene |
| **Shadows** | Near people, the frame is darker than the empty scene by some ratio. The world is darkened by the same ratio, so shadows carry over in the world's colours. | Built on shadow compositing (Chuang et al., 2003) | `portal/compositor.js` |
| **Masks** | Each rule gives a weight *w* between 0 (real) and 1 (world) per pixel. **Paint:** one grey image per mask, painted by hand (the editor: each mask has its own world, Cut or Morph, and edge width; the kiosk: one mask per world). A stroke paints its world in and erases the others there, so the newest paint wins. Each painted world is drawn as one more pass, blended over the last by its mask. **Line:** which side of the line. **Portal:** inside an ellipse on the ground. **Lens:** inside a circle. **Whole:** everywhere. | Ours: a mask per world. Painting regions builds on Photomontage and Cliplets | `portal/paint.js`, `portal/app.js` (`ruleWeight`), `portal/compositor.js` |
| **Crossing** | People are grouped into blobs. Each person takes the mask value under their feet, so they change world all at once (Paint, Portal and Depth; Line and Lens cut through people). | Ours | `portal/app.js` (`analysePeople`, `personRule`) |
| **Composite** | out = (1 − *w*)·F + *w*·[P + (1 − *a*)(R − Q)·S]. F is the frame, R the world, *a* the person mask, P the person in the world's colours, Q the empty scene in the world's colours, S the shadow. Where *w* = 0 the output is the camera pixel. | Ours, from the matting equation | `portal/compositor.js` |
| **Layers** | The same shader draws each term of the composite as its own tile. | Ours | `portal/compositor.js` |
| **Objects** | Before editing, the editor reads the whole clip once (the Prepare pass): the empty scene from 40 frames spread over it, then each frame's moving pixels, grouped into blobs. Each blob is followed from frame to frame by predicting where it goes (a constant-velocity Kalman filter) and matching predictions to blobs (Hungarian assignment on box overlap); two objects that touch are split along their predicted boxes, and an object hidden for up to 0.5 s keeps its id. A detector names each object (Car 1, Person 2) from its clearest frame. Each object then keeps the **Default** (it crosses into each world it enters, judged at its base or middle), stays **Real**, or carries its **Own world**. Preview and Export read the same stored objects, and the pass is cached in the browser. | Built on SORT (Bewley et al., 2016) and MediaPipe's EfficientDet-Lite0 detector | `portal/objects.js`, `portal/app.js` (`analysePeople`, `objectRule`), `portal/editor.js` |
| **Depth** | A farness map (0 near, 1 far) of the empty scene, from Depth Anything V2 Small: offline for the recorded scenes, in the browser for your own video (ONNX Runtime Web on WebGPU, else WebAssembly; about 27–50 MB downloaded once and kept). Its disparity is scaled between its 2nd and 98th percentiles, as offline. It drives the Depth shape (a mask where the scene is at least as far as the point clicked), the Depth rule and the world-change wave. Depth shapes painted before your video's map arrives are redrawn with it. | Built on Depth Anything V2 (Yang et al., 2024) | `crossover/depth.py`, `portal/depth.js`, `portal/depth_worker.js` |
| **Your videos, remembered** | The video is not stored. An id from its bytes (SHA-256 of its size and first and last megabyte) keys its masks and object settings (localStorage) and its empty scene, objects and depth (IndexedDB), so opening the same file again, even renamed, restores everything without the wait. Recent videos lists the last 8 with a thumbnail; picking one asks for the file. | Ours | `portal/uploads.js`, `portal/editor.js`, `portal/objects.js` (`savePass`) |
| **Crossing glitch** | When someone's feet cross into the world, a short RGB-split burst plays on that person only. | Ours | `portal/app.js` (`onCrossing`) |
| **Export** | The clip's file is decoded once, frame by frame in order. Each frame: find the people, draw, encode; between frames the page stays responsive. Nothing runs in real time, so no frame is dropped on a slow machine. The browser's own decoder and encoder (WebCodecs) write H.264 MP4 (VP9 WebM if H.264 is missing). | Built on Mediabunny and WebCodecs | `portal/export.js` |

## What we build on

| Piece | Built on (code, model or idea) |
|---|---|
| The empty scene | The per-pixel median, a classic background model |
| The worlds | Stable Diffusion 1.5, ControlNet, LCM; Depth Anything V2 |
| Real people over a restyled scene | Microsoft Teams "Decorate your background" (2024); FXjutsu "Toon World" (2026) |
| Painting regions | Interactive Digital Photomontage (2004); Cliplets (2012); LociArt (2026) |
| Following objects | SORT: Kalman prediction and Hungarian matching (Bewley et al., 2016); EfficientDet-Lite0 via MediaPipe for names |
| Painting under the people | The yellow first-down line in football broadcasts (1998) |

## Limits

- Objects that are already touching when they appear stay one object until they part. A coarse mask can leave a faint halo around a Real object inside a painted world. The Prepare pass takes about a minute for a 20 s clip on a slow machine (once; it is cached).
- The camera must not move. Swaying trees, water, and anyone standing still for most of the clip end up in the empty scene.
- Stable Diffusion 1.5 is the largest model that runs on a CPU. It sometimes invents changes, and some styles barely work.
- The real side of the frame is the camera's own pixels. On the world side, people are tinted, not relit.
