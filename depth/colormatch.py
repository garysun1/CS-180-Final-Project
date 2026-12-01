"""Local, bounded colour matching for objects placed in a restyled scene.

The real and restyled backgrounds are pixel-aligned, so comparing their colour
statistics around a spot says how the style changed the light there. That
change is applied to the object in Lab space (Reinhard-style transfer):

  lightness  shifted to the local styled mean, contrast scaled by the local ratio
  colour     shifted by the local tint, saturation scaled by one global ratio

Every gain is clamped, so a strong style cannot crush the object to black or
flat colour the way an unconstrained colour matrix does.
"""
import cv2
import numpy as np


def _lab(bgr):
    return cv2.cvtColor(np.clip(bgr, 0, 255).astype(np.float32) / 255, cv2.COLOR_BGR2Lab)


def _bgr(lab):
    return np.clip(cv2.cvtColor(lab.astype(np.float32), cv2.COLOR_Lab2BGR), 0, 1) * 255


class LocalColorMatch:
    def __init__(self, real, styled, sigma=90, scale=0.25,
                 contrast=(0.45, 1.6), saturation=(0.35, 1.3), min_light=14.0):
        self.scale = scale
        self.min_light = min_light
        small = lambda im: cv2.resize(im, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        lr, ls = _lab(small(real)), _lab(small(styled))
        s = sigma * scale
        blur = lambda x: cv2.GaussianBlur(x, (0, 0), s)
        self.mu_r, self.mu_s = blur(lr), blur(ls)
        sd = lambda x, mu: np.sqrt(np.maximum(blur(x[..., 0] ** 2) - mu[..., 0] ** 2, 1e-4))
        self.gain = np.clip(sd(ls, self.mu_s) / sd(lr, self.mu_r), *contrast)
        chroma = lambda x: np.sqrt(x[..., 1].var() + x[..., 2].var())
        self.sat = float(np.clip(chroma(ls) / max(chroma(lr), 1e-3), *saturation))

    def apply(self, bgr, at, strength=1.0):
        """Restyle bgr (float or uint8, any shape x3) as if standing at pixel `at` = (x, y)."""
        h, w = self.gain.shape
        x = int(np.clip(at[0] * self.scale, 0, w - 1))
        y = int(np.clip(at[1] * self.scale, 0, h - 1))
        mr, ms, g = self.mu_r[y, x], self.mu_s[y, x], self.gain[y, x]
        shape = bgr.shape
        lab = _lab(bgr.reshape(-1, 1, 3))
        out = np.empty_like(lab)
        out[..., 0] = (lab[..., 0] - mr[0]) * g + ms[0]
        out[..., 1:] = lab[..., 1:] * self.sat + (ms[1:] - self.sat * mr[1:])
        # keep the object readable: lift it if the style would bury it in black
        lift = max(self.min_light - float(np.percentile(out[..., 0], 90)), 0)
        out[..., 0] += lift
        res = _bgr(out).reshape(shape)
        src = np.asarray(bgr, np.float32)
        return src + strength * (res - src)
