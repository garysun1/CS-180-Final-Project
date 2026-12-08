#!/usr/bin/env python3
"""Worlds v12 talk cut, "The woman in the black coat" (round 3: picture-only fixes after the two round-2 critics).

Builds, from the captures only:
  out/worlds_v12_talk.mp4        silent master, 1920x1080, 30 fps, H.264 CRF 18, yuv420p, +faststart
  out/worlds_v12_talk_guide.mp4  the same picture, narration burned in at the planned times, timecode in a corner
  out/worlds_v12_talk_720.mp4    1280x720 of the master
  out/sheet.jpg                  one frame per second with its timecode
  out/edl.json                   every shot: in/out, source, clip times, crops, labels, what the edit added
  out/narration_for_jonah.md     the narration with timecodes, pace and recording notes
  out/credits_live_slide.txt     the full credits and kept failures, for the live slide and the 12/15 post

Run:  python3 edit.py            (everything)
      python3 edit.py --qa       (also writes QA stills to work/qa)
      python3 edit.py --frames 0,300,900  (only writes those master frames to work/qa, no video)

Sources: cap2/ (round-2 capture: hand with the Edge set to Sharp on camera, the walk, How it works at clip 37.3),
cap/mistake and cap/mistake_filmed (People and Filmed layers at 15.75-16.45), plaza.mp4, and the old app's take
v11/takes/chalk (f0000, f0039-f0068).

Rules kept here: people are shown as filmed; nothing in a capture is patched, retouched or hidden (no circle's stroke
crosses a cut-out error); the motion the edit adds is two slow push-ins (the opening, the walk); every other added thing
(crops, holds, labels, the cursor, the rule card, the circles, the darkened end frame) is on a label, on the end card or
in edl.json and credits_live_slide.txt. Round 3 moves no narration phrase: every NARRATION time is as in round 2.
"""
import json
import math
import os
import re
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

FILM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))          # .../v12/film
V12 = os.path.dirname(FILM)
SCRATCH = os.path.dirname(V12)
CAP = os.path.join(FILM, 'cap')            # round 1: the People / Filmed layer stills at 15.75-16.45 (unchanged)
CAP2 = os.path.join(FILM, 'cap2')
CAP3 = os.path.join(FILM, 'cap3')          # 8 Dec: the customisation beat (depth click, brush), capscripts3/capture3.cjs          # round 2: hand (Sharp on camera), walk, How it works at 37.3
OUT = os.path.join(FILM, 'out')
WORK = os.path.join(FILM, 'work')
FONTS = os.path.join(FILM, 'tools', 'fonts')
PLAZA = os.path.join(V12, 'main', 'site', 'media', 'plaza.mp4')
BEFORE = os.path.join(SCRATCH, 'v11', 'takes', 'chalk')
MONO = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'

W, H, FPS = 1920, 1080, 30
PIC_X0, PIC_W = 240, 1440          # the 4:3 picture inside a 1920x1080 page in Present (and in our pillarbox)
SRC_SCALE = PIC_W / 768            # page px per plaza px (1.875)


# ---------------------------------------------------------------------------------------------- timeline
# Frame counts at 30 fps. One 10-fps clip frame = 3 output frames (1x speed).
B1_CLIP = (241, 295)               # plaza.mp4 frames 241..294 = clip 24.1-29.5; the last one is the 29.40 frame
B1_PUSH = (1.90, 5.30)             # push-in (master s) from the full picture to the Before crop, then held (r3: from 1.90)
# Before: hold the first frame, play the old app's take at 1x (one take frame per output frame), hold the glitch.
# r3: the play starts at f0024, so the erased stripe is seen sliding down onto her (it enters the crop at about f30 and
# passes her at f36-f37); the small jump at f36-f37 is the slow-motion crossing our script turned off (on the label).
B2_PARTS = [('hold', 0, 85), ('play', 24, 68), ('hold', 68, 95)]
B3_N = 114                                                     # rule card, 3.8 s
B4_HAND = (45, 244)                                            # cap2 hand f0045..f0243
B5_WALK = (2, 82)                                              # cap2 present_walk f0002..f0081 = clip 29.4..37.3
# 8 Dec: after the walk, a fresh start on the same frame: one Depth click (Ukiyo-e), the Brush (Van Gogh on the building),
# then the clip plays 29.4..32.4. Editor frames one per output frame; the play's clip frames held 3 each (1x).
CUSTOM = {f['i']: f for f in json.load(open(os.path.join(CAP3, 'custom', 'manifest.json')))['frames']}
CUSTOM_PLAY = next(i for i, f in sorted(CUSTOM.items()) if f['event'] == 'play')
B5C_SEQ = list(range(CUSTOM_PLAY)) + [i for i in range(CUSTOM_PLAY, len(CUSTOM)) for _ in range(3)]
B6_HOLDS = [('f0003', 66, 'Filmed'), ('f0004', 54, 'Empty scene'), ('f0005', 78, 'The world'),
            ('f0006', 75, 'People'), ('f0007', 45, 'Result')]
# Kept mistake: (folder, still, frames, clip s). Filmed reference, then the People layer, same 2x crop.
# r3: the Filmed reference is up 1.5 s with a ring round her; the 0.7-s Filmed 16.35 flash is gone. Cuts at 43.43 (on
# "our cut-out", before "drops her"), 44.83 ("one frame", unchanged) and 45.73 ("and breaks her").
B7_HOLDS = [('mistake_filmed', 'f0000', 45, 15.75), ('mistake', 'f0000', 42, 15.75), ('mistake', 'f0001', 27, 15.85),
            ('mistake', 'f0003', 93, 16.35)]
TOTAL = 1620 + len(B5C_SEQ)                                    # 54.0 s + the 8 Dec beat; the end card takes what is left

BEATS = [
    ('B1', 'Filmed', (B1_CLIP[1] - B1_CLIP[0]) * 3),
    ('B2', 'Before', sum(p[-1] if p[0] == 'hold' else p[2] - p[1] + 1 for p in B2_PARTS)),
    ('B3', 'The rule', B3_N),
    ('B4', 'The hand', B4_HAND[1] - B4_HAND[0]),
    ('B5', 'The walk', (B5_WALK[1] - B5_WALK[0]) * 3),
    ('B5C', 'Your own seams', len(B5C_SEQ)),
    ('B6', 'How it works', sum(h[1] for h in B6_HOLDS)),
    ('B7', 'The kept mistake', sum(h[2] for h in B7_HOLDS)),
]
BEATS.append(('B8', 'End card', TOTAL - sum(n for _, _, n in BEATS)))
STARTS = {}
_acc = 0
for _id, _name, _n in BEATS:
    STARTS[_id] = (_acc, _acc + _n)
    _acc += _n
assert _acc == TOTAL


def t_of(f):
    return f / FPS


def T(bid, offset_s=0.0):
    return t_of(STARTS[bid][0]) + offset_s


HAND_MAN = json.load(open(os.path.join(CAP2, 'manifest.json')))
HAND = {f['i']: f for f in HAND_MAN['shots']['hand']['frames_list']}
WALK = {f['i']: f for f in HAND_MAN['shots']['present_walk']['frames_list']}


def hand_t(i):
    """Master time of hand frame i."""
    return T('B4', (i - B4_HAND[0]) / FPS)


def walk_t(clip):
    """Master time at which the walk shows clip time `clip` (clip 29.4 is the first frame)."""
    return T('B5', (clip - 29.4))


# Narration. Wording: the team's draft with the fact check's fixes and the critics' fixes (see changes.md).
# Each phrase lands on its shot; times are seconds on the master.
NARRATION = [
    ('L1', 'This is OpenCV\'s sample video.', 0.10, 2.15),
    ('L1', 'You might\'ve seen her in an OpenCV tutorial.', 2.35, 5.25),
    ('L2', 'Until December 5th, our app drew her in chalk,', 5.55, 8.65),
    ('L2', 'and glitched her on purpose when she stepped back onto the chalk.', 8.85, 12.75),
    ('L3', 'Then we made a rule: everything that moves stays as filmed.', 12.95, 16.55),
    ('L4', 'Same moment, new app.', 16.85, 17.95),   # 7 Dec eve: 'today' no longer matched the hosted site
    ('L4', 'One line across the lawn,', 18.25, 19.85),
    ('L4', 'and past it the plaza is chalk.', 23.50, 25.80),
    ('L5', 'She walks over the line, as filmed.', 28.90, 31.20),
    ('L6', 'Take the median of the video and everyone disappears.', 31.40, 34.70),
    ('L6', 'Stable Diffusion paints that empty plaza once.', 35.40, 37.80),
    ('L6', 'We cut her out of every frame', 38.00, 40.30),
    ('L6', 'and put her back.', 40.50, 41.65),
    ('L7', 'Earlier in the clip, our cut-out drops her for one frame', 42.05, 45.45),
    ('L7', 'and breaks her into pieces for two more.', 45.65, 48.40),
]
DRAFT_WORDS = 105
_D = len(B5C_SEQ) / FPS                                         # 8 Dec: L6 and L7 move by the new beat's length
NARRATION = [(l, t, round(a + _D, 2), round(b + _D, 2)) if a >= T('B5C') - 0.05 else (l, t, a, b) for l, t, a, b in NARRATION]
_i = max(i for i, n in enumerate(NARRATION) if n[2] < T('B5C'))
NARRATION[_i + 1:_i + 1] = [
    ('L5', 'Or click once, and everything farther away turns.', round(T('B5C', 0.30), 2), round(T('B5C', 2.55), 2)),
    ('L5', 'Or paint it on by hand.', round(T('B5C', 2.85), 2), round(T('B5C', 4.55), 2)),
    ('L5', 'No prompt to write, and people still walk through as filmed.', round(T('B5C', 5.30), 2), round(T('B5C', 8.70), 2)),
]

