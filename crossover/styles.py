"""Colour filters of the empty scene.

Stable Diffusion starts from one of these instead of the raw plate (generate.INIT_FILTER): the filter
gives the colour layout the model would not invent from a green lawn (white snow, dark night, sepia),
and diffusion adds the content (snow texture, lit windows). They are also the first step of each
world's ladder for the Morph seam (morph.py).
"""
from __future__ import annotations

from functools import lru_cache

import cv2
import numpy as np

from .video_io import to_float, to_uint8

STYLES = ("night", "century", "painting", "winter", "underwater", "neon", "autumn", "overgrown", "comic",
          "sketch", "woodblock", "glass", "pixel", "bricks",
          "dots", "lowpoly", "watercolor", "papercut", "knit", "chalk")


@lru_cache(maxsize=8)
def _vignette(h: int, w: int, strength: float) -> np.ndarray:
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    r2 = ((x - w / 2) / (w / 2)) ** 2 + ((y - h / 2) / (h / 2)) ** 2
    return (1.0 - strength * np.clip(r2 / 2.0, 0, 1))[..., None]


def _luma(img_f: np.ndarray) -> np.ndarray:
    return img_f[..., 0] * 0.114 + img_f[..., 1] * 0.587 + img_f[..., 2] * 0.299


def night(img: np.ndarray, **_) -> np.ndarray:
    f = to_float(img)
    f = np.power(f, 1.7) * 0.55                       # darken, crush midtones
    y = _luma(f)[..., None]
    f = 0.55 * f + 0.45 * y                           # desaturate (scotopic vision)
    f = f * np.array([1.35, 0.95, 0.70], np.float32)  # BGR: moonlit blue cast
    f = f * _vignette(*img.shape[:2], strength=0.55)
    return to_uint8(f)


@lru_cache(maxsize=4)
def _grain(h: int, w: int, seed: int) -> np.ndarray:
    """Film grain fixed in screen space (fixed seed) - so it is identical on the still and on people."""
    rng = np.random.default_rng(seed)
    return cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), 0.7)


def century(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    h, w = img.shape[:2]
    f = to_float(img)
    y = _luma(f)
    y = cv2.GaussianBlur(y, (0, 0), 0.6 * max(1.0, w / 768))  # soft old lens
    y = np.clip((y - 0.5) * 1.15 + 0.5, 0, 1)                   # a bit more contrast
    y = np.clip(y + 0.035 * _grain(h, w, seed), 0, 1)
    sepia = np.array([0.62, 0.84, 1.0], np.float32)             # BGR tint
    f = y[..., None] * sepia
    f = 0.06 + 0.88 * f                                         # faded print: lifted blacks
    f = f * _vignette(h, w, strength=0.6)
    return to_uint8(f)


def _quantize(img: np.ndarray, k: int, seed: int = 0, fit_px: int = 60000) -> np.ndarray:
    """Posterize to k colours (k-means fitted on a pixel subsample, so it scales to 4K)."""
    Z = img.reshape(-1, 3).astype(np.float32)
    rng = np.random.default_rng(seed)
    sub = Z[rng.choice(len(Z), size=min(fit_px, len(Z)), replace=False)]
    cv2.setRNGSeed(seed)
    _, _, cen = cv2.kmeans(sub, k, None, (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.5),
                           2, cv2.KMEANS_PP_CENTERS)
    out = np.empty_like(Z)
    for i in range(0, len(Z), 1 << 18):
        z = Z[i:i + (1 << 18)]
        d = ((z[:, None, :] - cen[None]) ** 2).sum(-1)
        out[i:i + len(z)] = cen[d.argmin(1)]
    return out.reshape(img.shape).astype(np.uint8)


def _saturate(img: np.ndarray, factor: float) -> np.ndarray:
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV).astype(np.float32)
    hsv[..., 1] = np.clip(hsv[..., 1] * factor, 0, 255)
    return cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)


def _canvas(h: int, w: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed + 1)
    n = cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), 0.8)
    weave = 0.5 * (np.sin(np.arange(w)[None, :] * 1.9) + np.sin(np.arange(h)[:, None] * 1.9))
    return (1 + 0.035 * n + 0.02 * weave).astype(np.float32)[..., None]


