"""Rough cut 4: the same order as cut 3, polished. Montage shots full frame (editor chrome cropped off, the cursor kept),
the Penrose shot pillarboxed on a blurred copy of itself, short crossfades, one quiet line of type where a shot needs a
disclosure, the rest of the disclosures on the end card.

Usage: python3 -I edit15.py [--draft]   ->  out/worlds_v15[_draft].mp4 (+ _edl.json)
"""
import json
import os
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import edit13 as X                      # noqa: E402
import edit14 as Y                      # noqa: E402

E, W, H, FPS = X.E, X.W, X.H, X.FPS
CAP4 = Y.CAP4
EDITOR_PIC = (20, 84, 1600, 972)        # the picture inside the editor at 1920x1080 (crowd, street): solved from click positions
PRESENT_PIC = (240, 0, 1680, 1080)      # Present view of the plaza (4:3)
XF = 8                                  # crossfade, frames
INK = (241, 238, 230)


# ---- type
def note(im, text, y=None):
    """One quiet line, bottom left: no box, a soft shadow for legibility."""
    f = E.font(500, 28)
    lay = Image.new('RGBA', (W, 80), (0, 0, 0, 0)); d = ImageDraw.Draw(lay)
    d.text((62, 22), text, font=f, fill=(0, 0, 0, 170))
    sh = lay.filter(ImageFilter.GaussianBlur(4))
    d2 = ImageDraw.Draw(sh); d2.text((60, 20), text, font=f, fill=INK + (235,))
    im.paste(sh, (0, (H - 100) if y is None else y), sh)
    return im


