# The World Between — basketball diffusion prototype

A local, reproducible test of whether denoising a mixture of photographic and illustrated states can create an intermediate visual material. The final composition keeps the left side real and the right side illustrated, joined by a broad generated middle region. The middle is synthesized by the diffusion model, with gradual material change across the scene.

## Start here

- `outputs/basketball-generated-bridge.mp4`: primary half-real / half-illustrated video.
- `outputs/basketball-method-comparison.mp4`: synchronized crossfade versus generated-bridge comparison.
- `outputs/sampler-ablation.jpg`: original, illustrated endpoint, pixel crossfade, latent average without denoising, generated global midpoint, and spatial bridge.
- `outputs/material-detail-comparison.jpg`: enlarged matched crop for material inspection.
- `outputs/generated-style-progression.jpg`: actual sampler results at numerical style weights 0, 0.25, 0.50, 0.75, and 1.
- `outputs/basketball-crossfade-baseline.mp4`: ordinary spatial pixel crossfade with the same source and illustrated outer region.
- `outputs/basketball-illustrated.mp4`: illustrated endpoint sequence.
- `assets/source-clip.mp4`: selected original basketball action.

The source is a 3.2-second continuous competitive basketball possession from [Samar Layek's Pexels clip](https://www.pexels.com/video/intense-outdoor-basketball-game-in-action-34941488/). Original download is 3840×2160 at 60 fps; the selected source is 1280×720 at 30 fps. The source contains no audio. Exact source metadata and [license](https://www.pexels.com/license/) link are in `source.json`.

## Actual model and compute

This implementation runs pretrained **Stable Diffusion 1.5** plus **ControlNet Canny and Tile** through a custom Diffusers/PyTorch sampler on Apple MPS. It does not train a new foundation model, use Seedance, or invoke a hosted image-generation API for the midpoint. `models.json` pins repository revisions and records local cached weight paths. Model licenses are the respective CreativeML Open RAIL / Open RAIL licenses listed on their model cards:

- [Stable Diffusion 1.5 model card](https://huggingface.co/stable-diffusion-v1-5/stable-diffusion-v1-5)
- [ControlNet Canny model card](https://huggingface.co/lllyasviel/control_v11p_sd15_canny)
- [ControlNet Tile model card](https://huggingface.co/lllyasviel/control_v11f1e_sd15_tile)

The native diffusion resolution is **768×432**. Presentation videos are resized to **1280×720**. Resizing is not native 720p model generation. The VAE runs in float32 and denoising networks in float16. Each style branch runs sequentially to reduce peak memory. Model downloads use anonymous public access; no API key or paid inference is required.

## What “half of each” means

Let A be the real frame and B its illustrated endpoint. B is generated from A with the same model, source-image edge control, and the illustrated text condition. It is not an unrelated reference scene.

Encode both images with the VAE:

```
z_A = E(A)
z_B = E(B)
```

At the same diffusion timestep, use **one shared noise tensor**:

```
q_A = a_t * z_A + s_t * noise
q_B = a_t * z_B + s_t * noise
z_t = (1 - weight) * q_A + weight * q_B
```

For the global middle, `weight = 0.5`. This preserves the noise term. For independent unit-Gaussian noises, the variance of `(1-w)*noise_A + w*noise_B` is `(1-w)^2+w^2`, which is 0.5 at the midpoint. Shared noise keeps that variance at 1. This removes a noise-level confound; it does not guarantee that the mixed clean latent lies on a natural-image or style manifold. The tensor files `benchmarks/middle-state-audit.pt` and `benchmarks/spatial-state-audit.pt` save the actual clean latents, shared noise, both noised states, initial mixed state, coefficient, and timestep.

Denoise the mixed state using both style predictions on the **same current state**:

```
eps_real = UNet(z_t, t, real_condition, common_geometry_residuals)
eps_ink  = UNet(z_t, t, ink_condition,  common_geometry_residuals)
eps = eps_uncond + guidance * (
    (1 - weight) * (eps_real - eps_uncond)
    + weight * (eps_ink - eps_uncond)
)
z_previous = DDIM.step(eps, t, z_t)
```

Canny and Tile ControlNet residuals are computed from a shared content prompt, source edges, and lightly blurred source RGB. Their residuals are combined, then reused across all style branches. Canny scale is 1.05 and Tile scale is 0.70. Tile guidance was added because edge-only endpoint generation could shift overlapping players and cause doubled figures when latents were mixed. This is a deliberate experimental choice to hold geometry conditioning constant while changing style predictions. It differs from running three complete, independently conditioned ControlNet pipelines.

The style coefficient is independent of diffusion time. The 32-step DDIM base schedule starts at configured noise strengths: 0.72 for the endpoint (23 actual denoising steps) and 0.52 for the middle (16 steps). Noise strength 0.52 does not mean 52% illustrated style.

Three independent variables matter: video time selects the actual sports frame; diffusion time selects denoising/noise level; style weight selects real-versus-illustrated guidance. Optical flow transports appearance between video times and is separate from generative flow matching.

## Spatial intermediate world

The style coefficient is zero for the left 35% of the frame, increases with smoothstep across the middle 30%, and is one for the right 35%. The coefficient is resized to latent resolution, so each latent location mixes its two states and noise predictions during denoising. The exact spatial coefficient map is saved in the audit.

At every step, positions with coefficient zero are pinned to the source's corresponding shared-noise trajectory; positions with coefficient one are pinned to B's corresponding trajectory. After decoding, exact source pixels replace the pure-real region and endpoint pixels replace the pure-illustrated region. Narrow smooth feathers at the edges join the synthesized middle to those exact outer regions. The main middle region remains the actual model output, not a pixel crossfade.

This constrains the comparison: the generated-bridge and crossfade videos have identical real and illustrated outer regions before final H.264 encoding. Only the middle material differs. The source court lines and player poses provide continuity across the two worlds. Distant upper-background edges are released from ControlNet except around the actual hoop, allowing an illustrated arena background to develop.

## Video and temporal consistency

The native sampler runs on **17 anchor frames** across the 96-frame, 3.2-second clip. This is approximately five diffusion anchors per second, including the final frame. Remaining frames are transported from nearby anchors using bidirectional dense optical flow measured on the original footage. These in-between frames are **not independently generated by a video diffusion model**.

Forward/backward flow consistency, image bounds, and source photometric differences provide occlusion confidence. A 15% confidence-weighted previous-frame blend stabilizes generated anchor textures. All assembled frames copy the current source's pure-real region exactly and use the same illustrated outer region in both comparison methods. Source movement therefore continues at 30 fps while expensive generation occurs only at anchors.

## Baselines, checks, and limits

- Pixel-level 50/50 crossfade.
- Decoded 50/50 clean-latent average without denoising.
- Generated global midpoint using shared-noise state mixing and style-prediction mixing.
- Spatial generated bridge with original/endpoint boundary constraints.
- Unit checks for shared-noise arithmetic, classifier-free guidance mixing, the spatial ramp, warp direction, and outer-region preservation.
- Actual saved tensor audit and output-image measurements in `benchmarks/sampler-validation.json`.
- Per-frame real-region and common-endpoint preservation checks in `outputs/video-manifest.json`.
- Full export decode, frame count, timing, and contact-sheet inspection in final verification artifacts.

A 0.5 coefficient is a numerical instruction, **not proof of a perceptually exact halfway texture**. The model may favor one style. Neither output differences nor simple edge-overlap measurements prove that the generated image is better than crossfade. This is an experimental prototype, not a validated new diffusion method.

Small faces, fingers, overlapping limbs, jersey details, and the fast ball can change. Source edge conditioning reduces geometric drift without guaranteeing exact anatomy. Optical-flow transport can stretch textures around occlusions or fast movements. The illustrated background can fluctuate. No claim is made that source athletic mechanics are perfectly preserved in generated regions.

[Composable Diffusion](https://arxiv.org/abs/2206.01714) provides prior work on combining conditional diffusion predictions. [AID](https://arxiv.org/abs/2403.17924) and [DiffMorpher](https://arxiv.org/abs/2312.07409) are relevant prior work on diffusion interpolation. This prototype implements its own simpler state-and-prediction mixture; it is not an implementation of those papers. An analogous flow-model experiment would mix velocities, but this completed implementation uses diffusion noise predictions and DDIM.

## Reproduce

From the CS180 repository root:

```sh
uv venv ping-pong-final/basketball-diffusion/.venv --python 3.11
uv pip install --python ping-pong-final/basketball-diffusion/.venv/bin/python \
  -r ping-pong-final/basketball-diffusion/requirements-lock.txt

ping-pong-final/basketball-diffusion/.venv/bin/python \
  ping-pong-final/basketball-diffusion/prepare_source.py

HF_HUB_DISABLE_XET=1 ping-pong-final/basketball-diffusion/.venv/bin/python \
  ping-pong-final/basketball-diffusion/prepare_models.py

ping-pong-final/basketball-diffusion/.venv/bin/python -m pytest -q \
  ping-pong-final/basketball-diffusion/test_sampler.py \
  ping-pong-final/basketball-diffusion/test_video.py

PYTORCH_ENABLE_MPS_FALLBACK=1 ping-pong-final/basketball-diffusion/.venv/bin/python \
  ping-pong-final/basketball-diffusion/benchmark.py

PYTORCH_ENABLE_MPS_FALLBACK=1 ping-pong-final/basketball-diffusion/.venv/bin/python \
  ping-pong-final/basketball-diffusion/render_video.py

ping-pong-final/basketball-diffusion/.venv/bin/python \
  ping-pong-final/basketball-diffusion/make_report.py

# Optional full style-weight sweep (same sampler, not image opacity):
PYTORCH_ENABLE_MPS_FALLBACK=1 ping-pong-final/basketball-diffusion/.venv/bin/python \
  ping-pong-final/basketball-diffusion/render_style_grid.py

ping-pong-final/basketball-diffusion/.venv/bin/python \
  ping-pong-final/basketball-diffusion/verify_exports.py
```

The video script resumes completed anchors from a cache identified by configuration and sampler-source hash. It records the active cache in `outputs/active-run.json`. The cache signature also includes model revisions and the source-clip hash. Use `render_video.py --assemble-only` to repeat composition and encoding without rerunning diffusion, provided the configuration and sampler source remain unchanged.

The exact source crop, source attribution, prompts, model revisions, configuration, dependency versions, runtime logs, and state audits remain local in this project. This is a single-seed proof of concept, not a statistical evaluation across many clips or seeds. No publishing or repository commit is performed.

Comparison labels use macOS Arial Bold. On another operating system, replace the font path in report/presentation scripts. `run_all.sh` runs the full local workflow; `package.py` builds the portable code/results archive without model weights or the Python environment.

## Measured results from this run

- Four exports: each 96 frames, 30 fps, 3.2 seconds, 1280×720; full decoding passed.
- All 96 frames preserve the original pure-real region exactly before encoding; the generated and crossfade comparisons share the same illustrated outer region.
- After H.264 encoding, mean real-region difference from the decoded source is 2.18/255 per channel; mean common-illustrated-region difference between methods is 2.32/255. These small differences include compression effects.
- Generated versus crossfade middle-region difference is 22.27/255 on average. This establishes a different output, not superior perceptual quality.
- Source-flow-warp appearance residual over tested motion-consistent transition regions changed from 28.36 for raw anchors to 24.71 after stabilization. This is a limited temporal proxy.
- Saved global-midpoint state equals the stored literal weighted noised-state sum with maximum error 0.0. Algebraically equivalent noise-on-clean-mixture calculation differs by up to 0.00195312 due to float16 rounding.
- Final 17-anchor generation took 36.7 minutes of recorded wall time, including scheduling and image-file work. Setup, benchmark iterations, and packaging are additional.
- Six focused arithmetic, warp, and preservation tests passed. Two actual video-anchor tensor audits passed as well.

The displayed frames were visually inspected. Remaining limitations include small-face/limb changes, occasional ghosting, texture drift, and flow artifacts. The material bridge is a genuine sampler-level result; numerical 50/50 mixing does not establish a perceptually exact midpoint.
