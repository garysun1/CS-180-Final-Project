"""The objects in an empty scene: a segmentation, run once per scene.

A model labels every pixel of the empty scene with what it is (sky, building, road, grass, car), and the
page selects everything with one label in one click: the sky, all the grass, the parked cars. People
walking through are not in the empty scene; the page selects them as one group by their moving shapes.

Two clean-ups make the regions follow the scene rather than the model's noise: a piece of a label smaller
than MIN_AREA of the frame takes its surroundings' label, and every pixel then takes the most common label
within a few pixels (a majority filter), which smooths the outlines.

    python -m crossover.objects out/clips/vtest/clean_bg.png out/clips/vtest
    -> out/clips/vtest/objects.png (ids, 8-bit) and objects.json ({"1": "sky", ...})
"""
from __future__ import annotations

import argparse
import json
import os

import cv2
import numpy as np

# Mask2Former (Swin-L) trained on ADE20K, 150 kinds of things in scenes; it was the cleanest of four models
# tried on the three scenes (Swin-T and Swin-L on COCO, OneFormer on ADE20K)
MODEL = "facebook/mask2former-swin-large-ade-panoptic"
MIN_AREA = 0.002            # pieces smaller than this share of the frame take their surroundings' label


PLAIN = {"trade name": "shop sign", "signboard": "sign", "pot": "planter", "earth": "ground", "windowpane": "window",
         "streetlight": "street lamp", "plaything": "toy", "ashcan": "bin"}


def clean_name(label: str) -> str:
    """A class name in plain words: its first synonym ('windowpane, window'), COCO's suffixes dropped
    ('sky-other-merged'), a few ADE20K names said the usual way ('trade name' -> 'shop sign')."""
    label = label.split(",")[0].strip()
    for suffix in ("-other-merged", "-merged", "-other", "-stuff"):
        label = label.replace(suffix, "")
    label = label.replace("-", " ")
    return PLAIN.get(label, label)


def tidy(cls: np.ndarray, min_area: float = MIN_AREA, radius: int = 4) -> np.ndarray:
    """Clean a label map (0: unlabelled): pieces smaller than min_area of the frame and unlabelled pixels
    take the nearest other label, then a majority filter over a (2 radius + 1)^2 window."""
    from scipy import ndimage

    cls = cls.copy()
    for k in np.unique(cls):
        if not k:
            continue
        pieces, n = ndimage.label(cls == k)
        sizes = np.bincount(pieces.ravel())
        small = np.nonzero(sizes < min_area * cls.size)[0]
        cls[np.isin(pieces, small[small > 0])] = 0
    if (cls == 0).any() and (cls > 0).any():
        idx = ndimage.distance_transform_edt(cls == 0, return_distances=False, return_indices=True)
        cls = cls[tuple(idx)]
    labels = np.unique(cls)
    votes = np.stack([cv2.blur((cls == k).astype(np.float32), (2 * radius + 1, 2 * radius + 1)) for k in labels])
    return labels[votes.argmax(0)]


def segment(img_bgr: np.ndarray, model_name: str = MODEL) -> tuple[np.ndarray, dict[int, str]]:
    """(ids H x W uint8, {id: name}) for an empty scene."""
    import torch
    from PIL import Image
    from transformers import AutoImageProcessor, Mask2FormerForUniversalSegmentation

    proc = AutoImageProcessor.from_pretrained(model_name)
    model = Mask2FormerForUniversalSegmentation.from_pretrained(model_name).eval()
    h, w = img_bgr.shape[:2]
    inputs = proc(images=Image.fromarray(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)), return_tensors="pt")
    with torch.no_grad():
        out = model(**inputs)
    res = proc.post_process_panoptic_segmentation(out, target_sizes=[(h, w)], threshold=0.5, label_ids_to_fuse=set())[0]
    seg = res["segmentation"].numpy().astype(np.int32)                     # segment index, -1: nothing
    names = [""] + sorted({clean_name(model.config.id2label[x["label_id"]]) for x in res["segments_info"]})
    cls = np.zeros(seg.shape, np.int32)                                     # one label per kind of thing
    for x in res["segments_info"]:
        cls[seg == x["id"]] = names.index(clean_name(model.config.id2label[x["label_id"]]))
    cls = tidy(cls, radius=max(2, round(4 * w / 768)))
    kinds, area = np.unique(cls, return_counts=True)
    ids = np.zeros(cls.shape, np.uint8)
    named = {}
    for n, k in enumerate(kinds[np.argsort(-area)], 1):                     # numbered by area, largest first
        ids[cls == k] = n
        named[n] = names[k] or "area"
    return ids, named


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("plate", help="the empty scene (clean_bg.png)")
    ap.add_argument("out_dir")
    a = ap.parse_args(argv)
    img = cv2.imread(a.plate)
    ids, names = segment(img)
    os.makedirs(a.out_dir, exist_ok=True)
    cv2.imwrite(os.path.join(a.out_dir, "objects.png"), ids)
    with open(os.path.join(a.out_dir, "objects.json"), "w") as f:
        json.dump({str(k): v for k, v in names.items()}, f, indent=1)
    print(f"{len(names)} objects: " + ", ".join(f"{k} {v}" for k, v in names.items()))


if __name__ == "__main__":
    main()