# ---- frame sources: each segment is (name, n, get(i) -> PIL RGB 1920x1080, audio tag)
def frames_from(paths_meta, crop=None, pillar=False, label=None):
    cache = {}

    def get(i):
        path, meta = paths_meta[i]
        if path not in cache:
            cache.clear(); cache[path] = Image.open(path).convert('RGB')
        im = cache[path].copy()
        if meta is not None:
            E.draw_cursor(im, meta['cursor'], meta['button'] == 'down')
        if crop:
            im = im.crop(crop)
        if pillar:
            bg = im.resize((W, int(W * im.height / im.width))).crop((0, 0, W, H)) if im.width / im.height < W / H else im.resize((W, H))
            bg = bg.filter(ImageFilter.GaussianBlur(40)).point(lambda v: int(v * 0.45))
            fg = im.resize((int(H * im.width / im.height), H), Image.LANCZOS)
            bg.paste(fg, ((W - fg.width) // 2, 0)); im = bg
        elif im.size != (W, H):
            r = min(W / im.width, H / im.height); fg = im.resize((round(im.width * r), round(im.height * r)), Image.LANCZOS)
            im = Image.new('RGB', (W, H)); im.paste(fg, ((W - fg.width) // 2, (H - fg.height) // 2))
        if label:
            note(im, label)
        return im
    return len(paths_meta), get


def ed(shot, rng, hold=0):
    m = X.cap4(shot); idx = list(rng) + [list(rng)[-1]] * hold
    return [(os.path.join(CAP4, shot, f'f{i:04d}.jpg'), m[i]) for i in idx]


def seq():
    S = []
    slate = Y.placeholder(['CS 180, traced in the air', 'The team’s recording goes here (hook, about 5–8 s).'])
    S.append(('hook', 5 * FPS, lambda i: slate.copy(), 'silence', 0))
    g = os.path.join(X.WORK, 'rec_gary'); n = len(os.listdir(g))
    S.append(('gary',) + frames_from([(os.path.join(g, f'f{k:04d}.jpg'), None) for k in range(1, n + 1)],
                                     label='Screen recording by our team') + ('gary', 0))
    pd = os.path.join(CAP4, 'penrose')
    S.append(('penrose',) + frames_from([(os.path.join(pd, f'f{k:04d}.jpg'), None) for k in range(4, 184)], crop=PRESENT_PIC, pillar=True,
                                        label='Mask drawn into the editor by a script, every frame') + ('music', 6))
    cd = os.path.join(X.WORK, 'rec_corridor'); n = len(os.listdir(cd))
    S.append(('corridor',) + frames_from([(os.path.join(cd, f'f{k:04d}.jpg'), None) for k in range(1, n + 1)],
                                         label='Screen recording by our team. Each change placed by hand in the editor.') + ('music', XF))
    m = X.cap4('crowd')
    S.append(('neon',) + frames_from(ed('crowd', sorted(m), 10), crop=EDITOR_PIC) + ('music', XF))
    t2 = os.path.join(CAP4, 'tunnel2')
    if os.path.exists(os.path.join(t2, 'manifest.json')):      # smooth: the threshold moved by a script, Softer edge, Present view
        S.append(('depth',) + frames_from([(os.path.join(t2, f'f{k:04d}.jpg'), None) for k in range(4, 168)],
                                          label='Depth threshold moved by a script, every frame') + ('music', XF))
    else:
        S.append(('depth',) + frames_from(ed('tunnel', range(10, 152), 12), crop=EDITOR_PIC) + ('music', XF))
    end = end_card()
    S.append(('end', 4 * FPS, lambda i: end.copy(), 'music', 12))
    return S


def end_card():
    im = Image.new('RGB', (W, H), (14, 14, 13)); d = ImageDraw.Draw(im)
    E.draw_text(d, (160, 400), 'Worlds', E.font(600, 150), INK)
    E.draw_text(d, (166, 490), 'Jonah, Gary, Kevin, Lucas · CS 180 · Fall 2026', E.font(500, 46), (189, 184, 172))
    small = ['Fixed camera only. Our cut-outs of people still flicker.',
             'Plaza, crowd and street: our editor (6 Dec build), cursor drawn in the edit. Subway and corridor: screen recordings by our team.',
             'The Penrose mask and the depth threshold on the road were set by a script, every frame. Plaza: OpenCV’s sample video.',
             'Corridor styles follow “Two dingoes standing in a grassy bushland”, unknown artist, Wellcome Collection, CC BY 4.0.']
    for k, s in enumerate(small):
        E.draw_text(d, (166, 800 + 40 * k), s, E.font(400, 26), (143, 138, 128))
    return im


def timeline(S):
    """start frame of each segment; a segment with xf > 0 overlaps the previous one by xf frames (a crossfade, or a dip for 'penrose')."""
    starts, t = [], 0
    for k, (name, n, get, audio, xf) in enumerate(S):
        if k and name != 'penrose':
            t -= xf
        starts.append(t); t += n
    return starts, t


def render(draft=False):
    X.extract(); Y.extract_gary()
    S = seq(); starts, total = timeline(S)
    name = 'worlds_v15' + ('_draft' if draft else '')
    vid = os.path.join(X.WORK, name + '_video.mp4'); wav = os.path.join(X.WORK, name + '_audio.wav'); out = os.path.join(X.OUT, name + '.mp4')
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                          '-c:v', 'libx264', '-preset', 'veryfast' if draft else 'medium', '-crf', '23' if draft else '17',
                          '-pix_fmt', 'yuv420p', vid], stdin=subprocess.PIPE)
    black = Image.new('RGB', (W, H))
    for t in range(total):
        act = [(k, t - starts[k]) for k in range(len(S)) if 0 <= t - starts[k] < S[k][1]]
        if len(act) == 1:
            k, i = act[0]; im = S[k][2](i)
            if S[k][0] == 'penrose' and i < S[k][4]:                       # dip in from black after "Let's see this in action."
                im = Image.blend(black, im, (i + 1) / (S[k][4] + 1))
            if S[k][0] == 'end' and i > S[k][1] - 15:                      # fade out
                im = Image.blend(im, black, (i - (S[k][1] - 15)) / 15)
        else:
            (ka, ia), (kb, ib) = act[-2], act[-1]
            a = (ib + 1) / (S[kb][4] + 1); a = a * a * (3 - 2 * a)
            im = Image.blend(S[ka][2](ia), S[kb][2](ib), a)
        p.stdin.write(im.tobytes())
    p.stdin.close(); p.wait()
    # audio: silence, Gary's voice, then his music from the Penrose shot to the end
    t_hook = starts[1] / FPS; t_gary = S[1][1] / FPS; t_music = (total - starts[2]) / FPS
    fc = (f"anullsrc=r=48000:cl=mono,atrim=0:{t_hook:.3f}[s0];"
          f"[0:a]atrim=0:{t_gary:.3f},asetpts=PTS-STARTPTS,aresample=48000[g];"
          f"[0:a]atrim={Y.MUSIC_T0}:71.0,asetpts=PTS-STARTPTS,aresample=48000[m1];"
          f"[0:a]atrim=57.0,asetpts=PTS-STARTPTS,aresample=48000[m2];"
          f"[m1][m2]acrossfade=d=0.8[mm];"
          f"[mm]atrim=0:{t_music:.3f},afade=t=out:st={max(0, t_music - 2.5):.3f}:d=2.5[m];"
          f"[s0][g][m]concat=n=3:v=0:a=1[a]")
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', Y.V5, '-filter_complex', fc, '-map', '[a]', '-ac', '2', wav], check=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', vid, '-i', wav, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
                    '-shortest', '-movflags', '+faststart', out], check=True)
    edl = [{'seg': s[0], 'start': round(starts[k] / FPS, 2), 'dur': round(s[1] / FPS, 2), 'audio': s[3]} for k, s in enumerate(S)]
    json.dump({'total_s': round(total / FPS, 2), 'segments': edl}, open(os.path.join(X.OUT, name + '_edl.json'), 'w'), indent=1)
    print('wrote', out, f'{total / FPS:.2f} s')


if __name__ == '__main__':
    render('--draft' in sys.argv)
