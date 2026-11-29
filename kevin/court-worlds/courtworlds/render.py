"""Two-world composite.

Order of layers, back to front:
  1. real frame and world image, joined at the split line with Laplacian (multi-band) blending
  2. shadows of the away player carried onto the world
  3. the away player: restyled from keyframes (EbSynth), an AI character (Wan2.2-Animate), or the real player
     recoloured to the world's light
  4. small moving things on the away side (the ball or shuttle), kept real with a soft glow
  5. the real net
  6. the home player, always real
"""
import json

import cv2
import numpy as np

from . import geometry, media, players, restyle

LEVELS = 5


def gauss_pyr(img, n=LEVELS):
    out = [img]
    for _ in range(n - 1):
        out.append(cv2.pyrDown(out[-1]))
    return out


def lap_pyr(img, n=LEVELS):
    g = gauss_pyr(img, n)
    out = []
    for i in range(n - 1):
        up = cv2.pyrUp(g[i + 1], dstsize=(g[i].shape[1], g[i].shape[0]))
        out.append(g[i] - up)
    out.append(g[-1])
    return out


def collapse(pyr):
    img = pyr[-1]
    for lev in reversed(pyr[:-1]):
        img = cv2.pyrUp(img, dstsize=(lev.shape[1], lev.shape[0])) + lev
    return img


def fit_color_map(src, dst, mask, n=40000, seed=0):
    """Affine colour map src -> dst (3x4), least squares over pixels inside mask."""
    ys, xs = np.nonzero(mask)
    rng = np.random.default_rng(seed)
    pick = rng.choice(len(xs), min(n, len(xs)), replace=False)
    a = np.concatenate([src[ys[pick], xs[pick]].astype(np.float64), np.ones((len(pick), 1))], 1)
    b = dst[ys[pick], xs[pick]].astype(np.float64)
    lam = 1e-3 * len(pick)
    m = np.linalg.solve(a.T @ a + lam * np.eye(4), a.T @ b + lam * np.vstack([np.eye(3), np.zeros((1, 3))]))
    return m  # (4, 3)


def apply_color_map(img, m):
    flat = img.reshape(-1, 3).astype(np.float32)
    out = flat @ m[:3].astype(np.float32) + m[3].astype(np.float32)
    return out.reshape(img.shape).clip(0, 255)


def soft(mask, sigma=1.2):
    return cv2.GaussianBlur(mask.astype(np.float32), (0, 0), sigma)


def over(base, layer, alpha):
    a = alpha[..., None]
    return base * (1 - a) + layer * a


def load_character(jd):
    """AI character frames and alpha in frame coordinates, from character/ (see app.character)."""
    cdir = jd / 'character'
    box = json.loads((cdir / 'crop.json').read_text())
    rgb, _ = media.read_frames(cdir / 'char.mp4')
    alpha, _ = media.read_frames(cdir / 'char_alpha.mp4')
    return box, rgb, alpha[..., 0].astype(np.float32) / 255


def load_styled(jd):
    """Restyled player crops, their player + racket masks and the crop plan (see restyle.py)."""
    rd = jd / 'restyle'
    rgb, _ = media.read_frames(rd / 'styled.mp4')
    fg, racket, handles = restyle.load_masks(rd)
    return restyle.load_plan(rd / 'plan.json'), rgb, fg, racket, handles


