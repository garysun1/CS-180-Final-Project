# Kevin's sports-video experiments

Half-real, half-imaginary edits of sports footage. Code, write-ups, and preview frames are here; videos, the source clip, and model weights are left out to keep the repo small.

| Folder | What it is | Start with |
|---|---|---|
| `ping-pong-worlds/` | Net as the split line. Right side is a generated world plate; the right player is repainted as a character (person segmentation + optical flow, no pose). | `preview-character-world-1.jpg` |
| `ping-pong-final/` | Split-screen reel: pixel art, oil paint, comic on the right half (procedural filters). | `style-comparison.jpg` |
| `ping-pong-final/sky-arena/` | Right player becomes a block avatar driven by MediaPipe pose landmarks, in a sky world, with a faceted seam. | `hybrid-preview-162.jpg` |
| `ping-pong-final/basketball-diffusion/` | Diffusion-generated middle band between real and illustrated halves. | `outputs/sampler-ablation.jpg` |
| `ping-pong-final/paint-surf/` | Style tests on a high-action surf clip. | `README.md` |

## Not in the repo

- Source video `IMG_8757.MOV` (810 MB). Scripts expect it one level above these folders.
- `person-segmentation.onnx` (PPHumanSeg, see `ping-pong-worlds/person-model-readme.md`) and `pose_landmarker_full.task` (MediaPipe Pose Landmarker full).
- Rendered `.mp4` outputs. Ask Kevin for the files.
