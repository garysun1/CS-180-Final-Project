"""Keyframe restyle of the away player.

The away player is never regenerated. SDXL redraws a few keyframes of the real player in the world's
style; EbSynth then rebuilds every other frame out of patches of those drawings, placed where the real
frame says (colour, edges, mask, tracked position and the previous styled frame as guides). Pose, racket
and timing therefore come from the footage.

  plan_crop     one fixed-size crop window per frame that follows the player smoothly
  pick_keys     a keyframe every few frames, plus extra ones where the silhouette changes a lot
  grids         keyframes tiled into one canvas so SDXL styles them together (consistent look)
  propagate     EbSynth forward from each keyframe and backward from the next, blended by distance
"""
import json
import os
import subprocess
import tempfile
from pathlib import Path

import cv2
import numpy as np

WORK_W, WORK_H = 384, 512          # working size of the player crop (3:4)
GRID_COLS, GRID_ROWS = 4, 2        # 8 tiles per SDXL canvas: 1536 x 1024
EBSYNTH = os.environ.get('EBSYNTH', '/opt/ebsynth/bin/ebsynth')
BACKEND = os.environ.get('EBSYNTH_BACKEND', 'cpu')


# ------------------------------------------------------------------------------------------ crop

def plan_crop(boxes, W, H, sigma=2.0):
    """boxes: (T, 4) x1, y1, x2, y2 with NaN where missing.

    Returns per-frame integer (x0, y0) and one crop size (cw, ch) with aspect WORK_W:WORK_H that holds the
    player in (almost) every frame. The centre is smoothed so the crop does not jitter with the detector.
    """
    from scipy.ndimage import gaussian_filter1d
    T = len(boxes)
    ok = ~np.isnan(boxes[:, 0])
    if not ok.any():
        raise ValueError('away player never found')
    t = np.arange(T)
    b = np.stack([np.interp(t, t[ok], boxes[ok, i]) for i in range(4)], 1)
    cx = gaussian_filter1d((b[:, 0] + b[:, 2]) / 2, sigma)
    cy = gaussian_filter1d((b[:, 1] + b[:, 3]) / 2, sigma)
    bw, bh = b[:, 2] - b[:, 0], b[:, 3] - b[:, 1]
    aspect = WORK_W / WORK_H
    ch = max(np.percentile(bh, 98) * 1.35, np.percentile(bw, 98) * 1.35 / aspect)
    ch = int(min(ch, H, W / aspect))
    cw = int(round(ch * aspect))
    x0 = np.clip(np.round(cx - cw / 2), 0, W - cw).astype(int)
    y0 = np.clip(np.round(cy - ch / 2), 0, H - ch).astype(int)
    return x0, y0, cw, ch


def crop_work(img, x0, y0, cw, ch, interp=cv2.INTER_LANCZOS4):
    return cv2.resize(img[y0:y0 + ch, x0:x0 + cw], (WORK_W, WORK_H), interpolation=interp)


# ------------------------------------------------------------------------------------------ keys

def iou(a, b):
    u = np.logical_or(a, b).sum()
    return 1.0 if u == 0 else np.logical_and(a, b).sum() / u


def aligned_iou(a, b):
    """IoU after moving b's centre onto a's, so sliding across the crop is not counted as a pose change."""
    if not a.any() or not b.any():
        return float(a.any() == b.any())
    dy, dx = np.round(np.argwhere(a).mean(0) - np.argwhere(b).mean(0)).astype(int)
    return iou(a, np.roll(b, (dy, dx), (0, 1)))


def pick_keys(masks, every=8, min_iou=0.4):
    """Keyframe at least every `every` frames, and sooner when the silhouette changes shape a lot."""
    T = len(masks)
    keys = [0]
    for t in range(1, T):
        if t - keys[-1] >= every or aligned_iou(masks[t], masks[keys[-1]]) < min_iou:
            keys.append(t)
    if keys[-1] != T - 1:
        keys.append(T - 1)
    return keys


def grids(keys, per=GRID_COLS * GRID_ROWS):
    """Split keys into canvases. Every canvas starts with key 0 (the anchor), so all share one look."""
    out = [keys[:per]]
    rest = keys[per:]
    while rest:
        out.append([keys[0]] + rest[:per - 1])
        rest = rest[per - 1:]
    return out