LABEL_FILMED = ['Filmed · OpenCV sample video']                 # r3: top left (she is at the bottom at 0-2 s)
LABEL_BEFORE = ['Before: our app until 5 Dec', 'Our script set the chalk, erased stripes',
                'back to the film, slow motion turned off']
LABEL_HAND = ['Our editor, 6 Dec build · cursor scripted',   # 8 Dec: was 'Today, in our editor' (site changed 7 Dec)
               'Off camera, first: we deleted the grass world the scene opens with']
LABEL_WALK = ['Our editor, 6 Dec build · captured frame by frame']
LABEL_CUSTOM = ['Our editor, 6 Dec build · cursor scripted', 'A fresh start on the same frame; Depth and Ukiyo-e picked off camera']
LABEL_CUSTOM_PLAY = ['Our editor, 6 Dec build · captured frame by frame', 'The clip plays from the same frame']
CUSTOM_LABEL_XY = (216, 990)       # 8 Dec: bottom left of the editor's picture (the brush works at the top)
LABEL_PEOPLE = ['Cut-outs: YOLO11 + SAM 2.1, made offline']   # r3: who made the cut-outs (commit 66fb7ea)
WALK_LABEL_S = 3.0                 # the walk's label is up for its first 3 s, then leaves her feet clear for the push


def clip_ref(clip):
    """'clip 15.7 s (frame 157)': written as on the live slide (clip frame n = clip n/10 to (n+1)/10 s)."""
    n = int(round(clip * 10 - 0.5))
    return f'clip {n / 10:.1f} s (frame {n})'


def label_mistake(folder, clip):
    if folder == 'mistake_filmed':
        return ['Filmed · red = our person mask', clip_ref(clip)]
    return ['Kept as is: our cut-outs', clip_ref(clip)]


CARD = dict(date='5 Dec', quote='“everything that moves stays as filmed”', quote2='“…so no restyle distorts them”',
            source='from our commit 2fe001e, title and message')

END_TITLE = 'Worlds · Jonah, Gary, Kevin, Lucas · CS 180 · Fall 2026'
END_LINES = [                                                  # (text, size, grey): two credit lines, then fine print
    ('Today, people are shown as filmed: YOLO11 + SAM 2.1 cut-outs, made offline.', 34, 240),
    ('The chalk: one Stable Diffusion 1.5 image of the empty plaza, made once, offline.', 34, 240),
    ('Kept as is: the grass rim at her feet. Captured frame by frame from a local copy of our site.', 30, 206),
    ('Added in the edit: cursor, crops, push-ins, holds, labels, card, circles, dark band.', 30, 206),
]

# ---- crops and moves
# Opening push-in: from the full pillarboxed picture to the Before crop (2x), so the cut to Before is a match cut.
# In plaza px on a black-padded 1024x576 source (128 px each side): full frame -> the Before box.
PAD = 128
B1_BOX_A = (0.0, 0.0, 1024.0, 576.0)
B1_BOX_B = (0.087 * 768 + PAD, 288.0, 0.087 * 768 + PAD + 512, 576.0)
# Before: one 2x crop (canvas x 0.087-0.753, y 0.50-1.00 of the 768x576 take) for every frame.
BEFORE_BOX = (0.087 * 768, 0.50 * 576, 0.087 * 768 + 512, 0.50 * 576 + 288)
# Walk: from P the Present page is cropped to fill 16:9 (canvas x 0-1, y 0.24-0.99, 1.33x). One push-in about the
# picture's top-left corner (canvas 0, 0.24), log scale, cosine ease, over clip 32.5-36.0, to 2x (canvas x 0-0.667,
# y 0.24-0.74), held to the end. The box keeps canvas y 0.24 in frame throughout, so the one-frame cut-out dropout of
# the walker behind the lamp post at clip 34.8 (canvas y 0.25-0.36) stays in frame (not cropped out).
WALK_Y0 = 0.24
WALK_A = (PIC_X0, WALK_Y0 * 1080, PIC_W)                    # x0, y0, width in page px (1.333x)
WALK_B = (PIC_X0, WALK_Y0 * 1080, PIC_W / 1.5)              # 2x
PUSH_T0, PUSH_T1 = 32.5, 36.0
# Mistake: 2x crop of the layer page, x 720-1680, y 540-1080 (canvas x 0.333-1.0, y 0.5-1.0).
MISTAKE_BOX = (720, 540, 1680, 1080)
# The circles: plain yellow ellipses, each drawn on over 0.4 s (clockwise from the upper left), then held. Output px;
# rx is the horizontal semi-axis, ry the vertical one, rot (degrees) tilts the top to the right. Fitted in QA so that no
# stroke crosses a cut-out error: the stroke of each one was checked against the people masks of the frames it is on.
# The leg circle on 16.35 s: her lower legs, the gap and the detached foot piece. The piece reaches the bottom of the
# frame, so the circle runs off the frame bottom on both sides of it rather than through it (r2's crossed its bottom).
CIRCLE = dict(cx=1455, cy=962, rx=258, ry=150, rot=0.0, t0=None, dur=0.40, width=6, color=(255, 212, 64))
CIRCLE_T_AFTER_CUT = 0.87          # s after the cut to People 16.35 (45.73), so it still lands at 46.60, on "pieces"
# r3: where she is on Filmed 15.75; it stays put on our cut-outs 15.75 (empty but for the man and the sliver of her coat
# his cut-out took) and 15.85 (she is back inside it), and goes at the cut to 16.35. Tilted with her stride; it encloses
# her in all three frames and the sliver, and runs off the frame bottom, where her front foot touches it.
# It must cross the man in red (he overlaps her); it crosses his head and jacket, never her, the sliver or any green
# cut-out fringe (checked on all three frames).
RING_HER = dict(cx=1645, cy=850, rx=195, ry=350, rot=14.0, t0=None, dur=0.40, width=6, color=(255, 212, 64))
# r3: her on the How-it-works People and Result layers (one of nine small figures), clear of the walker above her.
RING_HOW = dict(cx=400, cy=547, rx=66, ry=108, rot=-4.0, t0=None, dur=0.40, width=6, color=(255, 212, 64))
RING_T_AFTER_CUT = 0.17

MARGIN = 264                     # left edge of labels, card and end card (24 px inside the pillarboxed picture)
LABEL_BOTTOM = 1040               # bottom edge of the bottom-left labels
B1_LABEL_TOP = 32                 # r3: the opening's label sits top left, over the building, clear of her (bottom centre)
BEFORE_LABEL_BOTTOM = 1070        # r3: three tight lines, low, so the box only touches the bottom of the old app's ring
WALK_LABEL_BOTTOM = 1056          # r3: one 42-px line, low, clear of her feet (about y 955 at the walk's start)
HAND_LABEL_XY = (216, 88)         # r3: top left of the editor's picture (192, 64), clear of her feet and the drag


# ---------------------------------------------------------------------------------------------- helpers
_fonts = {}


def font(weight, size):
    key = (weight, size)
    if key not in _fonts:
        path = MONO if weight == 'mono' else os.path.join(FONTS, f'InstrumentSans-{weight}.ttf')
        _fonts[key] = ImageFont.truetype(path, size)
    return _fonts[key]


def ws_extra(f):
    return round(0.08 * f.size)                                  # Instrument Sans has a narrow word space


def text_len(f, s):
    words_ = s.split(' ')
    return sum(f.getlength(w_) for w_ in words_) + (len(words_) - 1) * (f.getlength(' ') + ws_extra(f))


def draw_text(d, xy, s, f, fill):
    """Left-baseline text with a little extra word spacing."""
    x, y = xy
    sp = f.getlength(' ') + ws_extra(f)
    for w_ in s.split(' '):
        d.text((x, y), w_, font=f, fill=fill, anchor='ls')
        x += f.getlength(w_) + sp
    return x


def load(path):
    im = Image.open(path)
    im.load()
    return im.convert('RGB')


def ease(u):
    u = min(1.0, max(0.0, u))
    return 0.5 - 0.5 * math.cos(math.pi * u)


def crop_to_frame(im, box):
    return im.resize((W, H), Image.LANCZOS, box=tuple(float(v) for v in box))


def zoom_box(a, b, s):
    """Box between a and b (x0, y0, x1, y1) at progress s: log-scale zoom about the boxes' common fixed point."""
    wa, wb = a[2] - a[0], b[2] - b[0]
    if abs(wa - wb) < 1e-6:
        return a
    fx = (a[0] / wa - b[0] / wb) / (1 / wa - 1 / wb)
    fy = (a[1] / wa - b[1] / wb) / (1 / wa - 1 / wb)          # (both boxes are 16:9, so the same ratio works for y)
    w = wa * (wb / wa) ** s
    k = w / wa
    x0, y0 = fx - (fx - a[0]) * k, fy - (fy - a[1]) * k
    return (x0, y0, x0 + w, y0 + w * 9 / 16)


LABEL_MAIN, LABEL_SECOND = (500, 42), (400, 34)                # r3: was 30 / 24 px (cap height 30 / 25 px now)


