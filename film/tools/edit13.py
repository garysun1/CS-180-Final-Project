"""The 1:30 talk film (8 Dec night): the team's two screen recordings (7 Dec build, timed styles) + our 6 Dec captures.
python3 -I edit13.py [--captions] [--draft]  ->  v13/out/worlds_v13[_captions].mp4
Everything added in the edit: crops (recordings cropped to their picture), held frames, the cursor on the 6 Dec
captures (drawn at the logged position), labels, titles, captions, end card. No speed changes: all motion at 1x.
"""
import json, math, os, subprocess, sys
from PIL import Image, ImageDraw
HERE = os.path.dirname(os.path.abspath(__file__)); V13 = os.path.dirname(HERE); V12 = os.path.dirname(V13)
sys.path.insert(0, os.path.join(V12, 'film', 'tools'))
import edit as E                                   # fonts, labels, the cursor sprite (the talk cut's helpers)
FILM = os.path.join(V12, 'film'); UP = '/root/.claude/uploads/3b1fae60-d297-513a-95fe-6f9df871f52b/'
WORK = os.path.join(V13, 'work'); OUT = os.path.join(V13, 'out')
W, H, FPS = 1920, 1080, 30
CORRIDOR = UP + 'a5c99b87-Screen_Recording_2026-12-07_at_11.00.34PM.mov'
ROOM = UP + 'a69235d7-worlds-editor-latest.mov'
REC = {   # name: (file, start s, dur s, crop or None)  ->  WORK/rec_<name>/f%04d.jpg at 30 fps
    'corridor': (CORRIDOR, 1.5, 11.0, 'crop=747:419:11:99'),
    'room_ui': (ROOM, 1.0, 6.0, None),
    'room_a': (ROOM, 19.2, 3.4, 'crop=940:528:20:84'),     # the loop restarts at 19.2 s: clip 0.0-3.4
    'room_b': (ROOM, 26.0, 7.0, 'crop=940:528:20:84'),     # clip 6.8-13.8
}
L_REC = ['Screen recording by our team · 7 Dec build', 'Each change placed by hand in the editor (Timed)']
L_CAP = ['Our editor, 6 Dec build · cursor scripted', 'Captured frame by frame']
L_HOW = ['Our editor, 6 Dec build · How it works view']
L_SCRIPT = ['Our editor, 6 Dec build · Present view', 'Mask moved by a script every frame, not an editor tool']
ACCENT = (232, 197, 71)


def extract():
    for name, (f, ss, t, crop) in REC.items():
        d = os.path.join(WORK, 'rec_' + name)
        if os.path.isdir(d) and len(os.listdir(d)) >= int(t * FPS) - 1:
            continue
        os.makedirs(d, exist_ok=True)
        vf = 'fps=30,' + (crop + ',' if crop else '') + 'scale=1920:-2:flags=lanczos'
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', str(ss), '-i', f, '-t', str(t), '-vf', vf, '-q:v', '2',
                        os.path.join(d, 'f%04d.jpg')], check=True)