def tile(images):
    canvas = np.zeros((GRID_ROWS * WORK_H, GRID_COLS * WORK_W, 3), np.uint8)
    for i, im in enumerate(images):
        r, c = divmod(i, GRID_COLS)
        canvas[r * WORK_H:(r + 1) * WORK_H, c * WORK_W:(c + 1) * WORK_W] = im
    return canvas


def untile(canvas, n):
    out = []
    for i in range(n):
        r, c = divmod(i, GRID_COLS)
        out.append(canvas[r * WORK_H:(r + 1) * WORK_H, c * WORK_W:(c + 1) * WORK_W].copy())
    return out


# ------------------------------------------------------------------------------------------ guides

def guide_frames(frames, world, plan, fg, handles=None):
    """Working-size guides: the real player (plus racket) over the world crop, so only the player differs.
    With warp handles (src, dst per frame), the player is first bent into the new body shape."""
    x0, y0, cw, ch = plan['x0'], plan['y0'], plan['cw'], plan['ch']
    out = []
    for t in range(len(frames)):
        f = crop_work(frames[t], x0[t], y0[t], cw, ch)
        if handles is not None:
            f = warp_image(f, handles[0][t], handles[1][t])
        f = f.astype(np.float32)
        w = crop_work(world, x0[t], y0[t], cw, ch).astype(np.float32)
        a = cv2.GaussianBlur(fg[t].astype(np.float32), (0, 0), 1.0)[..., None]
        out.append((f * a + w * (1 - a)).astype(np.uint8))
    return np.stack(out)


def edge_map(rgb):
    g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    m = np.hypot(cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1))
    m = cv2.GaussianBlur(m, (0, 0), 1.0)
    return np.repeat(np.clip(m / (np.percentile(m, 99) + 1e-6) * 255, 0, 255).astype(np.uint8)[..., None], 3, 2)


def flow(a, b):
    """Dense flow from frame a to frame b (for each pixel of a, where it is in b)."""
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    return dis.calc(cv2.cvtColor(a, cv2.COLOR_RGB2GRAY), cv2.cvtColor(b, cv2.COLOR_RGB2GRAY), None)


