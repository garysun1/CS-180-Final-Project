"""Rough cut 5 (8 Dec, ~2 am): one look throughout, at Gary's 24 fps.

hook (placeholder) -> Gary's explanation, V5 0-42.6 + "Let's see this in action" (54.95-56.3), native 24 fps, the one-frame
flash at V5 11.6 s replaced -> our montage, four titled shots (A shape / A moment / An object / A distance; stand-ins
until the Veo clips are in) -> Gary's montage, V5 56.9-76 with its own music -> end card.
Audio: Gary's voice; his music as a quiet bed under it, up to full for the montages.

Usage: python3 -I edit16.py [--draft]   ->  out/worlds_v16[_draft].mp4 (+ _edl.json)
"""
import json
import os
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import edit13 as X                      # noqa: E402

E, W, H = X.E, X.W, X.H
FPS = 24
V5 = X.UP + 'd93b17a2-V5.mov'
WORK, OUT, CAP4 = X.WORK, X.OUT, os.path.join(X.FILM, 'cap4')
V5N = os.path.join(WORK, 'v5n')          # V5 at 24 fps, captions cropped (1280x590): f0001 = t 0
V5F = os.path.join(WORK, 'v5full')       # V5 from 56.5 s, full frame: f0001 = t 56.5
INK = (241, 238, 230)
XF = 6
EXPL = [(0.0, 42.6), (54.95, 56.3)]      # Gary's explanation, cut: the editing block (42.6-54.95) goes, his montage shows it
GM = (56.9, 76.0)                        # Gary's montage
FLASH = {279: 280}                       # V5 frame 279 (11.58 s) is a single frame of the unstyled platform


def ensure_frames():
    if not os.path.isdir(V5N) or len(os.listdir(V5N)) < 1800:
        os.makedirs(V5N, exist_ok=True)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', V5, '-vf', 'crop=1280:590:0:0', '-q:v', '2',
                        os.path.join(V5N, 'f%04d.jpg')], check=True)
    if not os.path.isdir(V5F) or len(os.listdir(V5F)) < 450:
        os.makedirs(V5F, exist_ok=True)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', '56.5', '-i', V5, '-q:v', '2', os.path.join(V5F, 'f%04d.jpg')], check=True)