def fit(im):   # letterbox to 1920x1080 on black
    if im.size == (W, H):
        return im
    k = min(W / im.width, H / im.height)
    im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    bg = Image.new('RGB', (W, H)); bg.paste(im, ((W - im.width) // 2, (H - im.height) // 2)); return bg


def load(p):
    return fit(E.load(p))


def man(path):
    m = json.load(open(path)); return m['frames'] if 'frames' in m else m


CUSTOM = {f['i']: f for f in man(os.path.join(FILM, 'cap3', 'custom', 'manifest.json'))}
HAND = {f['i']: f for f in json.load(open(os.path.join(FILM, 'cap2', 'manifest.json')))['shots']['hand']['frames_list']}


def cap4(shot):
    return {f['i']: f for f in man(os.path.join(FILM, 'cap4', shot, 'manifest.json'))}


# ---- the timeline: segments of (kind, spec, label, title, captions [(t0, t1, text)] relative to the segment)
def rec(name):
    d = os.path.join(WORK, 'rec_' + name); n = len(os.listdir(d))
    return [('img', os.path.join(d, f'f{i:04d}.jpg'), None) for i in range(1, n + 1)]


def editor(dirpath, meta, idx):
    return [('img', os.path.join(dirpath, f'f{i:04d}.jpg'), meta[i]) for i in idx]


def hold(frames, n):
    return frames + [frames[-1]] * n


def seq():
    C3 = os.path.join(FILM, 'cap3', 'custom'); C2 = os.path.join(FILM, 'cap2')
    play = [i for i in range(187, 217) for _ in range(3)]
    how = {k: os.path.join(C2, 'how', k + '.jpg') for k in ['f0003', 'f0004', 'f0005', 'f0006', 'f0007']}
    S = []
    S.append(('corridor', rec('corridor'), L_REC, None, [(0.4, 1.9, 'Watch the door.'), (6.0, 8.0, 'He isn’t causing any of this.'),
                                                         (8.1, 11.0, 'We picked the moment, and the spot, in our editor.')]))
    S.append(('room_ui', rec('room_ui'), L_REC, None, [(0.3, 3.3, 'Pause on his hand. Click the sofa. Pick a style.'),
                                                       (3.4, 6.0, 'It starts there, and spreads from where you clicked.')]))
    S.append(('room_a', rec('room_a'), L_REC, None, []))
    for k, sec, cap in [('f0003', 1.6, 'Under the hood:'), ('f0004', 3.8, 'take the median of every frame, and the people disappear.'),
                        ('f0005', 3.8, 'Stable Diffusion paints that empty plaza, once for each style.'),
                        ('f0006', 2.4, 'We cut every person out of every frame,'), ('f0007', 2.4, 'and put them back on top, as filmed.')]:
        S.append(('how_' + k, [('img', how[k], None)] * round(sec * FPS), L_HOW, None, [(0.15 if k == 'f0003' else 0.0, sec, cap)]))
    S.append(('line', hold(editor(os.path.join(C2, 'hand'), HAND, range(75, 176)), 20), L_CAP, None,
              [(0.2, 4.0, 'We started with one line, and people crossed it into another world.')]))
    F = cap4('fog'); fd = os.path.join(FILM, 'cap4', 'fog')
    S.append(('fog', hold(editor(fd, F, range(12, 119)), 10), L_CAP, None, [(0.1, 3.9, 'Now you can click a distance, and everything farther turns,')]))
    S.append(('brush', editor(C3, CUSTOM, range(92, 170)), L_CAP, None, [(0.0, 2.6, 'paint it on by hand,')]))
    Pm = cap4('porthole'); pd = os.path.join(FILM, 'cap4', 'porthole')
    S.append(('porthole', hold(editor(pd, Pm, range(14, 70)), 14), L_CAP, None, [(0.0, 2.3, 'or drop a circle.')]))
    S.append(('play', hold(editor(C3, CUSTOM, play), 15), L_CAP, None, [(0.1, 3.5, 'Each world is drawn once, so the painting can’t flicker.')]))
    # montage: one idea per shot, a small title on each
    sw = os.path.join(FILM, 'cap4', 'sweep')
    for shot, title, cap, rng, extra in [
            ('hover', 'Point at any object', None, range(40, 122), 0),
            ('scroll', 'Change the painter', 'Scroll, and the building changes painter.', None, 10),
            ('portal', 'A hole in the lawn', 'Drop a portal in the lawn.', None, 0),
            ('tunnel', 'The world rolls in', 'Click closer, and the world rolls in.', range(10, 152), 0),
            ('sweep', 'Spin it', 'Or let a script spin the mask, every frame.', range(6, 156), 0),
            ('crowd', 'Neon city', 'Turn a night street neon.', None, 0)]:
        if shot == 'sweep':
            if not os.path.exists(os.path.join(sw, 'manifest.json')):
                continue
            fr = [('img', os.path.join(sw, f'f{i:04d}.jpg'), None) for i in rng]     # no pointer: nobody is using a tool
            S.append((shot, fr, L_SCRIPT, title, [(0.2, 5.0, cap)]))
            continue
        m = cap4(shot); fr = hold(editor(os.path.join(FILM, 'cap4', shot), m, rng or sorted(m)), extra)
        S.append((shot, fr, L_CAP, title, [(0.15, len(fr) / FPS, cap)] if cap else []))
    S.append(('room_b', rec('room_b'), L_REC, 'The room follows him', [(0.4, 3.4, 'And a room that follows him around.')]))
    S.append(('end', [('end', None, None)] * (4 * FPS), None, None, []))
    return S


# ---- overlays
def text_band(lines, size, y_bottom, weight=500):
    f = E.font(weight, size); pad_x, pad_y, gap = 26, 14, 8
    ws = [E.text_len(f, s) for s in lines]; asc, desc = f.getmetrics(); lh = asc + desc
    bw = int(max(ws)) + 2 * pad_x; bh = lh * len(lines) + gap * (len(lines) - 1) + 2 * pad_y
    lay = Image.new('RGBA', (bw, bh), (0, 0, 0, 0)); d = ImageDraw.Draw(lay)
    d.rounded_rectangle((0, 0, bw - 1, bh - 1), radius=8, fill=(0, 0, 0, 175))
    for k, s in enumerate(lines):
        E.draw_text(d, (pad_x + (bw - 2 * pad_x - ws[k]) / 2, pad_y + asc + k * (lh + gap)), s, f, (255, 255, 255, 255))
    return lay, ((W - bw) // 2, y_bottom - bh)


def wrap(s, f, maxw):
    out, cur = [], ''
    for w_ in s.split(' '):
        t = (cur + ' ' + w_).strip()
        if E.text_len(f, t) > maxw and cur:
            out.append(cur); cur = w_
        else:
            cur = t
    return out + [cur]


_cache = {}


def caption_layer(s):
    if ('c', s) not in _cache:
        _cache[('c', s)] = text_band(wrap(s, E.font(500, 50), 1500), 50, 1040)
    return _cache[('c', s)]


def title_layer(s):
    if ('t', s) not in _cache:
        f = E.font(600, 60); asc, desc = f.getmetrics(); bw = int(E.text_len(f, s)) + 56; bh = asc + desc + 28
        lay = Image.new('RGBA', (bw, bh), (0, 0, 0, 0)); d = ImageDraw.Draw(lay)
        d.rounded_rectangle((0, 0, bw - 1, bh - 1), radius=8, fill=(0, 0, 0, 175))
        d.rectangle((0, 8, 6, bh - 9), fill=ACCENT + (255,))
        E.draw_text(d, (30, 14 + asc), s, f, (255, 255, 255, 255))
        _cache[('t', s)] = lay
    return _cache[('t', s)]


def end_card():
    im = Image.new('RGB', (W, H), (18, 18, 17)); d = ImageDraw.Draw(im)
    E.draw_text(d, (160, 420), 'Worlds', E.font(600, 150), (241, 238, 230))
    E.draw_text(d, (166, 510), 'Jonah, Gary, Kevin, Lucas · CS 180 · Fall 2026', E.font(500, 46), (189, 184, 172))
    small = ['Fixed camera only. Our cut-outs of people still flicker.',
             'Corridor styles follow a reference image: “Two dingoes standing in a grassy bushland”,',
             'unknown artist, Wellcome Collection, CC BY 4.0. Plaza: OpenCV’s sample video.',
             'Added in the edit: crops, held frames, the cursor on the 6 Dec captures, labels, titles, captions.',
             'The spinning mask was moved by a script that calls the editor’s brush every frame.']
    for k, s in enumerate(small):
        E.draw_text(d, (166, 780 + 42 * k), s, E.font(400, 28), (143, 138, 128))
    return im


def render(captions, draft=False):
    extract()
    S = seq(); total = sum(len(s[1]) for s in S)
    os.makedirs(OUT, exist_ok=True)
    name = 'worlds_v13' + ('_captions' if captions else '') + ('_draft' if draft else '')
    out = os.path.join(OUT, name + '.mp4')
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                          '-c:v', 'libx264', '-preset', 'veryfast' if draft else 'medium', '-crf', '24' if draft else '18',
                          '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], stdin=subprocess.PIPE)
    end = end_card(); edl = []; t0 = 0; last = (None, None)
    for sid, frames, label, title, caps in S:
        edl.append({'seg': sid, 'start': round(t0 / FPS, 2), 'dur': round(len(frames) / FPS, 2), 'label': label, 'title': title,
                    'captions': [(round(t0 / FPS + a, 2), round(t0 / FPS + b, 2), c) for a, b, c in caps]})
        for k, (kind, path, meta) in enumerate(frames):
            if kind == 'end':
                im = end.copy()
            else:
                if last[0] != path:
                    last = (path, load(path))
                im = last[1].copy()
                if meta is not None:
                    E.draw_cursor(im, meta['cursor'], meta['button'] == 'down')
            if label:
                lay, pos, _ = E.label_box(label, top=40, x=40, tight=True)
                if sid.startswith('how_'):                      # (the view's own tile label is top left)
                    pos = (W - 40 - lay.width, 40)
                im.paste(lay, pos, lay)
            if title:
                tl = title_layer(title); im.paste(tl, (40, 150), tl)
            if captions:
                ts = k / FPS
                for a, b, c in caps:
                    if a <= ts < b:
                        lay, pos = caption_layer(c); im.paste(lay, pos, lay)
            p.stdin.write(im.tobytes())
        t0 += len(frames)
    p.stdin.close(); p.wait()
    json.dump({'total_s': round(total / FPS, 2), 'segments': edl}, open(os.path.join(OUT, name + '_edl.json'), 'w'), indent=1)
    print('wrote', out, f'{total / FPS:.2f} s')


if __name__ == '__main__':
    render('--captions' in sys.argv, '--draft' in sys.argv)
