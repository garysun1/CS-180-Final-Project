"""Bake shared full-scene AdaIN intermediates for the Worlds editor."""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

from PIL import Image, ImageOps
import numpy as np
import torch
from torch import nn

ROOT = Path(__file__).resolve().parents[1]


def conv(inputs, outputs, *, relu=True):
    layers = [nn.ReflectionPad2d(1), nn.Conv2d(inputs, outputs, 3)]
    return [*layers, nn.ReLU()] if relu else layers


def load_models(directory, device):
    def pool():
        return nn.MaxPool2d(2, 2, ceil_mode=True)

    def upsample():
        return nn.Upsample(scale_factor=2, mode="nearest")

    encoder = nn.Sequential(
        nn.Conv2d(3, 3, 1), *conv(3, 64), *conv(64, 64), pool(),
        *conv(64, 128), *conv(128, 128), pool(),
        *conv(128, 256), *conv(256, 256), *conv(256, 256), *conv(256, 256),
        pool(), *conv(256, 512),
    )
    decoder = nn.Sequential(
        *conv(512, 256), upsample(), *conv(256, 256), *conv(256, 256),
        *conv(256, 256), *conv(256, 128), upsample(),
        *conv(128, 128), *conv(128, 64), upsample(), *conv(64, 64),
        *conv(64, 3, relu=False),
    )
    weights = torch.load(directory / "vgg_normalised.pth", map_location="cpu", weights_only=True)
    encoder.load_state_dict({name: weights[name] for name in encoder.state_dict()})
    decoder.load_state_dict(torch.load(directory / "decoder.pth", map_location="cpu", weights_only=True))
    return encoder.eval().to(device), decoder.eval().to(device)


def as_tensor(image, device):
    rgb = np.array(image, dtype=np.float32) / 255
    return torch.from_numpy(rgb).permute(2, 0, 1).unsqueeze(0).to(device)


def stats(features):
    variance, mean = torch.var_mean(features, dim=(2, 3), correction=0, keepdim=True)
    return mean, (variance + 1e-5).sqrt()


def read_rgb(path):
    with Image.open(path) as image:
        return ImageOps.exif_transpose(image).convert("RGB")


def write_preview_atlas(atlas, output, columns, rows, samples):
    """Downsample each tile separately so its edges cannot bleed into neighbouring frames."""
    width, height = atlas.width // columns, atlas.height // rows
    scale = min(1, 128 / max(width, height))
    thumb_width, thumb_height = max(1, round(width * scale)), max(1, round(height * scale))
    preview = Image.new("RGB", (thumb_width * columns, thumb_height * rows))
    for index in range(samples):
        column, row = index % columns, index // columns
        x, y = column * width, row * height
        tile = atlas.crop((x, y, x + width, y + height))
        tile = tile.resize((thumb_width, thumb_height), Image.Resampling.LANCZOS)
        preview.paste(tile, (column * thumb_width, row * thumb_height))
    output.parent.mkdir(parents=True, exist_ok=True)
    preview.save(output, "WEBP", quality=70, method=4)


def add_preview(atlas, hosted, entry):
    source = Path(entry["src"])
    preview = source.parent / "previews" / source.name
    write_preview_atlas(atlas, hosted / preview, entry["columns"], entry["rows"], entry["samples"])
    entry["preview"] = preview.as_posix()


def write_catalog(path, catalog):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(catalog, indent=2) + "\n")
    temporary.replace(path)


def refresh_previews(hosted):
    """Build gallery previews from existing atlases without running AdaIN."""
    path = hosted / "media" / "adain" / "catalog.json"
    catalog = json.loads(path.read_text())
    for styles in catalog.values():
        for entry in styles.values():
            with Image.open(hosted / entry["src"]) as atlas:
                add_preview(atlas, hosted, entry)
    write_catalog(path, catalog)


