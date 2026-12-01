"""Depth seam on a set of sports-venue photos, each with its own far-side world.

    python depth/sports.py DATA_DIR OUT_DIR

Expects OUT_DIR/<name>/depth.npz from seam.py for each scene below.
"""
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

import blend
from restyle import restyle
from seam import draw_seam

EDITOR_SIZES = [(1248, 832), (1184, 880), (1392, 752), (1024, 1024)]  # sizes the editor returns
KEEP = (" Keep the exact same camera angle and composition, with the ground, horizon and every"
        " structure in exactly the same position and shape.")

# name -> (far-side world, seam centre in metres at an assumed 1.6 m camera height)
SCENES = {
    "baseball_b": ("Turn this into the surface of the Moon: grey lunar dust and craters, black starry sky,"
                   " the Earth hanging above the horizon.", 6.0),
    "soccer_c": ("Turn this into a volcanic eruption: glowing lava flowing across scorched black ground,"
                 " burning trees, a dark smoke-filled orange sky. The goal frames remain.", 9.0),
    "baseball_a": ("Turn this into a heavy blizzard: the field and stands buried in deep snow,"
                   " thick falling snow, grey winter light.", 16.0),
    "bball_5": ("Turn this hall into overgrown jungle ruins: vines and moss covering the walls and roof,"
                " trees and ferns growing through the wooden floor, shafts of sunlight.", 8.0),
    "rink_1": ("Turn the ice rink into a tropical beach: the ice becomes golden sand, palm trees and a"
               " turquoise sea beyond, bright sunshine. The people stay where they are.", 20.0),
    "skate_3": ("Turn this skatepark into a candy land: ramps made of pink and white candy and chocolate,"
                " lollipop trees, a pastel sky.", 10.0),
}


def crop_to_editor(img):
    """Crop rows off the top so the image matches a shape the editor returns unchanged."""
    h, w = img.shape[:2]
    ew, eh = min(EDITOR_SIZES, key=lambda s: abs(s[0] / s[1] - w / h))
    top = max(h - round(w * eh / ew), 0)
    return top, (ew, eh)


def run(name, data, out):
    prompt, center = SCENES[name]
    d = out / name
    real = cv2.imread(str(data / f"{name}.jpg"))
    r = np.load(d / "depth.npz")["r"]
    top, size = crop_to_editor(real)
    real, r = real[top:], r[top:]
    h, w = real.shape[:2]
    styled_path = d / "styled.png"
    if not styled_path.exists():
        small = d / "editor_input.jpg"
        cv2.imwrite(str(small), cv2.resize(real, size, interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 96])
        img = restyle(str(small), prompt + KEEP, f"{size[0]}x{size[1]}")
        img.resize((w, h), Image.LANCZOS).save(styled_path)
    styled = cv2.imread(str(styled_path))
    widths = [x * center / 10 for x in blend.WIDTHS]
    cv2.imwrite(str(d / "real.jpg"), real)
    cv2.imwrite(str(d / "seam.jpg"), draw_seam(real, r, [center], [(255, 0, 255)], 4))
    cv2.imwrite(str(d / "hard.jpg"), blend.blend_hard(real, styled, r, center))
    cv2.imwrite(str(d / "band.jpg"), blend.blend_multiband(real, styled, r, center, widths))
    return name


def main():
    data, out = Path(sys.argv[1]), Path(sys.argv[2])
    with ThreadPoolExecutor(4) as ex:
        for name in ex.map(lambda n: run(n, data, out), SCENES):
            print("done", name)


if __name__ == "__main__":
    main()
