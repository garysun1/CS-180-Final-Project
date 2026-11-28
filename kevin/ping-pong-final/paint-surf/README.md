# Pigment Tide — generated intermediate material experiment

## Test footage

`surf-action-test.mp4` is an eight-second continuous surf-action shot, trimmed from 00:00.500–00:08.500 of [ROMAN ODINTSOV's Pexels footage](https://www.pexels.com/video/surfer-riding-a-wave-4929633/). It contains moving spray, changing body poses, board turns, and deforming wave surfaces. The downloaded source is 4096×2160 at approximately 29.97 fps; the test crop is 1280×720. The source has no audio. Attribution and exact download URL are in `source.json`; see the [Pexels license](https://www.pexels.com/license/).

## Proposed world

A living oil-paint ocean: waves made of cobalt/teal pigment ribbons, ivory and champagne-gold impasto foam, and a painted athlete with the recorded pose and clothing. The bridge material is wet ocean water carrying suspended pigment and emerging paint ridges. This follows water's existing flow instead of introducing crystal facets.

## Recursive synthesis

All style references describe the same frame, taken at source time 00:03.100. This separates changing material from changing pose/composition.

1. A: real source frame.
2. B: fully painted version of A, generated with the built-in image_gen tool.
3. M: a new, coherent hybrid material generated from equal perceptual influence of A and B.
4. Q1: generated midpoint of A and M.
5. Q3: generated midpoint of M and B.

These become five conceptual anchors: real, approximately quarter-painted, approximately half-painted, approximately three-quarter-painted, and fully painted. Each intermediate is synthesized as one material across the whole frame, not an opacity blend or a split-screen. Two complete image references provide more context than cropping away half of each endpoint.

The percentages are art-direction targets, not measured proportions or guaranteed mathematical midpoints. A generator can favor one endpoint, alter geometry, or drift during recursive synthesis. The references must be visually checked for stable pose, coherent water/paint material, and monotonic style progression. No claim of latent-space interpolation is made.

This turn tests the generated material family on a reference frame and prepares the high-action clip. Still-frame success does not establish temporal consistency across fast sports motion.

## Technical extension

For video, preserve source motion and make the style weight vary smoothly across space: original on the left, generated hybrid material around the seam, and painted scene on the right. Generated reference textures must be applied to new poses, with optical-flow guidance and occlusion handling to limit flicker and stale texture. A single frozen generated frame cannot faithfully replace an entire moving surfing sequence.

For a quantitative style parameter, compare generative anchors with a neural feature interpolation baseline. [Huang and Belongie's AdaIN paper](https://openaccess.thecvf.com/content_iccv_2017/html/Huang_Arbitrary_Style_Transfer_ICCV_2017_paper.html) supports style interpolation and spatial controls. It does not guarantee that an image generator's prompted midpoint is perceptually halfway between two images.

All generation prompts are saved in `generation-prompts.json`. Generated project assets are copied into `assets/`; original generated files remain in the tool's storage. Existing ping-pong experiments are unchanged.