def warp(img, f):
    """Pull img along flow f (computed from the target frame to img's frame)."""
    h, w = f.shape[:2]
    gx, gy = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    return cv2.remap(img, gx + f[..., 0], gy + f[..., 1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def identity_pos():
    gx, gy = np.meshgrid(np.linspace(0, 255, WORK_W), np.linspace(0, 255, WORK_H))
    return np.stack([gx, gy, np.zeros_like(gx)], 2).astype(np.float32)


# ------------------------------------------------------------------------------------------ ebsynth

def _png(d, name, img):
    p = str(Path(d) / name)
    cv2.imwrite(p, np.ascontiguousarray(img[..., ::-1]))
    return p


def ebsynth(d, style, guides, out_name):
    """guides: list of (source, target, weight). Returns the synthesized RGB image."""
    cmd = [EBSYNTH, '-style', _png(d, 'style.png', style), '-backend', BACKEND,
           '-patchsize', '5', '-pyramidlevels', '6', '-searchvoteiters', '12', '-patchmatchiters', '6',
           '-uniformity', '3500', '-extrapass3x3']
    for i, (s, t, w) in enumerate(guides):
        cmd += ['-guide', _png(d, f'g{i}s.png', s), _png(d, f'g{i}t.png', t), '-weight', str(w)]
    out = str(Path(d) / out_name)
    cmd += ['-output', out]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0 or not Path(out).exists():
        raise RuntimeError(f'ebsynth failed: {r.stderr[-800:]}')
    return cv2.imread(out)[..., ::-1]


def run_direction(key_t, styled_key, order, guides, edges, masks3):
    """Synthesize frames in `order` (walking away from key_t) from one styled keyframe."""
    out = {}
    pos_key = identity_pos()
    pos = pos_key.copy()
    prev_t, prev_styled = key_t, styled_key
    with tempfile.TemporaryDirectory() as d:
        for t in order:
            fl = flow(guides[t], guides[prev_t])               # for each pixel of t, where it was in prev
            pos = warp(pos, fl)
            temporal = warp(prev_styled, fl)
            res = ebsynth(d, styled_key, [
                (guides[key_t], guides[t], 2.0),
                (edges[key_t], edges[t], 1.0),
                (masks3[key_t], masks3[t], 2.5),
                (pos_key.astype(np.uint8), pos.clip(0, 255).astype(np.uint8), 1.0),
                (styled_key, temporal, 0.6),
            ], f'o{t}.png')
            out[t] = res
            prev_t, prev_styled = t, res
    return out


def blend(fwd, bwd, a):
    """Mix the forward and backward syntheses of one frame; a = 0 at the earlier key, 1 at the later."""
    return ((1 - a) * fwd.astype(np.float32) + a * bwd.astype(np.float32)).astype(np.uint8)


def save_plan(path, x0, y0, cw, ch, keys, extra=None):
    Path(path).write_text(json.dumps({'x0': [int(v) for v in x0], 'y0': [int(v) for v in y0],
                                      'cw': int(cw), 'ch': int(ch), 'keys': [int(k) for k in keys],
                                      **(extra or {})}))


def load_plan(path):
    p = json.loads(Path(path).read_text())
    p['x0'], p['y0'] = np.array(p['x0']), np.array(p['y0'])
    return p


# ------------------------------------------------------------------------------------ transform mode
# For turning the player into a different character: keep only where the body is (pose skeleton, a
# flat grey silhouette, soft depth), never the real clothes, so SDXL has to invent the outfit.

OP_LIMBS = [(1, 2), (1, 5), (2, 3), (3, 4), (5, 6), (6, 7), (1, 8), (8, 9), (9, 10), (1, 11), (11, 12),
            (12, 13), (1, 0), (0, 14), (14, 16), (0, 15), (15, 17)]
OP_COLORS = [(255, 0, 0), (255, 85, 0), (255, 170, 0), (255, 255, 0), (170, 255, 0), (85, 255, 0), (0, 255, 0),
             (0, 255, 85), (0, 255, 170), (0, 255, 255), (0, 170, 255), (0, 85, 255), (0, 0, 255), (85, 0, 255),
             (170, 0, 255), (255, 0, 255), (255, 0, 170), (255, 0, 85)]
COCO_TO_OP = [0, None, 6, 8, 10, 5, 7, 9, 12, 14, 16, 11, 13, 15, 2, 1, 4, 3]  # None: neck = mid-shoulders


def openpose_map(kp, conf, h, w, thr=0.3, stick=4):
    """COCO-17 keypoints (x, y) + confidences -> OpenPose-18 skeleton image, drawn the way the
    OpenPose ControlNets were trained on (coloured limb ellipses at 60 % over joint dots)."""
    pts = [None] * 18
    for i, c in enumerate(COCO_TO_OP):
        if c is None:
            if conf[5] > thr and conf[6] > thr:
                pts[i] = (kp[5] + kp[6]) / 2
        elif conf[c] > thr:
            pts[i] = kp[c]
    canvas = np.zeros((h, w, 3), np.uint8)
    for i, p in enumerate(pts):
        if p is not None:
            cv2.circle(canvas, (int(p[0]), int(p[1])), stick, OP_COLORS[i], -1)
    for i, (a, b) in enumerate(OP_LIMBS):
        if pts[a] is None or pts[b] is None:
            continue
        (xa, ya), (xb, yb) = pts[a], pts[b]
        length = float(np.hypot(xa - xb, ya - yb))
        angle = float(np.degrees(np.arctan2(ya - yb, xa - xb)))
        poly = cv2.ellipse2Poly((int((xa + xb) / 2), int((ya + yb) / 2)), (int(length / 2), stick), int(angle), 0, 360, 1)
        cur = canvas.copy()
        cv2.fillConvexPoly(cur, poly, OP_COLORS[i])
        canvas = cv2.addWeighted(canvas, 0.4, cur, 0.6, 0)
    return canvas


def flat_silhouette(guide, person, racket):
    """The player as a flat, colourless grey shape (faint shading only); the racket stays real."""
    g = cv2.cvtColor(guide, cv2.COLOR_RGB2GRAY).astype(np.float32)
    grey = np.repeat((0.65 * 128 + 0.35 * g)[..., None], 3, 2)
    m = cv2.GaussianBlur((person & ~racket).astype(np.float32), (0, 0), 1.0)[..., None]
    return (guide * (1 - m) + grey * m).astype(np.uint8)


def guides_at(frames, world, plan, fg, ts, handles=None):
    """Guides for a few frames only (dict t -> image)."""
    sub = {'x0': plan['x0'][ts], 'y0': plan['y0'][ts], 'cw': plan['cw'], 'ch': plan['ch']}
    hs = (handles[0][ts], handles[1][ts]) if handles is not None else None
    g = guide_frames(frames[ts], world, sub, fg[ts], hs)
    return {t: g[i] for i, t in enumerate(ts)}


# ------------------------------------------------------------------------------------- chibi warp
# Video-game proportions: shorter legs and torso, a much bigger head, feet kept on the ground. The real
# crop and its masks are bent so each body keypoint lands on its new place (moving least squares), and
# everything after (keyframes, EbSynth, composite) works on the bent body, so it still moves like the player.

CHIBI = {'leg': 0.6, 'torso': 0.85, 'arm': 0.85, 'head': 1.8, 'widen': 1.15, 'stance': 0.9}
N_HANDLES = 23  # COCO 0..16, then neck, head top, head left, head right, head top-left, head top-right


def pick_pose(boxes, kps, confs, mask):
    """Index of the pose detection that best covers the mask, or None."""
    if len(boxes) == 0 or not mask.any():
        return None
    ys, xs = np.nonzero(mask)
    mb = (xs.min(), ys.min(), xs.max(), ys.max())
    best, score = None, 0.2
    for i, b in enumerate(boxes):
        ix = max(0, min(b[2], mb[2]) - max(b[0], mb[0])) * max(0, min(b[3], mb[3]) - max(b[1], mb[1]))
        u = (b[2] - b[0]) * (b[3] - b[1]) + (mb[2] - mb[0]) * (mb[3] - mb[1]) - ix
        if ix / max(u, 1e-6) > score:
            best, score = i, ix / u
    return best


def smooth_tracks(arr, sigma=1.5, max_gap=6):
    """(T, K, 2) with NaN where missing -> gaps up to max_gap frames filled, smoothed in time, NaN elsewhere."""
    from scipy.ndimage import gaussian_filter1d
    T, K, _ = arr.shape
    out = np.full_like(arr, np.nan)
    t = np.arange(T)
    for k in range(K):
        v = ~np.isnan(arr[:, k, 0])
        if v.sum() < 2:
            continue
        idx = np.where(v)[0]
        near = np.min(np.abs(t[:, None] - idx[None]), 1) <= max_gap
        filled = np.stack([np.interp(t, idx, arr[v, k, d]) for d in range(2)], 1)
        out[:, k] = gaussian_filter1d(filled, sigma, axis=0)
        out[~near, k] = np.nan
    return out


def chibi_handles(kp, mask, p=CHIBI):
    """kp: (17, 2) COCO keypoints with NaN where missing. Returns src, dst (N_HANDLES, 2), NaN where unused."""
    src = np.full((N_HANDLES, 2), np.nan, np.float32)
    dst = src.copy()
    ok = ~np.isnan(kp[:, 0])
    if not ok[[5, 6, 11, 12]].all():
        return src, dst
    hip, neck = (kp[11] + kp[12]) / 2, (kp[5] + kp[6]) / 2
    yy, xx = np.nonzero(mask)
    ank = [kp[i, 1] for i in (15, 16) if ok[i]]
    g = max(ank) if ank else (yy.max() if len(yy) else hip[1] + 1.2 * (hip[1] - neck[1]))
    cx = hip[0]

    def leg(q):
        return np.array([cx + (q[0] - cx) * p['stance'], g - (g - q[1]) * p['leg']])
    hip2 = leg(hip)

    def torso(q):
        return hip2 + np.array([(q[0] - hip[0]) * p['widen'], (q[1] - hip[1]) * p['torso']])
    for i in (11, 12, 13, 14, 15, 16):
        if ok[i]:
            src[i], dst[i] = kp[i], leg(kp[i])
    for i in (5, 6):
        src[i], dst[i] = kp[i], torso(kp[i])
    for s, chain in ((5, (7, 9)), (6, (8, 10))):
        for i in chain:
            if ok[i]:
                src[i], dst[i] = kp[i], dst[s] + (kp[i] - kp[s]) * p['arm']
    neck2 = torso(neck)
    src[17], dst[17] = neck, neck2
    hv = [i for i in range(5) if ok[i]]
    hc = kp[hv].mean(0) if hv else neck + np.array([0, -0.35 * (hip[1] - neck[1])])
    # Scale the head about the chin and sit the chin on the shoulders: game characters have no neck.
    chin = neck + 0.45 * (hc - neck)

    def head(q):
        return neck2 + (q - chin) * p['head']
    for i in hv:
        src[i], dst[i] = kp[i], head(kp[i])
    if len(yy):
        band = (np.abs(xx - hc[0]) < max(5.0, 0.3 * abs(kp[5, 0] - kp[6, 0]))) & (yy < neck[1])
        if band.any():
            top = np.array([hc[0], yy[band].min()], np.float32)
            r = 0.55 * max(8.0, chin[1] - top[1])
            mid = (top[1] + chin[1]) / 2
            d = 0.7 * r
            for k, q in ((18, top), (19, np.array([hc[0] - r, mid])), (20, np.array([hc[0] + r, mid])),
                         (21, np.array([hc[0] - d, mid - d])), (22, np.array([hc[0] + d, mid - d]))):
                src[k], dst[k] = q, head(q)
    return src, dst


def mls_backward_map(src, dst, h, w, step=2):
    """Affine moving-least-squares warp (Schaefer et al. 2006) taking handles src -> dst, as cv2.remap maps:
    for every output pixel, where to read in the source. Solved with handles dst -> src, on a coarse grid."""
    gx, gy = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    ok = ~np.isnan(src[:, 0]) & ~np.isnan(dst[:, 0])
    if ok.sum() < 4:
        return gx, gy
    p, q = dst[ok].astype(np.float32), src[ok].astype(np.float32)
    sx, sy = np.meshgrid(np.arange(0, w, step, dtype=np.float32), np.arange(0, h, step, dtype=np.float32))
    v = np.stack([sx.ravel(), sy.ravel()], 1)
    wt = 1.0 / (((v[:, None] - p[None]) ** 2).sum(2) + 1.0) ** 2   # alpha = 2: each handle acts locally
    wt = wt / wt.sum(1, keepdims=True)  # per-pixel weights sum to 1, so the 2x2 solve is scale-free
    ps, qs = wt @ p, wt @ q
    ph, qh = p[None] - ps[:, None], q[None] - qs[:, None]
    A = np.einsum('nk,nki,nkj->nij', wt, ph, ph) + 1e-3 * np.eye(2, dtype=np.float32)
    B = np.einsum('nk,nki,nkj->nij', wt, ph, qh)
    f = np.einsum('ni,nij->nj', v - ps, np.linalg.solve(A, B)) + qs
    mx = cv2.resize(f[:, 0].reshape(sx.shape), (w, h), interpolation=cv2.INTER_LINEAR)
    my = cv2.resize(f[:, 1].reshape(sx.shape), (w, h), interpolation=cv2.INTER_LINEAR)
    return mx.astype(np.float32), my.astype(np.float32)


def warp_image(img, src, dst, interp=cv2.INTER_LINEAR):
    h, w = img.shape[:2]
    mx, my = mls_backward_map(src, dst, h, w)
    return cv2.remap(img, mx, my, interp, borderMode=cv2.BORDER_REPLICATE)


def load_masks(rd):
    """fg, racket and (if the body is warped) the warp handles, from restyle/fg.npz."""
    d = np.load(Path(rd) / 'fg.npz')
    handles = (d['hsrc'], d['hdst']) if 'hsrc' in d.files else None
    return d['fg'], d['racket'], handles


def handles_pose(dst):
    """OpenPose skeleton keypoints from the warped (destination) handles."""
    kp = np.nan_to_num(dst[:17].astype(np.float64))
    conf = (~np.isnan(dst[:17, 0])).astype(np.float64)
    return kp, conf


# --------------------------------------------------------------------------------------- pixel pass

def palette_from(samples, k=32, seed=0):
    samples = samples.reshape(-1, 3).astype(np.float32)
    rng = np.random.default_rng(seed)
    samples = samples[rng.choice(len(samples), min(len(samples), 40000), replace=False)]
    crit = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.5)
    _, _, centers = cv2.kmeans(samples, k, None, crit, 3, cv2.KMEANS_PP_CENTERS)
    return centers


def pixelate(img, block, palette):
    """16-bit look: blocks on a grid fixed to the frame (so they do not crawl), colours snapped to a palette."""
    H, W = img.shape[:2]
    small = cv2.resize(img.astype(np.float32), (W // block, H // block), interpolation=cv2.INTER_AREA)
    flat = small.reshape(-1, 3)
    idx = ((flat[:, None, :] - palette[None]) ** 2).sum(2).argmin(1)
    small = palette[idx].reshape(small.shape)
    return cv2.resize(small, (W, H), interpolation=cv2.INTER_NEAREST)
