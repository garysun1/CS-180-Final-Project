"""Distance for people whose feet are out of frame.

The foot-point method needs to see where a person meets the ground. When the
feet drop below the frame, two fallbacks use what was learned while the feet
were still visible (the "anchor" frames of that track):

  head    the person's real height H is measured in the anchor frames; later the
          ray through the top of the head is intersected with the horizontal
          plane at height H. Sharp when the camera is well below or above head
          height, useless when the camera is at head height.
  width   apparent width times forward depth is constant for a given person;
          measured in the anchor frames, then inverted. Noisier (arms swing)
          but does not care about camera height.

Evaluation uses MOT ground-truth boxes, which extend past the frame edge, as the
reference, and hides everything below a chosen row to simulate cut-off feet.

    python depth/feet.py SEQ_DIR --depth depth.npz --out OUTDIR
"""
import argparse
from collections import defaultdict
from pathlib import Path

import matplotlib
import numpy as np

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from people import fit_ground


class Ground:
    def __init__(self, z, focal):
        self.h, self.w = z.shape
        self.f = focal
        n, c = fit_ground(z, focal)
        self.n, self.c = (n, c) if c > 0 else (-n, -c)  # n points down, c = camera height

    def ray(self, u, v):
        return np.array([(u - (self.w - 1) / 2) / self.f, (v - (self.h - 1) / 2) / self.f, 1.0])

    def foot_point(self, u, v):
        """3D ground point seen at pixel (u, v), or None above the horizon."""
        d = self.ray(u, v)
        t = self.c / (self.n @ d)
        return d * t if t > 0 else None

    def height_of(self, G, u, v):
        """Height above the ground of the point on ray (u, v) that is directly over G."""
        d = self.ray(u, v)
        A = np.stack([d, self.n], 1)  # t*d + s*n = G  ->  point is s above G
        (t, s), *_ = np.linalg.lstsq(A, G, rcond=None)
        return float(s)

    def from_head(self, u, v, H):
        """Ground point under a head seen at (u, v), for a person of height H."""
        d = self.ray(u, v)
        den = self.n @ d
        if abs(den) < 0.02:  # head ray nearly horizontal: camera at head height
            return None
        t = (self.c - H) / den
        if t <= 0:
            return None
        P = d * t
        return P + H * self.n


def estimate_track(g, boxes, bottom):
    """boxes: array of (x0, y0, x1, y1) per frame, amodal. Rows below `bottom` are hidden.

    Returns per-frame distances: reference, naive, head, width (NaN where unavailable)
    and the boolean mask of frames whose feet are hidden.
    """
    n = len(boxes)
    ref, naive, head, width = (np.full(n, np.nan) for _ in range(4))
    cut = boxes[:, 3] >= bottom - 2
    cx = (boxes[:, 0] + boxes[:, 2]) / 2
    Hs, Ks = [], []
    for i, (x0, y0, x1, y1) in enumerate(boxes):
        G = g.foot_point(cx[i], y1)
        if G is None:
            continue
        ref[i] = np.linalg.norm(G)
        if not cut[i] and y0 > 2:
            Hs.append(g.height_of(G, cx[i], y0))
            Ks.append((x1 - x0) * G[2])
    H = float(np.median(Hs)) if len(Hs) >= 5 else 1.7
    K = float(np.median(Ks)) if len(Ks) >= 5 else np.nan
    for i in np.nonzero(cut)[0]:
        x0, y0, x1, y1 = boxes[i]
        Gn = g.foot_point(cx[i], bottom - 1)  # pretend the feet are at the frame edge
        if Gn is not None:
            naive[i] = np.linalg.norm(Gn)
        if y0 > 2:
            Gh = g.from_head(cx[i], y0, H)
            if Gh is not None:
                head[i] = np.linalg.norm(Gh)
        if np.isfinite(K):
            zf = K / (x1 - x0)
            d = g.ray(cx[i], min(y1, bottom))
            width[i] = np.linalg.norm(d / d[2] * zf)
    return ref, naive, head, width, cut, H, len(Hs)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("seq")
    ap.add_argument("--depth", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--bottoms", type=int, nargs="+", default=[1080, 850, 700])
    args = ap.parse_args()
    out = Path(args.out)
    dd = np.load(args.depth)
    g = Ground(dd["z"], float(dd["focal"]))
    print(f"camera height {g.c:.2f} m")

    tracks = defaultdict(list)
    for row in np.loadtxt(Path(args.seq) / "gt" / "gt.txt", delimiter=","):
        f, i, x, y, w, h, conf, cls = row[:8]
        if conf == 1 and cls == 1:
            tracks[int(i)].append((f, x, y, x + w, y + h))

    fig, axes = plt.subplots(1, len(args.bottoms), figsize=(6 * len(args.bottoms), 4.5), sharey=True)
    for ax, bottom in zip(np.atleast_1d(axes), args.bottoms):
        err = {"naive": [], "head": [], "width": []}
        shown = None
        for i, rows in sorted(tracks.items()):
            rows = np.array(rows)
            ref, naive, head, width, cut, H, n_anchor = estimate_track(g, rows[:, 1:], bottom)
            if cut.sum() < 10 or n_anchor < 5:
                continue
            for k, v in (("naive", naive), ("head", head), ("width", width)):
                err[k].append(np.abs(v[cut] - ref[cut]) / ref[cut])
            if shown is None or cut.sum() > shown[0]:
                shown = (cut.sum(), i, rows[:, 0], ref, naive, head, width, cut)
        line = f"frame bottom at row {bottom}: "
        for k, v in err.items():
            v = np.concatenate(v) if v else np.array([np.nan])
            line += f"{k} median {100 * np.nanmedian(v):.0f}% (90th pct {100 * np.nanpercentile(v, 90):.0f}%), "
        n_frames = sum(len(v) for v in err["naive"])
        print(line + f"{len(err['naive'])} tracks, {n_frames} cut-off frames")
        if shown:
            _, i, fr, ref, naive, head, width, cut = shown
            ax.plot(fr, ref, "-", color="k", lw=2, label="reference (full box)")
            ax.plot(fr[cut], naive[cut], ".", ms=3, color="#d95f02", label="naive: feet at frame edge")
            ax.plot(fr[cut], width[cut], ".", ms=3, color="#7570b3", label="from width")
            ax.plot(fr[cut], head[cut], ".", ms=3, color="#1b9e77", label="from head height")
            ax.set_title(f"frame bottom at row {bottom} (person {i})")
            ax.set_xlabel("frame")
    np.atleast_1d(axes)[0].set_ylabel("distance from camera (m)")
    np.atleast_1d(axes)[0].legend(fontsize=8)
    fig.tight_layout()
    fig.savefig(out / "feet_cutoff.png", dpi=110)


if __name__ == "__main__":
    main()
