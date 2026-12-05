"""Build the style bank (portal/hosted/bank/): one picture per style and bank.json, which places each
style on the style map by how it looks.

    python scripts/make_bank.py TEXTURE_DIR

The textures are flat artworks and materials from SDXL text-to-image (no scene in them), made with
court-collage/textures.py. The map's axes are measured, not hand-placed:
  x  geometric -> organic: the share of edge energy NOT running along 0/45/90/135 degrees
  y  calm -> loud: colourfulness (Hasler and Suesstrunk 2003) plus edge density
Each axis is spread evenly by rank, then dots that would overlap are pushed apart."""
import json
import sys
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'portal/hosted/bank'
SRC = Path(sys.argv[1])

STYLES = [  # id, file in TEXTURE_DIR, name
    ('bauhaus', 'bauhaus_0', 'Bauhaus'), ('cutout', 'cutout_0', 'Paper cut-outs'), ('memphis', 'memphis_0', 'Memphis'),
    ('opart', 'opart_0', 'Op art'), ('kandinsky', 'kandinsky_0', 'Kandinsky'), ('riso', 'riso_0', 'Risograph'),
    ('marbled', 'marbled_1', 'Marbled paper'), ('terrazzo', 'terrazzo_0', 'Terrazzo'),
    ('stainedglass', 'stainedglass_1', 'Stained glass'), ('mosaic', 'mosaic_0', 'Mosaic'), ('lego', 'lego_1', 'LEGO'),
    ('knit', 'knit_0', 'Knit'), ('embroidery', 'embroidery_0', 'Embroidery'), ('ukiyoe', 'ukiyoe_1', 'Ukiyo-e'),
    ('vangogh', 'vangogh_0', 'Van Gogh'), ('pointillism', 'pointillism_1', 'Pointillism'), ('chalk', 'chalk_0', 'Chalkboard'),
    ('blueprint', 'blueprint_0', 'Blueprint'), ('pixel', 'pixel_1', 'Pixel art'), ('lowpoly', 'lowpoly_1', 'Low poly'),
    ('woodcut', 'woodcut_0', 'Woodcut'), ('cyanotype', 'cyanotype_1', 'Cyanotype'), ('mondrian', 'mondrian_0', 'Mondrian'),
    ('klimt', 'klimt_0', 'Klimt gold'),
]


def features(bgr):
    img = cv2.resize(bgr, (672, 384), interpolation=cv2.INTER_AREA).astype(np.float32)
    b, g, r = img[..., 0], img[..., 1], img[..., 2]
    rg, yb = r - g, 0.5 * (r + g) - b
    colour = np.hypot(rg.std(), yb.std()) + 0.3 * np.hypot(rg.mean(), yb.mean())
    grey = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    gx, gy = cv2.Sobel(grey, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(grey, cv2.CV_32F, 0, 1, ksize=3)
    mag = np.hypot(gx, gy)
    edges = (mag > 60).mean()
    ang = (np.degrees(np.arctan2(gy, gx)) % 180)
    off = np.min(np.abs(((ang[..., None] - np.array([0, 45, 90, 135, 180])) + 90) % 180 - 90), -1)
    straight = (mag * (off < 6)).sum() / (mag.sum() + 1e-6)
    return 1 - straight, colour / 100 + 2 * edges


def spread(v):
    return (np.argsort(np.argsort(v)) + 0.5) / len(v)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    feats, entries = [], []
    for sid, src, name in STYLES:
        bgr = cv2.imread(str(SRC / f'{src}.png'))
        bgr = cv2.resize(bgr, (1024, 585), interpolation=cv2.INTER_AREA)
        cv2.imwrite(str(OUT / f'{sid}.jpg'), bgr, [cv2.IMWRITE_JPEG_QUALITY, 86])
        feats.append(features(bgr))
        entries.append({'id': sid, 'name': name, 'file': f'{sid}.jpg'})
    f = np.array(feats)
    pts = np.stack([spread(f[:, 0]), spread(f[:, 1])], 1) * 0.9 + 0.05
    for _ in range(200):                              # push apart dots closer than a dot's width
        d = pts[:, None] - pts[None]
        dist = np.linalg.norm(d, axis=-1) + np.eye(len(pts))
        push = (d / dist[..., None] * np.clip(0.11 - dist, 0, None)[..., None]).sum(1)
        pts = np.clip(pts + 0.5 * push, 0.03, 0.97)
    for e, (x, y), (org, loud) in zip(entries, pts, f):
        e.update(x=round(float(x), 3), y=round(float(y), 3), organic=round(float(org), 3), loud=round(float(loud), 3))
    (OUT / 'bank.json').write_text(json.dumps({'axes': {'x': ['Geometric', 'Organic'], 'y': ['Calm', 'Loud']},
                                               'styles': entries}, indent=1))
    for e in sorted(entries, key=lambda e: (e['y'], e['x'])):
        print(f"{e['name']:15s} x={e['x']:.2f} y={e['y']:.2f}  organic={e['organic']:.2f} loud={e['loud']:.2f}")
    print('wrote', OUT, sum(p.stat().st_size for p in OUT.iterdir()) // 1024, 'KB')


main()