def label_layer(lines, bottom=None, top=None, x=None, tight=False):
    """Plain label: white text on a translucent dark band, bottom-left (or top-left with `top`). Returns (RGBA, (x, y))."""
    specs = [(lines[0], font(*LABEL_MAIN), (255, 255, 255))]
    for ln in lines[1:]:
        specs.append((ln, font(*LABEL_SECOND), (235, 235, 235)))
    pad_x, pad_y, gap = (16, 8, 4) if tight else (16, 11, 7)
    widths = [text_len(f, t) for t, f, _ in specs]
    heights = [sum(f.getmetrics()) for _, f, _ in specs]
    bw = int(math.ceil(max(widths))) + 2 * pad_x
    bh = sum(heights) + gap * (len(specs) - 1) + 2 * pad_y
    lay = Image.new('RGBA', (bw, bh), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    d.rounded_rectangle((0, 0, bw - 1, bh - 1), radius=4, fill=(0, 0, 0, 150))
    y = pad_y
    for (t, f, c), h in zip(specs, heights):
        asc, _ = f.getmetrics()
        draw_text(d, (pad_x, y + asc), t, f, c + (255,))
        y += h + gap
    lx = MARGIN if x is None else x
    return lay, (lx, top if top is not None else (bottom or LABEL_BOTTOM) - bh)


_label_cache = {}


def label_box(lines, bottom=None, top=None, x=None, tight=False):
    key = (tuple(lines), bottom, top, x, tight)
    if key not in _label_cache:
        _label_cache[key] = label_layer(lines, bottom, top, x, tight)
    lay, pos = _label_cache[key]
    return lay, pos, (pos[0], pos[1], pos[0] + lay.width, pos[1] + lay.height)


def with_label(frame, lines, bottom=None, top=None, x=None, tight=False):
    lay, pos, _ = label_box(lines, bottom, top, x, tight)
    out = frame.copy()
    out.paste(lay, pos, lay)
    return out


# --- cursor: a standard arrow, white fill, dark outline, drawn at 2x OS size (it must read on a projector);
#     pressed = slightly smaller and greyer
ARROW = [(0, 0), (0, 17.0), (4.1, 13.2), (6.9, 19.6), (9.5, 18.5), (6.8, 12.3), (12.2, 12.3)]
CURSOR_SCALE = 2.44                # 2x the round-1 arrow (about 41 px tall)


def cursor_sprite(pressed):
    ss, scale = 4, CURSOR_SCALE * (0.9 if pressed else 1.0)
    pts = [((3 + x * scale) * ss, (3 + y * scale) * ss) for x, y in ARROW]
    size = int(60 * ss)
    im = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.polygon(pts, fill=(0, 0, 0, 255))
    d.line(pts + [pts[0]], fill=(0, 0, 0, 255), width=int(4.4 * ss), joint='curve')
    cx = sum(p[0] for p in pts) / len(pts)
    cy = sum(p[1] for p in pts) / len(pts)
    fill = (222, 222, 222, 255) if pressed else (255, 255, 255, 255)
    inner = []
    for (x, y) in pts:
        dx, dy = x - cx, y - cy
        L = math.hypot(dx, dy) or 1
        k = max(0.0, (L - 2.3 * ss)) / L
        inner.append((cx + dx * k, cy + dy * k))
    d.polygon(inner, fill=fill)
    im = im.resize((size // ss, size // ss), Image.LANCZOS)
    return im, (3, 3)            # hotspot offset inside the sprite


_cursors = {False: cursor_sprite(False), True: cursor_sprite(True)}


def draw_cursor(frame, xy, pressed):
    spr, (hx, hy) = _cursors[bool(pressed)]
    x, y = int(round(xy[0])) - hx, int(round(xy[1])) - hy
    frame.paste(spr, (x, y), spr)
    return frame


# --- the circles: plain ellipses (optionally tilted), drawn on over 0.4 s (clockwise from the upper left), then held
def ellipse_points(c, t0_deg, sweep_deg, n):
    r = math.radians(c.get('rot', 0.0))
    pts = []
    for i in range(n + 1):
        t = math.radians(t0_deg + sweep_deg * i / n)
        x, y = c['rx'] * math.cos(t), c['ry'] * math.sin(t)
        pts.append((c['cx'] + x * math.cos(r) - y * math.sin(r), c['cy'] + x * math.sin(r) + y * math.cos(r)))
    return pts


def circle_layer(progress, c=CIRCLE):
    ss, pad = 3, 12
    full = ellipse_points(c, 0, 360, 72)
    x0, y0 = int(min(p[0] for p in full)) - pad, int(min(p[1] for p in full)) - pad
    x1, y1 = int(max(p[0] for p in full)) + pad, int(max(p[1] for p in full)) + pad
    lay = Image.new('L', ((x1 - x0) * ss, (y1 - y0) * ss), 0)
    d = ImageDraw.Draw(lay)
    sweep = 360.0 * progress
    if sweep > 0:
        closed = sweep >= 359.9
        n = max(8, int(720 * min(1.0, progress)))
        pts = ellipse_points(c, -135.0, 362.0 if closed else sweep, n)     # a closed ring overlaps its start a little
        d.line([((x - x0) * ss, (y - y0) * ss) for x, y in pts], fill=255, width=c['width'] * ss, joint='curve')
    lay = lay.resize((x1 - x0, y1 - y0), Image.LANCZOS)
    col = Image.new('RGBA', lay.size, c['color'] + (0,))
    col.putalpha(lay)
    return col, (x0, y0)


_circle_cache = {}


def circle_at(progress, c=CIRCLE):
    key = (id(c), round(progress, 3))
    if key not in _circle_cache:
        _circle_cache[key] = circle_layer(progress, c)
    return _circle_cache[key]


def with_ring(im, c, t_abs):
    """Overlay ring c at master time t_abs (drawn on from c['t0'] over c['dur'] s; nothing before)."""
    p = (t_abs - c['t0']) / c['dur']
    if p <= 0:
        return im
    p = min(1.0, p)
    p = 1 - (1 - p) ** 2                                         # the pen slows at the end
    lay, pos = circle_at(p, c)
    out = im.copy()
    out.paste(lay, pos, lay)
    return out


# ---------------------------------------------------------------------------------------------- sources
def plaza_frames():
    a, b = B1_CLIP
    cmd = ['ffmpeg', '-v', 'error', '-i', PLAZA, '-vf', f'select=between(n\\,{a}\\,{b - 1})', '-vsync', '0',
           '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']
    raw = subprocess.run(cmd, check=True, capture_output=True).stdout
    n = len(raw) // (768 * 576 * 3)
    assert n == b - a, f'plaza: got {n} frames, wanted {b - a}'
    arr = np.frombuffer(raw, np.uint8).reshape(n, 576, 768, 3)
    out = []
    for i in range(n):
        pad = Image.new('RGB', (768 + 2 * PAD, 576), (0, 0, 0))
        pad.paste(Image.fromarray(arr[i]), (PAD, 0))
        out.append(pad)
    return out


def b1_box(t):
    s = ease((t - B1_PUSH[0]) / (B1_PUSH[1] - B1_PUSH[0]))
    return zoom_box(B1_BOX_A, B1_BOX_B, s), s


def walk_box(clip_t):
    """Page-px box (x0, y0, x1, y1) of the walk at a (continuous) clip time, and its zoom vs the 4:3 picture."""
    s = ease((clip_t - PUSH_T0) / (PUSH_T1 - PUSH_T0))
    a = (WALK_A[0], WALK_A[1], WALK_A[0] + WALK_A[2], WALK_A[1] + WALK_A[2] * 9 / 16)
    b = (WALK_B[0], WALK_B[1], WALK_B[0] + WALK_B[2], WALK_B[1] + WALK_B[2] * 9 / 16)
    box = zoom_box(a, b, s)
    return box, W / (box[2] - box[0])


def make_card():
    im = Image.new('RGB', (W, H), (14, 14, 15))
    d = ImageDraw.Draw(im)
    f_date, f_q, f_q2, f_src = font(600, 60), font(400, 58), font(400, 44), font(400, 36)
    y = 432                                                      # baseline of the date
    draw_text(d, (MARGIN, y), CARD['date'], f_date, (255, 255, 255))
    y += 98
    # hang the opening quote marks in the margin so the words line up with the date
    draw_text(d, (MARGIN - f_q.getlength('“'), y), CARD['quote'], f_q, (244, 244, 244))
    y += 70
    draw_text(d, (MARGIN - f_q2.getlength('“'), y), CARD['quote2'], f_q2, (214, 214, 214))     # r3: the commit's "why"
    y += 74
    draw_text(d, (MARGIN, y), CARD['source'], f_src, (184, 184, 184))                          # r3: 36 px, lighter
    return im


END_DARK = (0.55, 0.71, 0.15)       # darkening gradient from 55% to 71% of the height, down to 15% (r3: was 54-68%, 17%)


def make_end(base):
    """Her last frame in the chalk, darkened only under the text. r3: one bold line (the project's name and the team),
    two credit lines, two lines of fine print; the last baseline is at 1035."""
    arr = np.asarray(base, np.float32)
    ys = np.arange(H, dtype=np.float32)
    g0, g1, floor = END_DARK[0] * H, END_DARK[1] * H, END_DARK[2]
    k = np.where(ys < g0, 1.0, np.where(ys > g1, floor, 1.0 - (1.0 - floor) * (0.5 - 0.5 * np.cos(np.pi * (ys - g0) / (g1 - g0)))))
    im = Image.fromarray(np.clip(arr * k[:, None, None], 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(im)
    ft = font(600, 48)
    steps = {34: 46, 30: 42}                                      # baseline-to-baseline after a line of this size
    ys_ = []
    y = 1035
    for text, size, grey in reversed(END_LINES):
        ys_.append(y)
        y -= steps[size]
    ys_.reverse()
    y_title = ys_[0] - 66
    assert text_len(ft, END_TITLE) < W - MARGIN - 60
    draw_text(d, (MARGIN, y_title), END_TITLE, ft, (255, 255, 255))
    for (text, size, grey), yb in zip(END_LINES, ys_):
        f = font(400, size)
        assert text_len(f, text) < W - MARGIN - 60, text
        draw_text(d, (MARGIN, yb), text, f, (grey, grey, grey))
    return im


def hold_start(holds, idx, n_index):
    return sum(h[n_index] for h in holds[:idx])


def set_ring_times():
    """Master times at which each circle starts to draw (it holds until its shot ends)."""
    people = [h[2] for h in B6_HOLDS].index('People')
    RING_HOW['t0'] = T('B6', hold_start(B6_HOLDS, people, 1) / FPS + RING_T_AFTER_CUT)
    RING_HER['t0'] = T('B7', RING_T_AFTER_CUT)
    CIRCLE['t0'] = T('B7', hold_start(B7_HOLDS, len(B7_HOLDS) - 1, 2) / FPS + CIRCLE_T_AFTER_CUT)


# ---------------------------------------------------------------------------------------------- the cut
class Cut:
    def __init__(self):
        self.plaza = plaza_frames()
        self.before = {}
        for kind, a, b in B2_PARTS:
            for i in ([a] if kind == 'hold' else range(a, b + 1)):
                if i not in self.before:
                    self.before[i] = crop_to_frame(load(os.path.join(BEFORE, f'f{i:04d}.jpg')), BEFORE_BOX)
        self.card = make_card()
        self.how = {k: load(os.path.join(CAP2, 'how', k + '.jpg')) for k, _, _ in B6_HOLDS}
        self.mistake = {(d, k): crop_to_frame(load(os.path.join(CAP, d, k + '.jpg')), MISTAKE_BOX) for d, k, _, _ in B7_HOLDS}
        last = B5_WALK[1] - 1
        box, _ = walk_box(29.4)                                   # the whole picture at 1.33x (as at the walk's start)
        self.end = make_end(crop_to_frame(load(os.path.join(CAP2, 'present_walk', f'f{last:04d}.jpg')), box))
        self._walk_src = (None, None)
        set_ring_times()

    def walk_src(self, i):
        if self._walk_src[0] != i:
            self._walk_src = (i, load(os.path.join(CAP2, 'present_walk', f'f{i:04d}.jpg')))
        return self._walk_src[1]

    def frame(self, f):
        """Master frame f (0-based). Returns (PIL RGB, info dict)."""
        for bid, _, _ in BEATS:
            a, b = STARTS[bid]
            if a <= f < b:
                return getattr(self, bid.lower())(f - a)
        raise IndexError(f)

    def b1(self, k):
        i = k // 3
        t = t_of(k)
        box, s = b1_box(t)
        im = crop_to_frame(self.plaza[i], box)
        _, _, lb = label_box(LABEL_FILMED, top=B1_LABEL_TOP)
        return with_label(im, LABEL_FILMED, top=B1_LABEL_TOP), dict(src=f'plaza.mp4 frame {B1_CLIP[0] + i}', push=round(s, 3),
                                                                    zoom=round(1024 / (box[2] - box[0]), 3), top_label_bottom=lb[3])

    def b2(self, k):
        for kind, a, b in B2_PARTS:
            n = b if kind == 'hold' else b - a + 1
            if k < n:
                i = a if kind == 'hold' else a + k
                return (with_label(self.before[i], LABEL_BEFORE, bottom=BEFORE_LABEL_BOTTOM, tight=True),
                        dict(src=f'before take f{i:04d} ({kind})', clip=round(29.4 + i / 30, 3)))
            k -= n

    def b3(self, k):
        return self.card, dict(src='card')

    def b4(self, k):
        i = B4_HAND[0] + k
        meta = HAND[i]
        im = load(os.path.join(CAP2, 'hand', f'f{i:04d}.jpg'))
        im = with_label(im, LABEL_HAND, top=HAND_LABEL_XY[1], x=HAND_LABEL_XY[0])
        _, _, lb = label_box(LABEL_HAND, top=HAND_LABEL_XY[1], x=HAND_LABEL_XY[0])
        draw_cursor(im, meta['cursor'], meta['button'] == 'down')
        return im, dict(src=f'hand f{i:04d}', cursor=meta['cursor'], button=meta['button'], event=meta['event'],
                        top_label_bottom=lb[3])

    def b5(self, k):
        i = B5_WALK[0] + k // 3
        clip_t = 29.4 + k / 30.0                                 # continuous, for the push
        box, z = walk_box(clip_t)
        im = crop_to_frame(self.walk_src(i), box)
        if k < WALK_LABEL_S * FPS:
            im = with_label(im, LABEL_WALK, bottom=WALK_LABEL_BOTTOM)
        return im, dict(src=f'present_walk f{i:04d}', clip=WALK[i]['clip_t'], zoom=round(z, 3), box=[round(v, 1) for v in box])

    def b5c(self, k):
        i = B5C_SEQ[k]
        meta = CUSTOM[i]
        im = load(os.path.join(CAP3, 'custom', f'f{i:04d}.jpg'))
        lab = LABEL_CUSTOM if i < CUSTOM_PLAY else LABEL_CUSTOM_PLAY
        im = with_label(im, lab, bottom=CUSTOM_LABEL_XY[1], x=CUSTOM_LABEL_XY[0])
        if i < CUSTOM_PLAY:
            draw_cursor(im, meta['cursor'], meta['button'] == 'down')
        return im, dict(src=f'custom f{i:04d}', clip=meta['clip_t'], cursor=meta['cursor'], button=meta['button'], event=meta['event'])

    def b6(self, k):
        t_abs = t_of(STARTS['B6'][0] + k)
        for name, n, layer in B6_HOLDS:
            if k < n:
                im = self.how[name]
                if layer in ('People', 'Result'):
                    im = with_ring(im, RING_HOW, t_abs)               # r3: she is one of nine small figures
                if layer == 'People':
                    im = with_label(im, LABEL_PEOPLE)                 # r3: who made the cut-outs
                return im, dict(src=f'how {name} ({layer})')
            k -= n

    def b7(self, k):
        t_abs = t_of(STARTS['B7'][0] + k)
        for j, (folder, name, n, clip) in enumerate(B7_HOLDS):
            if k < n:
                im = with_label(self.mistake[(folder, name)], label_mistake(folder, clip))
                if j < len(B7_HOLDS) - 1:
                    im = with_ring(im, RING_HER, t_abs)               # r3: where she is, then where she is missing
                else:
                    im = with_ring(im, CIRCLE, t_abs)
                return im, dict(src=f'{folder} {name} (clip {clip})')
            k -= n

    def b8(self, k):
        return self.end, dict(src='end card')


# ---------------------------------------------------------------------------------------------- guide overlay
def phrase_at(t):
    for i, (lid, text, a, b) in enumerate(NARRATION):
        if a - 0.05 <= t < b + 0.25:
            return i, text, 'now'
    for i, (lid, text, a, b) in enumerate(NARRATION):
        if a - 1.2 <= t < a - 0.05:
            return i, text, 'next'
    return None, None, None


def beat_at(f):
    for bid, name, _ in BEATS:
        a, b = STARTS[bid]
        if a <= f < b:
            return bid, name


_guide_cache = {}


def guide(im, f, info=None):
    t = t_of(f)
    out = im.copy()
    d = ImageDraw.Draw(out, 'RGBA')
    i, text, mode = phrase_at(t)
    if text:
        key = (i, mode)
        if key not in _guide_cache:
            fnt = font(500, 44) if mode == 'now' else font(400, 34)
            tw = text_len(fnt, text if mode == 'now' else 'next: ' + text)
            _guide_cache[key] = (fnt, tw)
        fnt, tw = _guide_cache[key]
        s = text if mode == 'now' else 'next: ' + text
        bw, bh = int(tw) + 48, 74 if mode == 'now' else 58
        x0, y0 = (W - bw) // 2, 74
        if info and info.get('top_label_bottom'):                  # keep a top-left label readable in the guide
            y0 = max(y0, info['top_label_bottom'] + 12)
        d.rectangle((x0, y0, x0 + bw, y0 + bh), fill=(0, 0, 0, 190))
        col = (255, 236, 150) if mode == 'now' else (170, 170, 170)
        asc, desc = fnt.getmetrics()
        draw_text(d, (x0 + 24, y0 + (bh + asc - desc) // 2), s, fnt, col)
    bid, name = beat_at(f)
    tc = f'{bid} {name}   {int(t // 60):02d}:{t % 60:05.2f}   f{f:04d}'
    fm = font('mono', 24)
    tw = fm.getlength(tc)
    d.rectangle((W - tw - 40, H - 52, W - 12, H - 14), fill=(0, 0, 0, 190))
    d.text((W - 26, H - 33), tc, font=fm, fill=(255, 255, 255), anchor='rm')
    return out


# ---------------------------------------------------------------------------------------------- outputs
def ffmpeg_writer(path, crf):
    cmd = ['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS),
           '-i', '-', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
           '-c:v', 'libx264', '-preset', 'medium', '-crf', str(crf), '-pix_fmt', 'yuv420p',
           '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
           '-movflags', '+faststart', '-an', path]
    return subprocess.Popen(cmd, stdin=subprocess.PIPE)


def sub_starts():
    """Master frame of every sub-shot start inside B2, B6 and B7."""
    out = []
    a = STARTS['B2'][0]
    for kind, x, y in B2_PARTS:
        out.append(a)
        a += y if kind == 'hold' else y - x + 1
    a = STARTS['B6'][0]
    for _, n, _ in B6_HOLDS:
        out.append(a)
        a += n
    a = STARTS['B7'][0]
    for h in B7_HOLDS:
        out.append(a)
        a += h[2]
    return out


def qa_frames():
    """Every beat and sub-shot boundary, mid-points, and the key events."""
    fs = set()
    for bid, _, _ in BEATS:
        a, b = STARTS[bid]
        fs |= {a, b - 1, (a + b) // 2}
    for s in sub_starts():
        fs |= {s, s - 1, s + 12}
    fs |= {int(B1_PUSH[0] * FPS), int((B1_PUSH[0] + B1_PUSH[1]) / 2 * FPS), int(3.0 * FPS)}
    for i in (24, 30, 33, 36, 37, 39, 51, 57, 60):                     # the stripe slides onto her; her step; the burst
        fs.add(b2_frame_of(i))
    for i in (55, 75, 107, 125, 140, 160, 177, 200, 218, 225, 232):
        fs.add(STARTS['B4'][0] + i - B4_HAND[0])
    for c in (31.9, 32.5, 33.5, 34.5, 34.8, 35.5, 36.0, 36.1, 37.3):
        fs.add(STARTS['B5'][0] + round((c - 29.4) * 30))
    for c in (CIRCLE, RING_HER, RING_HOW):
        fs |= {int(c['t0'] * FPS) + d for d in (0, 6, 12)} if c['t0'] else set()
    return sorted(x for x in fs if 0 <= x < TOTAL)


def b2_frame_of(i):
    """Master frame at which the Before play shows take frame i."""
    a = STARTS['B2'][0]
    for kind, x, y in B2_PARTS:
        if kind == 'play' and x <= i <= y:
            return a + i - x
        a += y if kind == 'hold' else y - x + 1
    raise ValueError(i)


def render(qa=False, only=None):
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(os.path.join(WORK, 'qa'), exist_ok=True)
    cut = Cut()
    if only is not None:
        for f in only:
            im, info = cut.frame(f)
            im.save(os.path.join(WORK, 'qa', f'm{f:04d}.jpg'), quality=90)
            guide(im, f, info).save(os.path.join(WORK, 'qa', f'g{f:04d}.jpg'), quality=85)
            print(f, round(t_of(f), 2), info)
        return cut
    master = ffmpeg_writer(os.path.join(OUT, 'worlds_v12_talk.mp4'), 18)
    gw = ffmpeg_writer(os.path.join(OUT, 'worlds_v12_talk_guide.mp4'), 20)
    thumbs = {}
    qas = set(qa_frames()) if qa else set()
    for f in range(TOTAL):
        im, info = cut.frame(f)
        master.stdin.write(im.tobytes())
        gw.stdin.write(guide(im, f, info).tobytes())
        if f % FPS == 0:
            thumbs[f // FPS] = im.resize((384, 216), Image.LANCZOS)
        if f in qas:
            im.save(os.path.join(WORK, 'qa', f'm{f:04d}.jpg'), quality=88)
        if f % 150 == 0:
            print(f'  frame {f}/{TOTAL}', flush=True)
    for p in (master, gw):
        p.stdin.close()
        if p.wait() != 0:
            raise SystemExit('ffmpeg failed')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', os.path.join(OUT, 'worlds_v12_talk.mp4'),
                    '-vf', 'scale=1280:720:flags=lanczos', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18',
                    '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
                    '-color_range', 'tv', '-movflags', '+faststart', '-an', os.path.join(OUT, 'worlds_v12_talk_720.mp4')],
                   check=True)
    contact_sheet(thumbs)
    return cut


def contact_sheet(thumbs):
    cols = 6
    n = len(thumbs)
    rows = math.ceil(n / cols)
    tw, th, cap = 384, 216, 34
    sheet = Image.new('RGB', (cols * tw + (cols + 1) * 8, rows * (th + cap) + 8), (24, 24, 24))
    d = ImageDraw.Draw(sheet)
    fm = font('mono', 22)
    for s in sorted(thumbs):
        r, c = divmod(s, cols)
        x, y = 8 + c * (tw + 8), 8 + r * (th + cap)
        sheet.paste(thumbs[s], (x, y))
        bid, name = beat_at(s * FPS)
        d.text((x + 2, y + th + 6), f'{s // 60:02d}:{s % 60:02d}  {bid} {name}', font=fm, fill=(235, 235, 235))
    sheet.save(os.path.join(OUT, 'sheet.jpg'), quality=88)


# ---------------------------------------------------------------------------------------------- pace
def words(s):
    return len(s.replace(':', ' ').split())


_SYL_FIX = {'opencv\'s': 4, 'opencv': 4, '5th': 2, 'december': 3, 'diffusion': 3, 'stable': 2, 'everyone': 3,
            'every': 2, 'earlier': 3, 'cut-out': 2, 'might\'ve': 2, 'tutorial': 4, 'median': 3, 'video': 3,
            'everything': 3, 'purpose': 2, 'glitched': 1, 'stepped': 1, 'filmed': 1, 'disappears': 3, 'plaza': 2,
            'pieces': 2, 'across': 2, 'paints': 1, 'today': 2, 'moment': 2, 'until': 2, 'onto': 2, 'chalk': 1}


def syllables(s):
    n = 0
    for w_ in re.findall(r"[A-Za-z0-9'\-]+", s.lower()):
        if w_ in _SYL_FIX:
            n += _SYL_FIX[w_]
            continue
        groups = re.findall(r'[aeiouy]+', w_)
        k = len(groups)
        if w_.endswith('e') and not w_.endswith(('le', 'ee')) and k > 1:
            k -= 1
        n += max(1, k)
    return n


def pace():
    rows = []
    for lid, text, a, b in NARRATION:
        d = b - a
        rows.append(dict(line=lid, text=text, t_in=a, t_out=b, dur=round(d, 2), words=words(text), syll=syllables(text),
                         wps=round(words(text) / d, 2), sps=round(syllables(text) / d, 2)))
    tot_w = sum(r['words'] for r in rows)
    tot_s = sum(r['syll'] for r in rows)
    tot_d = sum(r['dur'] for r in rows)
    return rows, dict(words=tot_w, syllables=tot_s, speaking_s=round(tot_d, 2), wps=round(tot_w / tot_d, 2),
                      wpm=round(60 * tot_w / tot_d), sps=round(tot_s / tot_d, 2))


# ---------------------------------------------------------------------------------------------- EDL + notes
def edl(cut):
    shots = []

    def add(bid, sub, f0, n, **kw):
        shots.append(dict(beat=bid, shot=sub, t_in=round(t_of(f0), 3), t_out=round(t_of(f0 + n), 3),
                          frame_in=f0, frame_out=f0 + n - 1, frames=n, **kw))

    a, _ = STARTS['B1']
    add('B1', 'Filmed', a, BEATS[0][2], source=PLAZA, source_frames=[B1_CLIP[0], B1_CLIP[1] - 1],
        clip_s=[B1_CLIP[0] / 10, B1_CLIP[1] / 10], speed='1x (each 10-fps clip frame held 3 output frames)',
        crop='full 768x576 picture pillarboxed on black (Lanczos), then a push-in',
        push_in=dict(t=list(B1_PUSH), from_box='full frame (pillarboxed)', to_box_plaza_px=[round(B1_BOX_B[0] - PAD, 1), 288, round(B1_BOX_B[2] - PAD, 1), 576],
                     how='log-scale zoom about one fixed point, cosine ease; ends exactly on the Before crop, so the cut to Before is a match cut on the same frame (clip 29.40)'),
        label=LABEL_FILMED, label_place='top left (r3; she is at the bottom of the picture at 0-2 s)',
        added=['label', 'pillarbox', 'push-in (2x) from %.2f to %.2f s' % B1_PUSH])
    a, _ = STARTS['B2']
    for kind, x, y in B2_PARTS:
        n = y if kind == 'hold' else y - x + 1
        frames = [x] if kind == 'hold' else [x, y]
        add('B2', f'Before {kind} f{x:04d}' + ('' if kind == 'hold' else f'-f{y:04d}'), a, n,
            source=os.path.join(BEFORE, f'f{x:04d}.jpg' if kind == 'hold' else 'f%04d.jpg'), take_frames=frames,
            clip_s=[round(29.4 + v / 30, 3) for v in frames],
            speed='held still' if kind == 'hold' else '1x (one take frame per output frame; the take is 30 fps of clip time)',
            crop=dict(source_px=[round(v, 1) for v in BEFORE_BOX], canvas_frac=[0.087, 0.50, 0.753, 1.0], zoom='2x', resample='Lanczos, no sharpening'),
            hold_s=round(n / FPS, 2) if kind == 'hold' else None, label=LABEL_BEFORE,
            added=['2x crop', 'label'] + ([f'held still {n / FPS:.2f} s'] if kind == 'hold' else []),
            notes={0: 'Old app (v9/site = the demo branch, served on 127.0.0.1:8301), clip 29.40. Our script set Everything = Chalkboard, so she is drawn in chalk.',
                   24: 'r3: the play starts at f0024 (was f0039), so the first eraser stripe (a real drag aimed by our script) is seen: it enters the crop '
                       'at about f30 and slides down past her at f36-f37 (master %.2f-%.2f), where she turns to colour. The small jump in her position '
                       'at f36-f37 is the app\'s slow-motion crossing, which our script turned off (S.spotlit = true); the label says so. '
                       'She stands in the stripe in colour, steps left back onto the chalk (f51-f57), and the ring and the burst fire at f60 (master %.2f, clip 31.40). '
                       'Ends at f0068, the last frame before the second eraser stroke (from f63) reaches the top of this crop.'
                       % (t_of(b2_frame_of(36)), t_of(b2_frame_of(37)), t_of(b2_frame_of(60))),
                   68: 'Held: the burst at f0068 (her figure filled with glyphs, the ring round her feet). The small yellow-white blob right of her feet is the old app\'s own.'}[x])
        a += n
    a, _ = STARTS['B3']
    add('B3', 'Rule card', a, B3_N, source='made in the edit', text=[CARD['date'], CARD['quote'], CARD['quote2'], CARD['source']],
        notes='The quote is a clause of the 2fe001e commit title, "One Objects list, and everything that moves stays as filmed" '
              '(Sat 5 Dec 2026 13:41 PST). r3: the second, smaller quote is the end of a sentence in the same commit\'s message, '
              '"People and cars always stay as filmed, so no restyle distorts them" (the ellipsis marks the cut). No author name. '
              'L3 says the first quote\'s words.',
        added=['card'])
    a, _ = STARTS['B4']
    events = [dict(t=round(hand_t(i), 3), hand_frame=i, event=HAND[i]['event'])
              for i in range(*B4_HAND) if HAND[i]['event'] and not HAND[i]['event'].startswith('drag ')]
    add('B4', 'The hand (editor with UI)', a, BEATS[3][2], source=os.path.join(CAP2, 'hand'),
        source_frames=[B4_HAND[0], B4_HAND[1] - 1], clip_s=29.40, speed='as captured, 30 fps script timing',
        crop='none: page screenshots as captured', label=LABEL_HAND,
        label_place='top left of the editor\'s picture (r3; clear of her feet and of the drag)', events=events,
        added=['arrow cursor drawn at the logged hotspot of every frame, 2x OS size (pressed: 10% smaller, light grey)', 'label',
               'trimmed: hand f0000-f0044 (the pointer goes up to Paint and clicks it; the shot starts with Paint chosen, the pointer on its way to Line)',
               'trimmed: hand f0244-f0271 (a click on the empty panel that only takes the keyboard focus off the slider so P reaches the app)'],
        notes='Clip paused at 29.40 (the timeline reads 0:29.40). Off camera before f0000: the Grass opening deleted (Undo is lit; the label says so). '
              'Line and the Chalkboard tile are mouse clicks; the drag draws the line with the default Soft edge; then Select, and the Line row\'s '
              'Edge slider dragged to Sharp on camera, so the boundary becomes a clean straight cut on the drawn line.')
    a, _ = STARTS['B5']
    kf = {}
    for c in (29.4, 32.5, 33.5, 34.5, 34.8, 35.5, 36.0, 36.1, 37.3):
        k = round((c - 29.4) * 30)
        box, z = walk_box(c)
        kf[f'{c:.1f}'] = dict(t=round(t_of(a + k), 3), page_box=[round(v, 1) for v in box], zoom=round(z, 3))
    add('B5', 'The walk (Present)', a, BEATS[4][2], source=os.path.join(CAP2, 'present_walk'),
        source_frames=[B5_WALK[0], B5_WALK[1] - 1], clip_s=[29.4, 37.3],
        speed='1x (each 10-fps clip frame held 3 output frames)', push_in=dict(
            how=('From P the Present page is cropped to fill 16:9 (canvas x 0-1, y 0.24-0.99, 1.33x). Clip %.1f-%.1f: zoom about the '
                 'picture\'s top-left corner (canvas 0, 0.24), log scale, cosine ease, to 2x on canvas x 0-0.667, y 0.24-0.74; held to 37.3.' % (PUSH_T0, PUSH_T1)),
            keyframes=kf,
            note='The top of the box stays at canvas y 0.24 throughout, so the one-frame cut-out dropout of the walker behind the lamp post '
                 'at clip 34.8 (canvas x 0.53-0.59, y 0.25-0.36, top right of the frame at master %.2f s) is in frame, not cropped out.' % walk_t(34.8)),
        label=LABEL_WALK, label_s=[round(T('B5'), 3), round(T('B5', WALK_LABEL_S), 3)],
        added=['crop to 16:9 (1.33x) from P', 'one slow push-in to 2x (Lanczos)', f'label for the first {WALK_LABEL_S:.0f} s', 'skipped walk f0001 (the Present toast, mid-fade)'],
        notes='Sharp edge: she crosses the drawn line at clip 36.0-36.1 (master %.2f-%.2f s), from the filmed lawn onto the chalk. '
              'Her cut-out is complete in every frame of the walk. A thin rim of filmed grass travels at her feet on the slate (cut-out edge, kept).'
              % (walk_t(36.0), walk_t(36.1)))
    a, _ = STARTS['B5C']
    add('B5C', 'Your own seams (editor with UI)', a, len(B5C_SEQ), source=os.path.join(CAP3, 'custom'),
        source_frames=[0, len(CUSTOM) - 1], clip_s=[29.4, 32.4],
        speed='editor frames as captured (30 fps script timing); the play: each 10-fps clip frame held 3 output frames (1x)',
        crop='none: page screenshots as captured', label=LABEL_CUSTOM, label_play=LABEL_CUSTOM_PLAY,
        events=[dict(t=round(T('B5C', k / FPS), 3), custom_frame=i, event=CUSTOM[i]['event']) for k, i in enumerate(B5C_SEQ)
                if CUSTOM[i]['event'] and (k == 0 or B5C_SEQ[k - 1] != i)],
        added=['arrow cursor drawn at the logged hotspot of every editor frame', 'label'],
        notes='A new browser session on the same local mirror, paused at clip 29.40, Grass deleted off camera (no line). Off camera: '
              'Paint, the Depth shape and the Ukiyo-e tile. On camera: one click on the picture (everything at least as far as that '
              'point turns Ukiyo-e, read from the scene\'s precomputed depth map), the Brush shape, the Van Gogh tile and three strokes '
              'over the building, then the clip plays 29.4-32.4. The ragged end of the depth seam on the right is the app\'s own (kept).')
    a, _ = STARTS['B6']
    for name, n, layer in B6_HOLDS:
        add('B6', f'How it works: {layer}', a, n, source=os.path.join(CAP2, 'how', name + '.jpg'), clip_s=37.3,
            crop='none: Present + H, layer full size, as captured (the app\'s own label top left)',
            hold_s=round(n / FPS, 2), label=LABEL_PEOPLE if layer == 'People' else None,
            added=[f'held still {n / FPS:.1f} s'] + (
                ['circle round her (a plain ellipse, yellow, drawn on over 0.4 s from %.2f s, held to %.2f s; centre (%d, %d), radii %d x %d, tilt %g deg; '
                 'its stroke crosses no cut-out)' % (RING_HOW['t0'], T('B7'), RING_HOW['cx'], RING_HOW['cy'], RING_HOW['rx'], RING_HOW['ry'], RING_HOW['rot'])]
                if layer in ('People', 'Result') else []) + (['label (the segmenters, from our commit 66fb7ea)'] if layer == 'People' else []),
            notes={'Filmed': 'The app\'s Filmed layer: the camera frame with each person mask in red. At 37.3 a man standing between the vans (top right) has no mask (not red).',
                   'Empty scene': 'Cut on "and everyone disappears": the next layer, as ArrowRight steps it in the app.',
                   'The world': 'The Chalkboard world image (one Stable Diffusion image of the empty plaza, made once, offline).',
                   'People': 'Her cut-out is whole at 37.3. The man between the vans is not here (no mask).',
                   'Result': 'The composition at 37.3 with the Sharp line: she stands in the chalk as filmed. The man between the vans is covered by the chalk (no mask), kept.'}[layer])
        a += n
    a, _ = STARTS['B7']
    for folder, name, n, clip in B7_HOLDS:
        last = (folder, name, n, clip) == B7_HOLDS[-1]
        add('B7', f'Kept mistake: {"Filmed" if folder == "mistake_filmed" else "People"} layer {clip:.2f}', a, n,
            source=os.path.join(CAP, folder, name + '.jpg'), clip_s=clip, clip_frame=int(round(clip * 10 - 0.5)),
            crop=dict(page_px=list(MISTAKE_BOX), canvas_frac=[0.333, 0.5, 1.0, 1.0], zoom='2x', resample='Lanczos'),
            hold_s=round(n / FPS, 2), label=label_mistake(folder, clip),
            added=[f'held still {n / FPS:.1f} s', '2x crop', 'label'] + (
                ['circle round her lower legs, the gap and the foot piece (a plain ellipse, yellow, drawn on over 0.4 s from %.2f s, then held; '
                 'centre (%d, %d), radii %d x %d; it runs off the frame bottom on both sides of the foot piece, which touches the frame edge, and crosses no part of it)'
                 % (CIRCLE['t0'], CIRCLE['cx'], CIRCLE['cy'], CIRCLE['rx'], CIRCLE['ry'])] if last else
                ['circle round where she is (a plain ellipse tilted %g deg, yellow, drawn on over 0.4 s from %.2f s on the Filmed frame, held still in the '
                 'same place on our cut-outs 15.75 and 15.85, gone at the cut to 16.35; centre (%d, %d), radii %d x %d; it runs off the frame bottom, '
                 'where her front foot touches it, and encloses the sliver of her coat in the man\'s cut-out)'
                 % (RING_HER['rot'], RING_HER['t0'], RING_HER['cx'], RING_HER['cy'], RING_HER['rx'], RING_HER['ry'])]),
            notes=('Filmed layer (camera frame, person masks in red): she is there in the film; ' +
                   ('she has no red mask, the man in red has one, and his mask takes a sliver of her coat.' if clip == 15.75 else 'her mask covers her coat but not all of her legs.')
                   if folder == 'mistake_filmed' else
                   {15.75: 'Frame 157: her cut-out is gone; the man in red is there, and his cut-out holds a sliver of her coat (about x 1735-1790, y 605-890 output px).',
                    15.85: 'Frame 158: she is back, whole (one frame later), inside the ring.',
                    16.35: 'Frame 163: she is in pieces (her lower body cut, a detached foot piece); the man in red is mostly gone.'}[clip]) + ' Not patched.')
        a += n
    a, _ = STARTS['B8']
    add('B8', 'End card over her last frame in the chalk', a, BEATS[7][2],
        source=os.path.join(CAP2, 'present_walk', f'f{B5_WALK[1] - 1:04d}.jpg'), clip_s=37.3,
        crop='the whole picture at 1.33x (as at the walk\'s start: canvas x 0-1, y 0.24-0.99)', text=[END_TITLE] + [t for t, _, _ in END_LINES],
        added=['frame darkened under the text (gradient from %d%% to %d%% of the height, down to %d%%)' % tuple(round(100 * v) for v in END_DARK),
               'end card text: the project\'s name and the team (48 px bold), two credit lines (34 px), two lines of fine print (30 px)'])
    rows, tot = pace()
    doc = dict(
        title='Worlds v12 talk cut: The woman in the black coat (round 3)', length_s=TOTAL / FPS, frames=TOTAL, fps=FPS,
        size=[W, H], audio='none (silent master; Jonah records the narration)',
        site='local mirror http://127.0.0.1:8302/#scene=plaza, byte-identical to the deployed site at main 14c9262',
        beats=[dict(beat=bid, name=name, t_in=round(t_of(STARTS[bid][0]), 3), t_out=round(t_of(STARTS[bid][1]), 3),
                    dur_s=round(n / FPS, 3)) for bid, name, n in BEATS],
        shots=shots,
        narration=[dict(line=r['line'], text=r['text'], t_in=r['t_in'], t_out=r['t_out'], words=r['words'], syllables=r['syll'],
                        words_per_s=r['wps'], syllables_per_s=r['sps']) for r in rows],
        narration_totals=tot,
        disclosures=['Captured frame by frame (virtual clock, software WebGL, 1-3 s a frame) from a local copy of our site; never real time. On the walk label and the end card.',
                     'Cursor moves and key presses scripted; the cursor is drawn in the edit at the logged positions. On the hand label.',
                     'Off camera before the hand shot: the scene\'s opening Grass world deleted. On the hand label.',
                     'Before: the old demo-branch build; our script set the chalk, erased two stripes back to the film (one is in this crop) and turned off the app\'s slow-motion first crossing. On the Before label.',
                     'Edit adds: the cursor (B4), crops (2x), two push-ins (the opening, the walk), held frames, labels, the rule card, three circles (B6, B7), the darkened end frame. No slow motion: moving shots play at 1x. On the end card ("cursor, crops, push-ins, holds, labels, card, circles, dark band").',
                     'Segmenters credited on screen: "Cut-outs: YOLO11 + SAM 2.1, made offline" on the People layer and on the end card (commit 66fb7ea).',
                     'Nothing patched, retouched or hidden. Kept cut-out errors: her cut-out at 15.75 and 16.35 (shown); the walker behind the lamp post at clip 34.8 (in frame at the top of the walk); '
                     'a rim of filmed grass at her feet on the slate (walk; named on the end card); the man between the vans at 37.3 has no mask (How it works: Filmed, People, Result). '
                     'No circle\'s stroke crosses a cut-out error (checked against the people masks of each frame it is on). '
                     'The full list is in credits_live_slide.txt for the live slide and the 12/15 post.'],
    )
    with open(os.path.join(OUT, 'edl.json'), 'w') as fh:
        json.dump(doc, fh, indent=1)
    return doc


def tc(t):
    return f'{int(t // 60)}:{t % 60:05.2f}'


# The short live version (no recorded voice or no sound in the room): same pictures, same start times as the recorded
# phrases L1, L2, L3, L4 (2nd and 3rd), L5, L6, L7; fewer words. Only the live fallback; the recorded narration is unchanged.
LIVE_SHORT = [
    (0.10, "OpenCV's sample video.", 'Filmed (the plaza)'),
    (5.55, 'Until December 5th, our app drew her in chalk and glitched her on purpose.', 'Before (our old app)'),
    (12.95, 'Then the rule: everything that moves stays as filmed.', 'The rule card'),
    (18.25, 'Today: one line across the lawn,', 'The hand (the line is dragged)'),
    (23.50, 'and past it, chalk.', 'The walk starts'),
    (28.90, 'She walks over it, as filmed.', 'She crosses the line (29.9-30.0)'),
    (31.33 + 0.30, 'Or click once, and everything farther turns. Or paint it on by hand.', 'A fresh start: a depth click, then the brush'),
    (31.40 + len(B5C_SEQ) / FPS, 'The median of the video is the empty plaza; Stable Diffusion paints it once; we cut her out and put her back.',
     'How it works'),
    (42.05 + len(B5C_SEQ) / FPS, 'Our cut-out drops her for one frame, and breaks her for two more.', 'The kept mistake'),
]


def narration_md():
    rows, tot = pace()
    lines = {}
    for r in rows:
        lines.setdefault(r['line'], []).append(r)
    shot_of = {'L1': 'Filmed (the plaza; the picture pushes in on her)', 'L2': 'Before (our old app, 2x on her; she steps back onto the chalk and glitches)',
               'L3': 'The rule card', 'L4': 'The hand (the line is dragged; Edge set to Sharp) and the start of the walk',
               'L5': 'The walk (she crosses the line), then a fresh start: one depth click, the brush, the clip plays', 'L6': 'How it works (Filmed, Empty scene, The world, People, Result)',
               'L7': 'The kept mistake (Filmed, then our cut-outs)'}
    fast = [r for r in rows if r['sps'] > 4.6]
    fast_txt = ', '.join('"%s" (%.1f syllables/s)' % (r['text'], r['sps']) for r in fast)
    out = ['# Narration for Jonah: "The woman in the black coat" (round 3)', '',
           f'**Round 3 changed the picture only.** Every word and every phrase time below is the same as in round 2, so keep '
           f'rehearsing as you were. One cue moved: **"drops her"** now lands on the cut to our cut-outs at '
           f'{T("B7", B7_HOLDS[0][2] / FPS):.1f} (was 42.9); a yellow ring now shows where she is just before.', '',
           f'Talk video, {TOTAL / FPS:.1f} s, silent master: `worlds_v12_talk.mp4`. Rehearse and record against '
           '`worlds_v12_talk_guide.mp4`, which shows each phrase on screen (yellow) when it is due, the next phrase '
           '(grey) about a second before, and a timecode in the bottom-right corner.', '',
           f'**{tot["words"]} words** (the draft had {DRAFT_WORDS}), **{tot["speaking_s"]:.1f} s of speaking** inside {TOTAL / FPS:.0f} s: '
           f'{tot["wps"]:.1f} words a second inside the speaking windows, about {tot["wpm"]} words a minute, or about '
           f'{tot["sps"]:.1f} syllables a second. That is brisk but ordinary conversational speed (conversational English runs at roughly 4-6 syllables '
           'a second). Many words here are short, so the syllable rate is the better guide. '
           + ('The tightest phrases are ' + fast_txt + '; say them plainly and do not rush the rest to make room. ' if fast else '')
           + f'Silences on purpose: {NARRATION[7][3]:.1f}-{NARRATION[8][2]:.1f} s in the walk (watch her), and the last {TOTAL / FPS - NARRATION[-1][3]:.1f} s (end card). '
           f'There is also a pause in the middle of L4 ({NARRATION[6][3]:.1f}-{NARRATION[7][2]:.1f} s) while the edge is set to Sharp and the editor gives way to the picture; '
           'let it be a pause.', '',
           '## The lines, with times', '',
           '| # | Starts | Ends | Words | Syll/s | Say | On screen |', '|---|---|---|---|---|---|---|']
    for lid in ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7']:
        for j, r in enumerate(lines[lid]):
            out.append(f'| {lid if j == 0 else ""} | {tc(r["t_in"])} | {tc(r["t_out"])} | {r["words"]} | {r["sps"]:.1f} | {r["text"]} | '
                       f'{shot_of[lid] if j == 0 else ""} |')
    out += ['', 'As one script (read it once out loud before recording):', '']
    for lid in ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7']:
        out.append('> ' + ' '.join(r['text'] for r in lines[lid]))
        out.append('>')
    out.pop()
    burst = t_of(b2_frame_of(60))
    out += ['', '### Cues worth hitting', '',
            f'- **"seen her"**: the picture starts moving in on her at {B1_PUSH[0]:.2f}; by {B1_PUSH[1]:.1f} it is close on her, and the next shot is the same framing in our old app.',
            f'- **"drew her in chalk"**: near its end ({t_of(b2_frame_of(30)):.1f}-{t_of(b2_frame_of(37)):.1f}) an erased stripe slides down onto her and she turns to colour.',
            f'- **"glitched her"**: she steps back onto the chalk at about {t_of(b2_frame_of(52)):.1f} and the glitch fires at {burst:.1f}.',
            f'- **"everything that moves stays as filmed"**: the card shows the same words (from our commit\'s title).',
            f'- **"One line across the lawn"** while the line is dragged ({hand_t(107):.1f}-{hand_t(140):.1f}). Then stop: the edge is set '
            f'to Sharp ({hand_t(218):.1f}-{hand_t(232):.1f}) in silence. **"and past it the plaza is chalk"** starts when the editor '
            f'gives way to the picture ({T("B5"):.1f}).',
            f'- **"She walks over the line"**: her feet cross the line at {walk_t(36.0):.1f}-{walk_t(36.1):.1f}. Better a touch late than early.',
            f'- **"Take the median of the video"** over the people marked in red; **"and everyone disappears"** on the cut to the empty plaza ({T("B6", B6_HOLDS[0][1] / FPS):.1f}).',
            f'- **"drops her"**: she is in the film (first picture, a yellow ring round her from {RING_HER["t0"]:.1f}), then gone from our cut-outs '
            f'({T("B7", B7_HOLDS[0][2] / FPS):.1f}, the ring stays, empty); she pops back inside it on **"one frame"** '
            f'({T("B7", sum(h[2] for h in B7_HOLDS[:2]) / FPS):.1f}). **"and breaks her"** on the cut to the broken frame '
            f'({T("B7", sum(h[2] for h in B7_HOLDS[:3]) / FPS):.1f}); **"pieces"** lands as the leg ellipse is drawn ({CIRCLE["t0"]:.2f}).',
            '', '### What changed from the draft, and why', '',
            '- L1: "tracked her" became **"seen her"** (fact check). OpenCV\'s background-subtraction tutorial code uses this video '
            'by default (C++, Python, Java); the tracking samples pick their targets in the first frame, before she enters.',
            '- L2: "drew her in chalk too" became **"drew her in chalk"** ("too" pointed at nothing said before). "when she crossed a line" '
            'became **"when she stepped back onto the chalk"** (fact check: the old glitch fires when her feet go from an erased stripe back '
            'onto the chalk, not at a Line). **"on purpose"** is new: the glitch was our own effect, on by default; on 5 Dec we took it out. '
            'That is the pivot, so say it plainly.',
            '- L3: "anything that moves" became **"everything that moves"**, the words of our commit\'s title, which the card now shows.',
            '- L4: "Same seconds today." became **"Same moment, today."** (easier to hear).',
            '- L5: "She walks over the line, exactly as filmed." lost **"exactly"**: at 2x a thin rim of filmed grass travels at her feet (the '
            'cut-out edge), so "exactly" claimed more than the picture shows. The line itself is now a clean edge you can see.',
            '- L6: "the median of the clip" became **"the median of the video"** (fact check: the empty plaza is the median of 150 frames '
            'over the whole 79.5-s video, not only the 40-s clip we show).',
            '- L7: "breaks her into pieces for two frames" became **"drops her for one frame and breaks her into pieces for two more"** '
            '(fact check: frame 157 she is missing; frames 160 and 163 she is cut apart). The cut shows 157 and 163.',
            '', 'Please keep the wording; if a phrase feels unnatural in your mouth, tell us and we will retime the cut instead of you rushing.', '',
            '## Recording notes', '',
            '- **Phone** is fine. Use the voice-memo app; turn off any "enhance" or noise-reduction setting if you can.',
            '- **Room:** quiet, with soft furnishings (a bedroom with a bed, curtains and a rug beats a kitchen or a '
            'stairwell). Turn off fans and the fridge hum if you can. Put the phone on a towel or book, not on a hard desk.',
            '- **Distance:** 20-30 cm from your mouth, slightly to the side so "p" and "b" do not pop. Keep the distance '
            'the same through the take.',
            '- **Three full takes**, start to finish, with the guide video playing on a laptop with its sound off. Leave '
            '2 s of silence at the start of each take, and say "take one", "take two", "take three" before you start.',
            '- **Pace:** natural, like you are telling a friend about a video you made. Do not perform or announce. Small '
            'stumbles are fine; if you trip badly, pause and repeat the sentence, and we will cut it.',
            '- **Timing:** start each phrase when it turns yellow in the guide. Being a few tenths late is fine; we will '
            'line the takes up to the picture.',
            '- **Send** the best take (or all three) as **.m4a or .wav**. Do not convert to mp3 or send it through an app '
            'that recompresses voice notes; a file share or AirDrop is best.', '',
            '## Around the video, live', '',
            '- Live words before and after the film: `talk/script_card.md`; the plan, cues and Q&A: `talk/run_sheet.md`. In the talk the '
            'film is cut at 49.3 s: when your recorded voice stops and the team names come up, count one and click on.', '',
            '## Alternative: narrate live in the room', '',
            'If a recorded voice will not arrive in time, or the room has no sound, play the silent master and say this short version '
            f'live ({sum(len(x[1].split()) for x in LIVE_SHORT)} words), not all {tot["words"]} recorded words. Each line starts on its '
            'picture, at the same film time as the recorded phrase (the guide video shows when). Rehearse it once with the guide, then '
            'speak over the silent master without subtitles. Nerves make people talk fast, so leave the pauses in (the walk\'s silence is '
            'part of the shot). If you fall behind, drop the rest of a line and pick up at the next one; do not rush to catch up.', '',
            '| Film time | Say, live | On screen |', '|---|---|---|'] + [
            f'| {tc(t0)} | "{txt}" | {scr} |' for t0, txt, scr in LIVE_SHORT] + ['']
    with open(os.path.join(OUT, 'narration_for_jonah.md'), 'w') as fh:
        fh.write('\n'.join(out))
    return tot


LIVE_SLIDE = """Worlds: credits and kept failures (for the talk's slide 3 and the 12/15 post)

Credits
- Clip: vtest.avi, OpenCV's sample video (opencv samples/data), 768x576, 10 fps. We show 40 s of it, from 35 s. No licence claim.
- Today, people are shown as filmed: in the editor, anyone the cut-outs catch is drawn with the camera's own pixels.
- The chalk: one Stable Diffusion 1.5 image of the empty plaza: img2img from a chalk-filtered copy at strength 0.7,
  ControlNet depth (Depth Anything V2) + edges (canny), LCM-LoRA, 8 steps, guidance 1.5, seed 0; 78 s to make; made once, offline.
- Empty plaza: the per-pixel median of 150 frames spread over the whole 79.5-s video.
- People: YOLO11 tracks + SAM 2.1 cut-outs, edges cleaned against the empty scene, made offline for every frame.
- Before: our app until 5 Dec (an older build, the demo branch). Our script set the chalk, erased two stripes back to the film
  and turned off the app's slow-motion first crossing. The glitch was our own effect, on by default; we took it out on 5 Dec
  (commit 2fe001e: "People and cars always stay as filmed, so no restyle distorts them").
- Captured frame by frame (virtual clock, software WebGL, 1-3 s a frame) from a local copy of our site, not screen-recorded.
  Cursor moves and key presses scripted; the cursor is drawn in the edit at the logged positions.
- Before the editor shot we removed the scene's opening grass world, off camera.
- Added in the edit: the cursor, crops, two push-ins, held frames, labels, the rule card, the circles (three plain yellow
  ellipses; none crosses a cut-out error), the darkened end frame. No slow motion.

Kept as is (measured, not patched)
- Her cut-out drops her at clip 15.7 s (frame 157) and breaks her at 16.0 and 16.3 s (frames 160 and 163). Shown: 157, 158 (she is back) and 163.
- A rim of filmed grass travels at her feet once she is on the chalk (the cut-out's edge).
- A walker behind the lamp post vanishes for one frame at clip 34.8 s (top of the frame during the walk).
- At clip 37.3 s a man standing between the vans has no mask, so the chalk covers him in the Result.

Jonah, Gary, Kevin, Lucas · CS 180 · Fall 2026
"""


def main():
    args = sys.argv[1:]
    if '--frames' in args:
        fs = [int(x) for x in args[args.index('--frames') + 1].split(',')]
        render(only=fs)
        return
    print(f'timeline: {TOTAL} frames = {TOTAL / FPS:.2f} s')
    for bid, name, n in BEATS:
        a, b = STARTS[bid]
        print(f'  {bid} {name:18s} {t_of(a):6.2f}-{t_of(b):6.2f}  ({n / FPS:.2f} s)')
    cut = render(qa='--qa' in args)
    edl(cut)
    tot = narration_md()
    with open(os.path.join(OUT, 'credits_live_slide.txt'), 'w') as fh:
        fh.write(LIVE_SLIDE)
    print(f'narration: {tot}')
    print('done:', OUT)


if __name__ == '__main__':
    main()