def render(jd, world_path, out_path, mode='tint', seam_sigma=4.0, progress=None, real_racket=0.8):
    frames, fps = media.read_frames(jd / 'input.mp4')
    T, H, W, _ = frames.shape
    labels = np.load(jd / 'labels.npz')['labels']
    plate = cv2.imread(str(jd / 'plate.png'))[..., ::-1].astype(np.float32)
    world = cv2.imread(str(world_path))[..., ::-1]
    world = cv2.resize(world, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32)
    split = json.loads((jd / 'split.json').read_text())
    p1, p2, home = split['p1'], split['p2'], split['home_sign']
    netp = jd / 'net_mask.png'
    net = cv2.imread(str(netp), 0) > 127 if netp.exists() else np.zeros((H, W), bool)

    tracks = players.load_tracks(jd)
    home_lab, away_lab, _ = players.pick_players(tracks, p1, p2, home, T)
    away_side = geometry.side_mask(H, W, p1, p2, -home)

    # Seam: blend real and world in frequency bands along a slightly softened side mask.
    m_soft = cv2.GaussianBlur(away_side, (0, 0), seam_sigma)
    gm = gauss_pyr(m_soft)
    wl = lap_pyr(world)
    colour = fit_color_map(plate, world, away_side > 0.5)
    net_alpha = soft(cv2.dilate(net.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0, 0.8)
    char = load_character(jd) if mode == 'ai' else None
    styled = load_styled(jd) if mode == 'styled' else None
    block = int(styled[0].get('pixel', 0)) if styled is not None else 0
    if block:
        # one palette for the whole clip (world side + the character), so colours never jump
        samples = [world[away_side > 0.5]] + [im[fgm] for im, fgm in zip(styled[1][::15], styled[2][::15]) if fgm.any()]
        palette = restyle.palette_from(np.concatenate(samples, 0), k=32)
        pix_mask = cv2.GaussianBlur(away_side, (0, 0), 2.0)
    glow_col = np.array([255, 244, 214], np.float32)
    plate_lum = cv2.cvtColor(plate.astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)

    writer = media.VideoWriter(out_path, W, H, fps, audio_from=jd / 'input.mp4')
    for t in range(T):
        f = frames[t].astype(np.float32)
        fl = lap_pyr(f)
        out = collapse([g[..., None] * a + (1 - g[..., None]) * b for g, a, b in zip(gm, wl, fl)])

        lab = labels[t]
        away_m = (lab == away_lab) if away_lab else np.zeros((H, W), bool)
        home_m = (lab == home_lab) if home_lab else np.zeros((H, W), bool)
        people = lab > 0

        # Shadows near the away player: darken the world by how much darker the frame is than the plate.
        if away_m.any():
            near = cv2.dilate(away_m.astype(np.uint8), np.ones((61, 61), np.uint8)) > 0
            near &= ~cv2.dilate(people.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
            lum = cv2.cvtColor(frames[t], cv2.COLOR_RGB2GRAY).astype(np.float32)
            ratio = np.clip((lum + 8) / (plate_lum + 8), 0.35, 1.0)
            ratio = np.where(ratio > 0.88, 1.0, ratio)
            dark = cv2.GaussianBlur((1 - ratio) * near * away_side, (0, 0), 2.0)
            out *= (1 - dark)[..., None]

        # The away player.
        if styled is not None:
            plan, rgb, fg, rk, hs = styled
            x0, y0, cw, ch = plan['x0'][t], plan['y0'][t], plan['cw'], plan['ch']
            interp = cv2.INTER_AREA if cw < rgb.shape[2] else cv2.INTER_CUBIC
            s_rgb = cv2.resize(rgb[t], (cw, ch), interpolation=interp).astype(np.float32)
            a = cv2.resize(soft(fg[t], 1.0), (cw, ch), interpolation=cv2.INTER_LINEAR)
            region = out[y0:y0 + ch, x0:x0 + cw]
            region[:] = over(region, s_rgb, a)
            if real_racket > 0 and rk[t].any():
                # The real racket on top, lit like the world, so it is always there and in the right place.
                r_a = cv2.resize(soft(rk[t], 0.8), (cw, ch), interpolation=cv2.INTER_LINEAR) * real_racket
                real = (0.65 * apply_color_map(f, colour) + 0.35 * f)[y0:y0 + ch, x0:x0 + cw]
                if hs is not None:  # the body was bent, so bend the real racket the same way
                    rw = restyle.warp_image(cv2.resize(real, (rgb.shape[2], rgb.shape[1])), hs[0][t], hs[1][t])
                    real = cv2.resize(rw, (cw, ch))
                region[:] = over(region, real, r_a)
        elif char is not None:
            box, rgb, alpha = char
            x0, y0, x1, y1 = box['x0'], box['y0'], box['x1'], box['y1']
            if t < len(rgb):
                region = out[y0:y1, x0:x1]
                out[y0:y1, x0:x1] = over(region, rgb[t].astype(np.float32), alpha[t])
        elif away_m.any():
            # Recolour toward the world's light but keep some of the real contrast, so small players stay solid.
            tinted = 0.65 * apply_color_map(f, colour) + 0.35 * f
            out = over(out, tinted, soft(away_m, 0.7))

        # Small moving things on the away side: ball, shuttle. Real pixels with a soft glow.
        diff = np.abs(f - plate).sum(2) > 60
        diff &= ~cv2.dilate(people.astype(np.uint8), np.ones((9, 9), np.uint8)).astype(bool)
        diff &= away_side > 0.5
        n, cc, stats, _ = cv2.connectedComponentsWithStats(diff.astype(np.uint8), 8)
        small = np.zeros((H, W), np.float32)
        for i in range(1, n):
            if 3 <= stats[i, cv2.CC_STAT_AREA] <= 500:
                small[cc == i] = 1
        if small.any():
            glow = cv2.GaussianBlur(small, (0, 0), 5) * 0.9
            out = over(out, np.broadcast_to(glow_col, out.shape), np.clip(glow, 0, 1))
            out = over(out, f, soft(small, 0.7))

        if block:
            out = over(out, restyle.pixelate(out, block, palette), pix_mask)

        # Real net, then the real home player in front of everything.
        out = over(out, f, net_alpha)
        if home_m.any():
            out = over(out, f, soft(home_m, 0.8))
        writer.write(out.clip(0, 255))
        if progress and t % 30 == 0:
            progress(t, T)
    writer.close()
    return {'home': home_lab, 'away': away_lab}