def painting(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """Gouache-like: edge-preserving smoothing + posterized palette + canvas weave.
    Structure-preserving on purpose - like an edit guided by the image's edges (ControlNet)."""
    d = max(5, int(round(9 * img.shape[1] / 768)))
    out = cv2.bilateralFilter(cv2.bilateralFilter(img, d, 40, 7), d, 40, 7)
    out = _quantize(out, 20, seed)
    out = np.clip(out.astype(np.float32) * _canvas(*img.shape[:2], seed), 0, 255).astype(np.uint8)
    return _saturate(out, 1.3)




def _hsv(img: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(img, cv2.COLOR_BGR2HSV).astype(np.float32)


# ---- winter: snow on grass and ground, cold light -----------------------------------------
def winter_grade(img: np.ndarray, **_) -> np.ndarray:
    """Cold overcast light: desaturate, cool, slightly brighter and flatter."""
    f = to_float(img)
    y = _luma(f)[..., None]
    f = 0.45 * f + 0.55 * y
    f = np.power(f, 0.9) * np.array([1.10, 1.02, 0.93], np.float32)
    return to_uint8(0.05 + 0.92 * f)


def winter(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    h, w = img.shape[:2]
    base = to_float(winter_grade(img))
    hsv = _hsv(img)
    grass = ((hsv[..., 0] > 28) & (hsv[..., 0] < 95) & (hsv[..., 1] > 45)).astype(np.float32)
    ground = ((hsv[..., 1] < 45) & (hsv[..., 2] > 70) & (hsv[..., 2] < 215)).astype(np.float32)
    k = max(1.0, 1.5 * w / 768)
    cover = cv2.GaussianBlur(np.clip(grass * 0.95 + ground * 0.22, 0, 1), (0, 0), k)   # roads: slush
    y = cv2.GaussianBlur(_luma(to_float(img)), (0, 0), 0.8)
    detail = y - cv2.GaussianBlur(y, (0, 0), 6 * k)                  # keep bumps / tyre tracks
    snow = 0.95 + 0.9 * detail
    snow = np.clip(snow, 0.6, 1.0)[..., None] * np.array([1.0, 0.985, 0.96], np.float32)  # cool white
    base = base * (1 - 0.25 * ground[..., None])                                  # wet, darker asphalt
    out = base * (1 - cover[..., None]) + snow * cover[..., None]
    return to_uint8(out * _vignette(h, w, 0.25))


# ---- autumn: green turns to orange and brown, golden light --------------------------------
def autumn_grade(img: np.ndarray, **_) -> np.ndarray:
    """Low golden sun: warm, a little more contrast."""
    f = to_float(img)
    f = np.clip((f - 0.5) * 1.08 + 0.5, 0, 1) * np.array([0.82, 0.96, 1.12], np.float32)
    return to_uint8(f)


def autumn(img: np.ndarray, **_) -> np.ndarray:
    w = img.shape[1]
    hsv = _hsv(img)
    green = ((hsv[..., 0] > 28) & (hsv[..., 0] < 95) & (hsv[..., 1] > 40)).astype(np.float32)
    green = cv2.GaussianBlur(green, (0, 0), max(1.0, 1.5 * w / 768))
    turned = hsv.copy()
    turned[..., 0] = 8 + (hsv[..., 0] - 28) * 0.2                    # green -> orange / rust
    turned[..., 1] = np.clip(hsv[..., 1] * 1.25, 0, 255)
    turned = cv2.cvtColor(np.clip(turned, 0, 255).astype(np.uint8), cv2.COLOR_HSV2BGR).astype(np.float32)
    mixed = img.astype(np.float32) * (1 - green[..., None]) + turned * green[..., None]
    return autumn_grade(np.clip(mixed, 0, 255).astype(np.uint8))


# ---- overgrown: moss and weeds creeping over everything that is not already green -----------
@lru_cache(maxsize=4)
def _moss_noise(h: int, w: int, seed: int) -> np.ndarray:
    """Blotchy multi-scale noise in [0, 1] (where moss grows)."""
    rng = np.random.default_rng(seed + 21)
    acc = np.zeros((h, w), np.float32)
    for scale, amp in ((48, 1.0), (16, 0.5), (6, 0.25)):
        g = rng.normal(0, 1, (max(2, h // scale), max(2, w // scale))).astype(np.float32)
        acc += amp * cv2.resize(g, (w, h), interpolation=cv2.INTER_CUBIC)
    acc = (acc - acc.min()) / (acc.max() - acc.min() + 1e-6)
    return acc


def overgrown(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """A colour cue for 'nature took over': moss patches on paved ground and walls, duller light."""
    h, w = img.shape[:2]
    f = to_float(img)
    y = _luma(f)[..., None]
    f = 0.75 * f + 0.25 * y                                           # weathered, duller
    moss = np.clip((_moss_noise(h, w, seed) - 0.45) / 0.2, 0, 1)
    moss = moss * np.linspace(0.6, 1.0, h, dtype=np.float32)[:, None]  # more growth near the camera
    green = np.array([0.18, 0.42, 0.25], np.float32) * (0.6 + 0.8 * y)  # BGR moss, keeps shading
    f = f * (1 - 0.85 * moss[..., None]) + green * (0.85 * moss[..., None])
    return to_uint8(f * 0.92)


# ---- underwater: absorption + haze, like the proposal mock-up ------------------------------
@lru_cache(maxsize=4)
def _depth_ramp(h: int, w: int) -> np.ndarray:
    """0 at the bottom (near the camera) -> 1 at the top (far): stands in for water depth/distance."""
    return np.linspace(1, 0, h, dtype=np.float32)[:, None, None] * np.ones((1, w, 1), np.float32)


def underwater(img: np.ndarray, **_) -> np.ndarray:
    h, w = img.shape[:2]
    f = to_float(img)
    f = f * np.array([1.05, 0.88, 0.42], np.float32)            # water eats red first
    T = 0.78 - 0.45 * _depth_ramp(h, w)                          # transmission falls with distance
    water = np.array([0.42, 0.33, 0.05], np.float32)             # teal veil (BGR)
    f = f * T + water * (1 - T)
    return to_uint8(f * _vignette(h, w, 0.5))


# ---- thermal: the world is cold, people are hot ---------------------------------------------






# ---- neon: dark synthwave night + glowing outlines ---------------------------------------------
def neon_grade(img: np.ndarray, **_) -> np.ndarray:
    f = to_float(img)
    y = _luma(f)[..., None]
    dark = np.power(y, 1.5) * 0.55
    teal, magenta = np.array([0.95, 0.75, 0.15], np.float32), np.array([0.95, 0.25, 0.95], np.float32)
    return to_uint8(dark * (teal * (1 - y) + magenta * y) * 1.4 + 0.02)


def neon(img: np.ndarray, **_) -> np.ndarray:
    w = img.shape[1]
    s = max(1.0, w / 768)
    base = to_float(neon_grade(img))
    g = cv2.GaussianBlur(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (0, 0), 1.2 * s)
    e = cv2.Canny(g, 40, 110).astype(np.float32) / 255
    gx, gy = cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1)
    horiz = (np.abs(gy) > np.abs(gx)).astype(np.float32)          # edge runs horizontally
    cyan, pink = np.array([1.0, 0.95, 0.25], np.float32), np.array([0.85, 0.2, 1.0], np.float32)
    col = horiz[..., None] * cyan + (1 - horiz[..., None]) * pink
    core = cv2.GaussianBlur(e, (0, 0), 0.6 * s)[..., None]
    halo = cv2.GaussianBlur(e, (0, 0), 3.0 * s)[..., None]
    glow = np.clip(core * 1.6 + halo * 2.2, 0, 1) * col
    return to_uint8(1 - (1 - base) * (1 - glow))                   # screen blend


# ---- comic: posterised print with a halftone screen and ink lines ----------------------------
@lru_cache(maxsize=4)
def _halftone_screen(h: int, w: int, cell: float) -> np.ndarray:
    """Distance to the nearest dot centre on a 45-degree grid, 0 (centre) .. ~1 (between dots).
    Fixed in screen space, so it is identical on the plate and on people (no flicker)."""
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    u, v = (xs + ys) / np.sqrt(2), (xs - ys) / np.sqrt(2)
    du, dv = (u % cell) / cell - 0.5, (v % cell) / cell - 0.5
    return np.sqrt(du * du + dv * dv) / 0.7071


def comic_grade(img: np.ndarray, **_) -> np.ndarray:
    """Pixelwise comic print: punchier colour posterised to a few inks, halftone dots in the shadows."""
    h, w = img.shape[:2]
    hsv = _hsv(img)
    hsv[..., 1] = np.clip(hsv[..., 1] * 1.6, 0, 255)
    f = to_float(cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR))
    q = np.round(f * 3) / 3                                         # 4 ink levels per channel
    dark = 1 - _luma(f)
    dots = (_halftone_screen(h, w, 5.0 * max(1.0, w / 768)) < np.clip(dark * 1.15 - 0.15, 0, 1)).astype(np.float32)
    out = q * (1 - 0.6 * dots[..., None]) + 0.04
    return to_uint8(out)


def comic(img: np.ndarray, **_) -> np.ndarray:
    s = max(1.0, img.shape[1] / 768)
    out = comic_grade(img)
    g = cv2.GaussianBlur(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (0, 0), 1.4 * s)
    ink = cv2.dilate(cv2.Canny(g, 50, 130), np.ones((2, 2), np.uint8)) > 0
    out[ink] = (20, 18, 22)
    return out






# ---- styles that read from one object: line, flat colour, cells, pixels -------------------------
# A colour grade (night, sepia) only darkens or tints an object, so a car alone does not say which
# world it is in. These change every surface's texture, so any single object shows its world.
def _scale(img: np.ndarray) -> float:
    return max(1.0, img.shape[1] / 768)


def _lines(img: np.ndarray, lo: int = 50, hi: int = 130, width: int = 2) -> np.ndarray:
    g = cv2.GaussianBlur(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (0, 0), 1.4 * _scale(img))
    return cv2.dilate(cv2.Canny(g, lo, hi), np.ones((width, width), np.uint8)) > 0


def sketch(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """Pencil on paper: graphite outlines (the grey divided by its blur, a colour dodge) and
    diagonal hatching that thickens into cross-hatching in the dark parts."""
    h, w = img.shape[:2]
    s = _scale(img)
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
    lines = np.clip(g / np.maximum(cv2.GaussianBlur(g, (0, 0), 6 * s), 1e-3), 0, 1) ** 6
    dark = 1 - cv2.GaussianBlur(g, (0, 0), 2 * s)
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    rng = np.random.default_rng(seed)
    wob = cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), 3 * s) * 2
    p = 5.0 * s
    h1 = np.abs(((xs + ys + wob) / p) % 1 - 0.5) < 0.16
    h2 = np.abs(((xs - ys + wob) / p) % 1 - 0.5) < 0.16
    tone = 1 - 0.4 * (h1 & (dark > 0.5)) - 0.4 * (h2 & (dark > 0.7))
    paper = np.array([0.90, 0.95, 0.97], np.float32) * (1 + 0.03 * rng.normal(0, 1, (h, w, 1)).astype(np.float32))
    graphite = np.clip(lines * tone, 0, 1)[..., None]
    return to_uint8(paper * (0.12 + 0.88 * graphite))


# woodblock print inks (BGR): Prussian blue, pale blue, washi, vermilion, ochre, sage, pine, rose brown
_WOODBLOCK = np.array([[102, 61, 34], [160, 136, 96], [190, 220, 232], [44, 70, 200], [80, 160, 205],
                       [95, 140, 110], [70, 90, 60], [95, 120, 170]], np.float32)


def woodblock(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """Ukiyo-e: flat areas in a few woodblock inks, black outlines, washi paper fibres."""
    h, w = img.shape[:2]
    d = max(5, int(round(9 * _scale(img))))
    flat = _quantize(cv2.bilateralFilter(cv2.bilateralFilter(img, d, 50, 9), d, 50, 9), 9, seed)
    lab = cv2.cvtColor(_saturate(flat, 1.5), cv2.COLOR_BGR2LAB).reshape(-1, 3).astype(np.float32)
    inks = cv2.cvtColor(_WOODBLOCK[None].astype(np.uint8), cv2.COLOR_BGR2LAB)[0].astype(np.float32)
    out = _WOODBLOCK[((lab[:, None, :] - inks[None]) ** 2).sum(-1).argmin(1)].reshape(h, w, 3)
    rng = np.random.default_rng(seed)
    fibre = cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), sigmaX=6 * _scale(img), sigmaY=0.8)
    out = out * (1 + 0.05 * fibre / (fibre.std() + 1e-6))[..., None]
    out[_lines(img, 40, 110)] = (38, 40, 45)
    return np.clip(out, 0, 255).astype(np.uint8)


def glass(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """Stained glass: cells of one saturated colour, lit from behind, held by dark lead lines along the
    cell borders and the scene's own edges."""
    h, w = img.shape[:2]
    s = _scale(img)
    cell = 13 * s
    rng = np.random.default_rng(seed)
    gy, gx = np.mgrid[cell / 2:h:cell, cell / 2:w:cell]
    pts = np.stack([gy.ravel(), gx.ravel()], 1) + rng.uniform(-0.4, 0.4, (gy.size, 2)) * cell
    pts = np.clip(pts, 0, [h - 1, w - 1]).astype(int)
    seeds = np.full((h, w), 255, np.uint8)
    seeds[pts[:, 0], pts[:, 1]] = 0
    dist, lab = cv2.distanceTransformWithLabels(seeds, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    n = lab.max() + 1
    cnt = np.maximum(np.bincount(lab.ravel(), minlength=n), 1)
    mean = np.stack([np.bincount(lab.ravel(), img[..., c].ravel().astype(np.float64), n) / cnt for c in range(3)], 1)
    hsv = cv2.cvtColor(mean.astype(np.uint8)[None], cv2.COLOR_BGR2HSV)[0].astype(np.float32)
    hsv[:, 1] = np.clip(hsv[:, 1] * 2.2 + 40, 0, 255)
    hsv[:, 2] = np.clip(hsv[:, 2] * 0.85 + 50, 0, 255)
    cols = cv2.cvtColor(hsv.astype(np.uint8)[None], cv2.COLOR_HSV2BGR)[0].astype(np.float32)
    out = cols[lab] * (1.12 - 0.35 * np.clip(dist / cell, 0, 1))[..., None]
    lead = (lab != np.roll(lab, 1, 0)) | (lab != np.roll(lab, 1, 1))
    lead = cv2.dilate(lead.astype(np.uint8), np.ones((2, 2), np.uint8)) > 0
    out[lead | _lines(img, 60, 150)] = (28, 26, 30)
    return np.clip(out, 0, 255).astype(np.uint8)


def pixel(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """Retro game: big square pixels (about 128 across) in 16 colours."""
    h, w = img.shape[:2]
    cell = max(4, int(round(w / 128)))
    small = cv2.resize(img, (max(1, w // cell), max(1, h // cell)), interpolation=cv2.INTER_AREA)
    small = _saturate(_quantize(small, 16, seed), 1.3)
    return cv2.resize(small, (w, h), interpolation=cv2.INTER_NEAREST)


def bricks(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """Toy bricks: one flat plastic colour per stud, seams between them, each stud lit on its top-left rim."""
    h, w = img.shape[:2]
    cell = max(6, int(round(12 * _scale(img))))
    small = cv2.resize(img, (-(-w // cell), -(-h // cell)), interpolation=cv2.INTER_AREA)
    small = _saturate(_quantize(small, 12, seed), 1.7)
    out = np.repeat(np.repeat(small, cell, 0), cell, 1)[:h, :w].astype(np.float32)
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    fx, fy = (xs % cell) / cell - 0.5, (ys % cell) / cell - 0.5
    r = np.sqrt(fx * fx + fy * fy)
    rim = (r < 0.32) & (r > 0.22)
    shade = np.ones((h, w), np.float32)
    shade[(np.abs(fx) > 0.44) | (np.abs(fy) > 0.44)] = 0.6                # seams
    shade[rim & (fx + fy < 0)] = 1.35                                      # lit rim
    shade[rim & (fx + fy >= 0)] = 0.7                                      # shadowed rim
    return np.clip(out * shade[..., None], 0, 255).astype(np.uint8)


def dots(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """Pointillism: round dots of pure, saturated colour on pale canvas, a few of a neighbouring hue mixed in."""
    h, w = img.shape[:2]
    s = _scale(img)
    rng = np.random.default_rng(seed)
    out = np.full((h, w, 3), (215, 232, 240), np.uint8)                   # pale canvas (BGR)
    src = _saturate(cv2.GaussianBlur(img, (0, 0), 1.5 * s), 1.9)
    hsv = cv2.cvtColor(src, cv2.COLOR_BGR2HSV)
    step, r = 4.0 * s, max(2, int(round(2.6 * s)))
    ys, xs = np.mgrid[step / 2:h:step, step / 2:w:step]
    pts = np.stack([ys.ravel(), xs.ravel()], 1) + rng.uniform(-0.5, 0.5, (ys.size, 2)) * step
    pts = pts[rng.permutation(len(pts))].astype(int)
    pts[:, 0] = np.clip(pts[:, 0], 0, h - 1); pts[:, 1] = np.clip(pts[:, 1], 0, w - 1)
    shift = rng.choice([0, 0, 0, 0, 12, -12], len(pts))                   # some dots a neighbouring hue
    for (y, x), dh in zip(pts, shift):
        hh, ss, vv = hsv[y, x]
        c = cv2.cvtColor(np.uint8([[[(int(hh) + dh) % 180, max(int(ss), 90), int(vv)]]]), cv2.COLOR_HSV2BGR)[0, 0]
        cv2.circle(out, (int(x), int(y)), r, tuple(int(v) for v in c), -1, cv2.LINE_AA)
    return out


def lowpoly(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """Low poly: flat-shaded triangles over points on a jittered grid and along the scene's edges."""
    h, w = img.shape[:2]
    s = _scale(img)
    rng = np.random.default_rng(seed)
    step = 26 * s
    ys, xs = np.mgrid[0:h + step:step, 0:w + step:step]
    pts = np.stack([xs.ravel(), ys.ravel()], 1) + rng.uniform(-0.35, 0.35, (xs.size, 2)) * step
    ey, ex = np.nonzero(_lines(img, 60, 150, 1))
    pick = rng.choice(len(ex), min(len(ex), int(900 * s * s)), replace=False) if len(ex) else []
    pts = np.vstack([pts, np.stack([ex[pick], ey[pick]], 1)]) if len(pick) else pts
    pts = np.clip(pts, 0, [w - 1, h - 1]).astype(np.float32)
    sub = cv2.Subdiv2D((0, 0, w, h))
    for x, y in pts:
        sub.insert((float(x), float(y)))
    blur = cv2.GaussianBlur(img, (0, 0), 3 * s)
    out = np.zeros_like(img)
    for t in sub.getTriangleList().reshape(-1, 3, 2):
        if (t < 0).any() or (t[:, 0] >= w).any() or (t[:, 1] >= h).any():
            continue
        cx, cy = t.mean(0).astype(int)
        c = blur[cy, cx].astype(np.float32)
        n = np.cross(np.r_[t[1] - t[0], 0], np.r_[t[2] - t[0], 0])[2]    # facet shading by orientation
        shade = 1.0 + 0.08 * np.sign(n) * (1 if (cx + cy) % 2 else -1)
        cv2.fillConvexPoly(out, t.astype(np.int32), tuple(float(v) for v in np.clip(c * shade, 0, 255)), cv2.LINE_AA)
    return _saturate(out, 1.2)


def watercolor(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """Watercolour: flat transparent washes, darker pigment where washes meet, white paper in the light."""
    h, w = img.shape[:2]
    s = _scale(img)
    rng = np.random.default_rng(seed)
    flat = _quantize(cv2.pyrMeanShiftFiltering(img, int(14 * s), 40), 12, seed)
    flat = _saturate(flat, 1.4).astype(np.float32) / 255
    wash = 1 - (1 - flat) * 0.6                                            # thin, transparent pigment
    wash[_luma(flat) > 0.62] = 1.0                                         # the paper left white in the light
    g = cv2.cvtColor((flat * 255).astype(np.uint8), cv2.COLOR_BGR2GRAY)
    rim = cv2.GaussianBlur(cv2.Canny(g, 10, 30).astype(np.float32) / 255, (0, 0), 1.0 * s)
    wash = wash * (1 - 0.5 * np.clip(rim * 2.5, 0, 1))[..., None]          # pigment pools at the wash edges
    bloom = cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), 9 * s)
    wash = wash * (1 + 0.06 * bloom / (bloom.std() + 1e-6))[..., None]     # uneven drying
    paper = 1 + 0.035 * cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), 0.7)[..., None]
    return to_uint8(np.clip(wash * paper, 0, 1))


def papercut(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """Paper cut-out: a few flat layers of coloured card, each casting a soft shadow on the one below."""
    s = _scale(img)
    d = max(5, int(round(9 * s)))
    flat = _quantize(cv2.bilateralFilter(cv2.bilateralFilter(img, d, 60, 9), d, 60, 9), 7, seed)
    flat = _saturate(flat, 1.35)
    lum = cv2.cvtColor(flat, cv2.COLOR_BGR2GRAY)
    out = flat.astype(np.float32)
    for v in np.unique(lum):                                               # brighter layers sit on top
        layer = (lum == v).astype(np.float32)
        layer = cv2.morphologyEx(layer, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        shadow = cv2.GaussianBlur(np.roll(np.roll(layer, int(5 * s), 0), int(4 * s), 1), (0, 0), 3 * s)
        out *= (1 - 0.6 * np.clip(shadow - layer, 0, 1) * (lum < v))[..., None]
        lit = layer - np.roll(np.roll(layer, int(1.5 * s) + 1, 0), int(1.5 * s) + 1, 1) > 0   # the card's cut edge
        out[lit] = np.minimum(out[lit] * 1.25 + 12, 255)
    rng = np.random.default_rng(seed)
    fibre = cv2.GaussianBlur(rng.normal(0, 1, img.shape[:2]).astype(np.float32), (0, 0), 1.0)
    return np.clip(out * (1 + 0.03 * fibre)[..., None], 0, 255).astype(np.uint8)


def knit(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """Knitted wool: one yarn colour per stitch, each stitch a V of two slanted loops."""
    h, w = img.shape[:2]
    cw = max(6, int(round(9 * _scale(img))))
    ch = int(round(cw * 1.1))
    small = cv2.resize(img, (-(-w // cw), -(-h // ch)), interpolation=cv2.INTER_AREA)
    small = _saturate(_quantize(small, 14, seed), 1.4)
    col = np.repeat(np.repeat(small, ch, 0), cw, 1)[:h, :w].astype(np.float32)
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    u, v = (xs % cw) / cw - 0.5, (ys % ch) / ch - 0.5                      # in-stitch coordinates
    loop = np.minimum(((np.abs(u) - 0.24) / 0.2) ** 2 + ((v - 0.5 * np.abs(u) + 0.05) / 0.62) ** 2, 1.0)
    shade = 1.15 - 0.55 * loop                                             # rounded yarn, dark between loops
    rng = np.random.default_rng(seed)
    fuzz = 1 + 0.05 * rng.normal(0, 1, (h, w)).astype(np.float32)
    return np.clip(col * (shade * fuzz)[..., None], 0, 255).astype(np.uint8)


def chalk(img: np.ndarray, seed: int = 0, **_) -> np.ndarray:
    """Chalk on a blackboard: pastel chalk lines along the scene's edges and light, on dark green slate."""
    h, w = img.shape[:2]
    s = _scale(img)
    rng = np.random.default_rng(seed)
    board = np.full((h, w, 3), (52, 64, 40), np.float32)                   # dark green slate (BGR)
    board *= (1 + 0.06 * cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), 14 * s))[..., None]
    pastel = _saturate(img, 1.3).astype(np.float32) * 0.45 + 140
    line = cv2.GaussianBlur(_lines(img, 40, 120, 2).astype(np.float32), (0, 0), 0.8 * s)
    light = np.clip((cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255 - 0.35) / 0.6, 0, 1)
    grain = rng.random((h, w)).astype(np.float32)
    strokes = (np.abs(((np.arange(w)[None] * 0.7 + np.arange(h)[:, None]) / (4 * s)) % 1 - 0.5) < 0.18)
    cover = np.clip(line * 1.2 + light * 0.55 * strokes, 0, 1) * (grain > 0.25)  # chalk catches the board's grain
    out = board * (1 - cover[..., None]) + pastel * cover[..., None]
    return np.clip(out, 0, 255).astype(np.uint8)


_FUNCS = {"night": night, "century": century, "painting": painting, "winter": winter, "underwater": underwater,
          "neon": neon, "autumn": autumn, "overgrown": overgrown, "comic": comic,
          "sketch": sketch, "woodblock": woodblock, "glass": glass, "pixel": pixel, "bricks": bricks,
          "dots": dots, "lowpoly": lowpoly, "watercolor": watercolor, "papercut": papercut, "knit": knit,
          "chalk": chalk}


def apply_style(img: np.ndarray, name: str, seed: int = 0) -> np.ndarray:
    if name not in _FUNCS:
        raise ValueError(f"unknown style {name!r}; choose from {STYLES}")
    return _FUNCS[name](img, seed=seed)
