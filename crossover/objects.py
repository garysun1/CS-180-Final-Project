"""The objects in an empty scene: a panoptic segmentation, run once per scene.

Every pixel of the empty scene gets the id of the object it belongs to (the sky, a building, a tree, a
parked car), and every id a name. The page uses it to select an object with one click and give it a
world. People walking through are not in the empty scene; the page selects them by their blob instead.

The model is Mask2Former trained on COCO panoptic (133 classes, things and stuff), from Hugging Face.
Each label is split into its separate pieces (each lawn, each tree is its own object), small fragments
are merged into their neighbours, and unlabelled pixels take the nearest object's id, so every click
selects something.

    python -m crossover.objects out/clips/vtest/clean_bg.png out/clips/vtest
    -> out/clips/vtest/objects.png (ids, 8-bit) and objects.json ({"1": "sky", ...})
"""
from __future__ import annotations

import argparse
import json
import os

import cv2
import numpy as np

MODEL = "facebook/mask2former-swin-tiny-coco-panoptic"
MIN_AREA = 0.002            # fragments smaller than this share of the frame join a neighbour


def clean_name(label: str) -> str:
    """Class names without their dataset suffixes and synonyms: 'sky-other-merged' -> 'sky' (COCO),
    'windowpane, window' -> 'windowpane' (ADE20K)."""
    label = label.split(",")[0].strip()
    for suffix in ("-other-merged", "-merged", "-other", "-stuff"):
        label = label.replace(suffix, "")
    return label.replace("-", " ")


def tidy(seg: np.ndarray, min_area: float = MIN_AREA, most: int = 255) -> np.ndarray:
    """Split every label into its connected pieces, fold pieces below min_area (and beyond the `most`
    largest) into the surrounding objects, give every unlabelled pixel (0) the nearest object's id, and
    number the objects 1..N by size."""
    from scipy import ndimage

    n = seg.size
    pieces = np.zeros(seg.shape, np.int32)
    k = 0
    for i in np.unique(seg):
        if not i:
            continue
        cc, m = ndimage.label(seg == i)
        for j in range(1, m + 1):
            part = cc == j
            if part.sum() >= min_area * n:
                k += 1
                pieces[part] = k
    ids, counts = np.unique(pieces[pieces > 0], return_counts=True)
    for i in ids[np.argsort(-counts)][most:]:
        pieces[pieces == i] = 0
    seg = pieces
    if (seg == 0).any() and (seg > 0).any():
        idx = ndimage.distance_transform_edt(seg == 0, return_distances=False, return_indices=True)
        seg = seg[tuple(idx)]
    ids, counts = np.unique(seg, return_counts=True)
    order = ids[np.argsort(-counts)]
    out = np.zeros_like(seg)
    for k, i in enumerate(order, 1):
        out[seg == i] = k
    return out


def segment(img_bgr: np.ndarray, model_name: str = MODEL) -> tuple[np.ndarray, dict[int, str]]:
    """(ids H x W uint8, {id: name}) for an empty scene."""
    import torch
    from PIL import Image
    from transformers import AutoModelForUniversalSegmentation, AutoProcessor

    proc = AutoProcessor.from_pretrained(model_name)
    model = AutoModelForUniversalSegmentation.from_pretrained(model_name).eval()
    h, w = img_bgr.shape[:2]
    extra = {"task_inputs": ["panoptic"]} if "oneformer" in model_name.lower() else {}
    inputs = proc(images=Image.fromarray(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)), return_tensors="pt", **extra)
    with torch.no_grad():
        out = model(**inputs)
    post = proc
    if extra:                       # OneFormer's own post-processing needs torchvision; its outputs are Mask2Former's
        from transformers import Mask2FormerImageProcessor
        post = Mask2FormerImageProcessor()
    res = post.post_process_panoptic_segmentation(out, target_sizes=[(h, w)], threshold=0.5, label_ids_to_fuse=set())[0]
    raw = res["segmentation"].numpy().astype(np.int32) + 1          # -1 (nothing) -> 0
    label_of = {s["id"] + 1: clean_name(model.config.id2label[s["label_id"]]) for s in res["segments_info"]}
    ids = tidy(raw)
    names = {}
    for k in range(1, int(ids.max()) + 1):
        counts = np.bincount(raw[ids == k])
        counts[0] = 0
        src = counts.argmax() if counts.any() else 0                # the labelled segment it mostly came from
        names[k] = label_of.get(int(src), "area")
    return ids.astype(np.uint8), names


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