def bake_atlas(scene, names, hosted, out, encoder, decoder, references, args):
    plate = read_rgb(hosted / scene["plate"])
    scale = args.size / max(plate.size)
    width, height = (max(8, round(length * scale / 8) * 8) for length in plate.size)
    plate = plate.resize((width, height), Image.Resampling.LANCZOS)
    pixels = as_tensor(plate, args.device)
    features = encoder(pixels)
    mean, std = stats(features)
    normalized = (features - mean) / std
    detail = pixels - decoder(features).clamp(0, 1)
    columns = math.ceil(math.sqrt(args.samples * height / width))
    rows = math.ceil(args.samples / columns)
    scene_id = scene["id"]
    styles = {}
    for style_id in names:
        style, target_mean, target_std = references[style_id]
        label = style['label']
        target = normalized * target_std + target_mean
        atlas = Image.new("RGB", (width * columns, height * rows))
        atlas.paste(plate, (0, 0))
        for first in range(1, args.samples, args.batch):
            last = min(first + args.batch, args.samples)
            weights = torch.arange(first, last, device=args.device, dtype=features.dtype)
            weights = weights[:, None, None, None] / (args.samples - 1)
            frames = (decoder(features.lerp(target, weights)) + detail * (1 - weights)).clamp(0, 1)
            frames = (frames.permute(0, 2, 3, 1) * 255).round().byte().cpu().numpy()
            for index, frame in enumerate(frames, first):
                atlas.paste(Image.fromarray(frame), (index % columns * width, index // columns * height))
        print(f"{scene_id}: {label}", flush=True)
        filename = f"{scene_id}-{style_id}.webp"
        atlas.save(out / filename, "WEBP", quality=args.quality, method=4)
        entry = {"label": label, "src": f"media/adain/{filename}", "samples": args.samples,
                 "columns": columns, "rows": rows}
        if "credit" in style:
            entry["credit"] = style["credit"]
        add_preview(atlas, hosted, entry)
        styles[style_id] = entry
    return styles


@torch.inference_mode()
def bake(args):
    torch.set_num_threads(args.threads)
    hosted = args.hosted.resolve()
    scenes = json.loads((hosted / "scenes.json").read_text())
    styles = json.loads(args.styles.read_text())
    selected = set(args.scene or [scene["id"] for scene in scenes])
    unknown = selected - {scene["id"] for scene in scenes}
    if unknown:
        raise ValueError(f"Unknown scene IDs: {', '.join(sorted(unknown))}")
    requested = args.style or list(styles)
    missing = set(requested) - styles.keys()
    if missing:
        raise ValueError(f"Unknown style IDs: {', '.join(sorted(missing))}")

    encoder, decoder = load_models(args.models, args.device)
    references = {}
    for style_id in requested:
        style = styles[style_id]
        image = read_rgb(ROOT / style["reference"])
        image = ImageOps.fit(image, (320, 320), Image.Resampling.LANCZOS)
        references[style_id] = (style, *stats(encoder(as_tensor(image, args.device))))

    out = hosted / "media" / "adain"
    out.mkdir(parents=True, exist_ok=True)
    path = out / "catalog.json"
    catalog = json.loads(path.read_text()) if path.exists() else {}
    for scene in scenes:
        if scene["id"] not in selected:
            continue
        rendered = bake_atlas(scene, requested, hosted, out, encoder, decoder, references, args)
        catalog.setdefault(scene["id"], {}).update(rendered)
        write_catalog(path, catalog)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hosted", type=Path, default=ROOT / "portal" / "hosted")
    parser.add_argument("--models", type=Path, default=ROOT / "models")
    parser.add_argument("--styles", type=Path, default=ROOT / "styles" / "adain" / "styles.json")
    parser.add_argument("--previews-only", action="store_true", help="Refresh the gallery from the baked atlases.")
    parser.add_argument("--scene", action="append", help="Bake one scene. Repeat for more scenes.")
    parser.add_argument("--style", action="append", help="Bake one style. Repeat for more styles.")
    parser.add_argument("--samples", type=int, default=16, help="Samples per transition, including both ends.")
    parser.add_argument("--size", type=int, default=512, help="Longest image edge, rounded to a multiple of eight.")
    parser.add_argument("--quality", type=int, default=79, help="WebP quality.")
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--batch", type=int, default=4)
    args = parser.parse_args()
    if not 2 <= args.samples <= 100 or args.size < 64 or min(args.threads, args.batch) < 1:
        parser.error("Use 2–100 samples, size at least 64, and positive thread and batch counts.")
    if not 1 <= args.quality <= 100:
        parser.error("WebP quality must be between 1 and 100.")
    try:
        if args.previews_only:
            refresh_previews(args.hosted.resolve())
        else:
            bake(args)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