def fit(im):
    if im.size == (W, H):
        return im
    k = min(W / im.width, H / im.height)
    im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    bg = Image.new('RGB', (W, H)); bg.paste(im, ((W - im.width) // 2, (H - im.height) // 2)); return bg


def title(im, big, small=None, a=1.0):
    """Gary-style label, bigger: white, bold, bottom left, on a soft shadow."""
    if a <= 0:
        return im
    lay = Image.new('RGBA', (W, 260), (0, 0, 0, 0)); d = ImageDraw.Draw(lay)
    fb, fs = E.font(600, 92), E.font(500, 30)
    d.text((100, 40), big, font=fb, fill=(0, 0, 0, 200))
    if small:
        d.text((104, 160), small, font=fs, fill=(0, 0, 0, 200))
    sh = lay.filter(ImageFilter.GaussianBlur(10))
    d2 = ImageDraw.Draw(sh)
    d2.text((96, 34), big, font=fb, fill=INK + (255,))
    if small:
        d2.text((100, 156), small, font=fs, fill=(220, 216, 206, 255))
    if a < 1:
        sh.putalpha(sh.getchannel('A').point(lambda v: int(v * a)))
    im.paste(sh, (0, H - 300), sh)
    return im


def title_alpha(i, n, t_in=4, hold=int(2.6 * FPS), t_out=8):
    if i < t_in:
        return 0.0
    if i < t_in + 6:
        return (i - t_in + 1) / 6
    if i < t_in + 6 + hold:
        return 1.0
    return max(0.0, 1 - (i - (t_in + 6 + hold)) / t_out)


# ---- segments: (name, n, get(i), xf)
def seg_frames(name, paths, xf=XF, big=None, small=None, crop=None):
    cache = {}

    def get(i):
        p = paths[i]
        if p not in cache:
            cache.clear(); im = Image.open(p).convert('RGB')
            cache[p] = fit(im.crop(crop) if crop else im)
        im = cache[p].copy()
        if big:
            title(im, big, small, title_alpha(i, len(paths)))
        return im
    return (name, len(paths), get, xf)


def resample(paths, fps_in, dur=None, start=0.0):
    """frames shot at fps_in, played at 1x at 24 fps"""
    n = int(round((dur if dur else len(paths) / fps_in - start) * FPS))
    return [paths[min(len(paths) - 1, int(round(start * fps_in + k * fps_in / FPS)))] for k in range(n)]


def seq():
    S = []
    slate = Image.new('RGB', (W, H), (18, 18, 17)); d = ImageDraw.Draw(slate)
    E.draw_text(d, (160, 430), 'CS 180, traced in the air', E.font(600, 72), INK)
    E.draw_text(d, (164, 540), 'The team’s recording goes here (hook, about 4 s).', E.font(500, 40), (160, 155, 145))
    S.append(('hook', 4 * FPS, lambda i: slate.copy(), 0))
    ex = []
    for a, b in EXPL:
        for k in range(int(round(a * FPS)) + 1, int(round(b * FPS)) + 1):
            ex.append(os.path.join(V5N, f'f{FLASH.get(k, k):04d}.jpg'))
    S.append(seg_frames('explain', ex, xf=0))
    # our montage: stand-ins until the Veo clips are in
    pen = [os.path.join(CAP4, 'penrose', f'f{k:04d}.jpg') for k in range(4, 184)]
    S.append(seg_frames('shape', resample(pen, 30, dur=5.0), xf=0, big='A shape', small='Stand-in: Veo clip to come',
                        crop=(240, 0, 1680, 1080)))
    cor = sorted(os.path.join(WORK, 'rec_corridor', f) for f in os.listdir(os.path.join(WORK, 'rec_corridor')))
    S.append(seg_frames('moment', resample(cor, 30, dur=5.5, start=3.0), big='A moment', small='Stand-in: Veo clip to come'))
    mi = sorted(os.path.join(WORK, 'rec_miami', f) for f in os.listdir(os.path.join(WORK, 'rec_miami')))
    S.append(seg_frames('rally', resample(mi, 25, dur=6.5, start=1.2), big='A rally', small='Brush mask in our editor, by our team · broadcast clip: Tennis TV'))
    m = X.cap4('crowd'); crowd = [os.path.join(CAP4, 'crowd', f'f{i:04d}.jpg') for i in sorted(m)]
    S.append(seg_frames('object', resample(crowd, 30), big='An object', small='Stand-in: Veo clip to come',
                        crop=(20, 84, 1600, 972)))
    t2 = [os.path.join(CAP4, 'tunnel2', f'f{k:04d}.jpg') for k in range(4, 168)]
    S.append(seg_frames('distance', resample(t2, 30, dur=5.0), big='A distance', small='Stand-in: Veo clip to come'))
    gm = [os.path.join(V5F, f'f{k:04d}.jpg') for k in range(int(round((GM[0] - 56.5) * FPS)) + 1, int(round((GM[1] - 56.5) * FPS)) + 1)]
    S.append(seg_frames('gary_montage', gm, xf=XF))
    end = end_card()
    S.append(('end', 4 * FPS, lambda i: end.copy(), 12))
    return S


def end_card():
    im = Image.new('RGB', (W, H), (14, 14, 13)); d = ImageDraw.Draw(im)
    E.draw_text(d, (160, 400), 'Worlds', E.font(600, 150), INK)
    E.draw_text(d, (166, 490), 'Jonah, Gary, Kevin, Lucas · CS 180 · Fall 2026', E.font(500, 46), (189, 184, 172))
    small = ['Fixed camera only. Our cut-outs of people still flicker.',
             'How it works and the subway montage: from Gary’s demo video (screen recordings and diagrams by our team).',
             'Rally: our team, on a Tennis TV broadcast clip. Stand-in shots until the new clips are in.']
    for k, s in enumerate(small):
        E.draw_text(d, (166, 800 + 40 * k), s, E.font(400, 26), (143, 138, 128))
    return im


def timeline(S):
    starts, t = [], 0
    for k, (name, n, get, xf) in enumerate(S):
        if k:
            t -= xf
        starts.append(t); t += n
    return starts, t


# ---- audio (numpy, 48 kHz mono float)
SR = 48000


def v5_audio():
    p = os.path.join(WORK, 'v5f.pcm')
    if not os.path.exists(p):
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', V5, '-ac', '1', '-ar', str(SR), '-f', 'f32le', p], check=True)
    return np.fromfile(p, dtype=np.float32)


def cut(a, t0, t1):
    return a[int(t0 * SR):int(t1 * SR)].copy()


def xfade_cat(parts, d=0.03):
    out = parts[0]
    for p in parts[1:]:
        n = int(d * SR); r = np.linspace(0, 1, n, dtype=np.float32)
        out = np.concatenate([out[:-n], out[-n:] * (1 - r) + p[:n] * r, p[n:]])
    return out


def music_loop(a, length):
    """Gary's bed, 57.0-75.5, looped with 1 s crossfades"""
    body = cut(a, 57.0, 75.5); out = body
    while len(out) < length * SR:
        out = xfade_cat([out, body], 1.0)
    return out[:int(length * SR)]


def build_audio(S, starts, total, wav):
    a = v5_audio(); T = total / FPS
    mix = np.zeros(int(T * SR) + SR, dtype=np.float32)
    k_ex = [s[0] for s in S].index('explain'); k_gm = [s[0] for s in S].index('gary_montage')
    t_ex = starts[k_ex] / FPS; t_gm = starts[k_gm] / FPS
    voice = xfade_cat([cut(a, *EXPL[0]), cut(a, *EXPL[1])])
    mix[int(t_ex * SR):int(t_ex * SR) + len(voice)] += voice
    t_voice_end = t_ex + len(voice) / SR
    # bed: from the explanation's start to Gary's montage, looped; quiet under the voice, full after it
    bed = music_loop(a, t_gm - t_ex + 1.0)
    g = np.full(len(bed), 10 ** (-17 / 20), dtype=np.float32)
    i0 = int((t_voice_end - t_ex - 0.2) * SR); i1 = i0 + int(1.2 * SR)
    g[i0:i1] = np.linspace(g[0], 1.0, i1 - i0); g[i1:] = 1.0
    g[:int(1.5 * SR)] *= np.linspace(0, 1, int(1.5 * SR))
    bed *= g
    # Gary's montage keeps its own music, in sync with its cuts; 1 s crossfade from the bed
    gm = cut(a, GM[0], GM[1] + 0.0)
    n = int(1.0 * SR); r = np.linspace(0, 1, n, dtype=np.float32)
    s0 = int(t_ex * SR); sg = int(t_gm * SR)
    bed[sg - s0:sg - s0 + n] *= (1 - r); bed[sg - s0 + n:] = 0
    mix[s0:s0 + len(bed)] += bed[:len(mix) - s0]
    gm[:n] *= r
    mix[sg:sg + len(gm)] += gm[:len(mix) - sg]
    tail = mix[sg + len(gm) - int(0.5 * SR):]           # end card: let it ring out of the montage's own ending
    mix = mix[:int(T * SR)]
    fo = int(2.0 * SR); mix[-fo:] *= np.linspace(1, 0, fo)
    pcm = os.path.join(WORK, 'a16.f32')
    np.clip(mix, -1, 1).astype(np.float32).tofile(pcm)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', pcm, '-ac', '2', wav], check=True)


def render(draft=False):
    ensure_frames()
    S = seq(); starts, total = timeline(S)
    name = 'worlds_v16' + ('_draft' if draft else '')
    vid = os.path.join(WORK, name + '_video.mp4'); wav = os.path.join(WORK, name + '_audio.wav'); out = os.path.join(OUT, name + '.mp4')
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                          '-c:v', 'libx264', '-preset', 'veryfast' if draft else 'medium', '-crf', '22' if draft else '17',
                          '-pix_fmt', 'yuv420p', vid], stdin=subprocess.PIPE)
    black = Image.new('RGB', (W, H))
    for t in range(total):
        act = [(k, t - starts[k]) for k in range(len(S)) if 0 <= t - starts[k] < S[k][1]]
        if len(act) == 1:
            k, i = act[0]; im = S[k][2](i)
            if S[k][0] == 'end' and i > S[k][1] - 15:
                im = Image.blend(im, black, (i - (S[k][1] - 15)) / 15)
        else:
            (ka, ia), (kb, ib) = act[-2], act[-1]
            a = (ib + 1) / (S[kb][3] + 1); a = a * a * (3 - 2 * a)
            im = Image.blend(S[ka][2](ia), S[kb][2](ib), a)
        p.stdin.write(im.tobytes())
    p.stdin.close(); p.wait()
    build_audio(S, starts, total, wav)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', vid, '-i', wav, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
                    '-shortest', '-movflags', '+faststart', out], check=True)
    edl = [{'seg': s[0], 'start': round(starts[k] / FPS, 2), 'dur': round(s[1] / FPS, 2)} for k, s in enumerate(S)]
    json.dump({'total_s': round(total / FPS, 2), 'fps': FPS, 'segments': edl}, open(os.path.join(OUT, name + '_edl.json'), 'w'), indent=1)
    print('wrote', out, f'{total / FPS:.2f} s')


if __name__ == '__main__':
    render('--draft' in sys.argv)
