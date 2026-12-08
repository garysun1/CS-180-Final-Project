"""Render Worlds' four still styles with a local MFLUX Klein 4B checkpoint."""

import argparse
from pathlib import Path
from time import perf_counter

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
STYLES = {
    "impasto": "Thick impasto oil paint, broad irregular palette-knife scoops, raised knife edges with "
               "bright highlights and small shadows, bold warm and cool paint colors.",
    "watercolor": "Transparent watercolor washes on ivory cold-pressed paper, flowing pigment, "
                  "granulation, and darker pigment pooling at wash edges. Use clear blue and warm ochre washes.",
    "stained-glass": "Backlit stained glass in saturated jewel colors, clear angular glass panes, thick dark "
                     "lead seams along object outlines, light transmitted through the textured colored glass.",
    "halftone": "Bold vintage comic book print with black ink outlines, flat saturated cyan, yellow, "
                "magenta and deep navy, and clearly visible, regularly spaced Ben-Day halftone dots.",
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--impasto-reference", type=Path, required=True)
    parser.add_argument("--style", choices=STYLES, action="append")
    parser.add_argument("frames", type=Path, nargs="+", help="Reference frames, each in its own output directory")
    args = parser.parse_args()

    import mlx.core as mx
    from mflux.models.flux2.variants import Flux2KleinEdit

    model = Flux2KleinEdit(model_path=str(args.model))
    for frame in args.frames:
        with Image.open(frame) as image:
            width, height = image.size
        for style in args.style or STYLES:
            output = frame.with_name(f"{style}.png")
            if output.exists():
                continue
            reference = (args.impasto_reference if style == "impasto" else
                         ROOT / "styles" / "adain" / f"{style}.jpg")
            prompt = (
                "Repaint the entire first image as the same camera frame in the medium of image 2. "
                "Keep image 1's exact framing, perspective, object positions, silhouettes and pose. "
                "Trace the existing architectural edges and preserve the position of any reflection. "
                "Take paint or print techniques from image 2 while depicting the scene from image 1. "
                + STYLES[style]
            )
            started = perf_counter()
            result = model.generate_image(seed=42, prompt=prompt, width=width, height=height,
                                          num_inference_steps=4, image_paths=[frame, reference])
            mx.synchronize()
            temporary = output.with_suffix(".tmp")
            result.image.convert("RGB").save(temporary, format="PNG")
            temporary.replace(output)
            print(f"{output} ({perf_counter() - started:.1f} s)", flush=True)


if __name__ == "__main__":
    main()
