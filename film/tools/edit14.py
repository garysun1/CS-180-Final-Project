"""Rough cut 3 of the 1:30 film, in Jonah's order (8 Dec, ~12:30 am):
hook (CS 180 traced in the air: placeholder until the team's recording) -> Gary's V5 explanation with its own voice,
his burnt-in captions cropped off -> Penrose mask (script) -> the corridor doors -> neon city -> depth rolls in -> end.
No captions. Small source labels only (in the letterbox bar where there is one).

Usage: python3 -I edit14.py [--draft]   ->  out/worlds_v14[_draft].mp4 (+ _edl.json)
"""
import json
import os
import subprocess
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import edit13 as X                      # noqa: E402  (REC extraction, fit, load, cap4, editor, hold, E helpers)

E, W, H, FPS = X.E, X.W, X.H, X.FPS
UP = X.UP
V5 = UP + 'd93b17a2-V5.mov'
WORK, OUT = X.WORK, X.OUT
CAP4 = os.path.join(X.FILM, 'cap4')

GARY_T0, GARY_T1 = 0.0, 56.0            # his voice runs 0:01-0:56 ("Let's see this in action.")
MUSIC_T0 = 56.9                         # his music bed, 0:57 to the end
GARY_CROP = 'crop=1280:590:0:0'         # his captions sit at y >= ~596 (3-line) of 720

L_GARY = ['Screen recording by our team · newer build (subway)']
L_REC = X.L_REC
L_CAP = X.L_CAP
L_GEO = ['Our editor, 6 Dec build · Present view', 'Mask drawn by a script every frame, not an editor tool']


def extract_gary():
    d = os.path.join(WORK, 'rec_gary')
    if os.path.isdir(d) and len(os.listdir(d)) >= int((GARY_T1 - GARY_T0) * FPS) - 2:
        return
    os.makedirs(d, exist_ok=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', str(GARY_T0), '-t', str(GARY_T1 - GARY_T0), '-i', V5,
                    '-vf', f'fps={FPS},{GARY_CROP},scale=1920:-2:flags=lanczos', '-q:v', '2', os.path.join(d, 'f%04d.jpg')], check=True)


def placeholder(lines):
    im = Image.new('RGB', (W, H), (18, 18, 17)); d = ImageDraw.Draw(im)
    E.draw_text(d, (160, 430), lines[0], E.font(600, 72), (241, 238, 230))
    for k, s in enumerate(lines[1:]):
        E.draw_text(d, (164, 540 + 56 * k), s, E.font(500, 40), (160, 155, 145))
    return im


def end_card():
    im = Image.new('RGB', (W, H), (18, 18, 17)); d = ImageDraw.Draw(im)
    E.draw_text(d, (160, 420), 'Worlds', E.font(600, 150), (241, 238, 230))
    E.draw_text(d, (166, 510), 'Jonah, Gary, Kevin, Lucas · CS 180 · Fall 2026', E.font(500, 46), (189, 184, 172))
    small = ['Fixed camera only. Our cut-outs of people still flicker.',
             'Corridor styles follow a reference image: “Two dingoes standing in a grassy bushland”,',
             'unknown artist, Wellcome Collection, CC BY 4.0. Plaza: OpenCV’s sample video.',
             'The Penrose mask was drawn by a script into the editor’s own masks, every frame.']
    for k, s in enumerate(small):
        E.draw_text(d, (166, 800 + 42 * k), s, E.font(400, 28), (143, 138, 128))
    return im


def seq():
    S = []
    S.append(('hook', [('slate', 'hook', None)] * (5 * FPS), None, 'silence'))
    g = os.path.join(WORK, 'rec_gary'); n = len(os.listdir(g))
    S.append(('gary', [('img', os.path.join(g, f'f{i:04d}.jpg'), None) for i in range(1, n + 1)], L_GARY, 'gary'))
    pd = os.path.join(CAP4, 'penrose')
    S.append(('penrose', [('img', os.path.join(pd, f'f{i:04d}.jpg'), None) for i in range(4, 184)], L_GEO, 'music'))
    S.append(('corridor', X.rec('corridor'), L_REC, 'music'))
    m = X.cap4('crowd'); S.append(('neon', X.hold(X.editor(os.path.join(CAP4, 'crowd'), m, sorted(m)), 10), L_CAP, 'music'))
    m = X.cap4('tunnel'); S.append(('depth', X.hold(X.editor(os.path.join(CAP4, 'tunnel'), m, range(10, 152)), 12), L_CAP, 'music'))
    S.append(('end', [('end', None, None)] * (3 * FPS), None, 'music'))
    return S


def build_audio(S, out_wav):
    """silence for the hook, Gary's voice under his part, then his music bed (looped once, crossfaded) to the end."""
    t_hook = len(S[0][1]) / FPS
    t_gary = len(S[1][1]) / FPS
    t_music = sum(len(s[1]) for s in S[2:]) / FPS
    a_loop = 71.0 - MUSIC_T0
    fc = (f"anullsrc=r=48000:cl=mono,atrim=0:{t_hook:.3f}[s0];"
          f"[0:a]atrim={GARY_T0}:{GARY_T0 + t_gary:.3f},asetpts=PTS-STARTPTS,aresample=48000[g];"
          f"[0:a]atrim={MUSIC_T0}:71.0,asetpts=PTS-STARTPTS,aresample=48000[m1];"
          f"[0:a]atrim=57.0,asetpts=PTS-STARTPTS,aresample=48000[m2];"
          f"[m1][m2]acrossfade=d=0.8[mm];"
          f"[mm]atrim=0:{t_music:.3f},afade=t=out:st={max(0, t_music - 2.5):.3f}:d=2.5[m];"
          f"[s0][g][m]concat=n=3:v=0:a=1[a]")
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', V5, '-filter_complex', fc, '-map', '[a]', '-ac', '2', out_wav], check=True)
    return {'hook': t_hook, 'gary': t_gary, 'music': t_music, 'music_loop_s': a_loop}


def render(draft=False):
    X.extract(); extract_gary()
    S = seq(); total = sum(len(s[1]) for s in S)
    os.makedirs(OUT, exist_ok=True)
    name = 'worlds_v14' + ('_draft' if draft else '')
    vid = os.path.join(WORK, name + '_video.mp4'); wav = os.path.join(WORK, name + '_audio.wav'); out = os.path.join(OUT, name + '.mp4')
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                          '-c:v', 'libx264', '-preset', 'veryfast' if draft else 'medium', '-crf', '23' if draft else '18',
                          '-pix_fmt', 'yuv420p', vid], stdin=subprocess.PIPE)
    slate = placeholder(['CS 180, traced in the air', 'The team’s recording goes here (hook, about 5–8 s).'])
    end = end_card(); edl = []; t0 = 0; last = (None, None)
    for sid, frames, label, audio in S:
        edl.append({'seg': sid, 'start': round(t0 / FPS, 2), 'dur': round(len(frames) / FPS, 2), 'label': label, 'audio': audio})
        for kind, path, meta in frames:
            if kind == 'end':
                im = end.copy()
            elif kind == 'slate':
                im = slate.copy()
            else:
                if last[0] != path:
                    last = (path, X.load(path))
                im = last[1].copy()
                if meta is not None:
                    E.draw_cursor(im, meta['cursor'], meta['button'] == 'down')
            if label:
                lay, pos, _ = E.label_box(label, top=40, x=40, tight=True)
                if sid == 'gary':                       # in the bottom letterbox bar, clear of his picture
                    pos = (40, H - 40 - lay.height)
                im.paste(lay, pos, lay)
            p.stdin.write(im.tobytes())
        t0 += len(frames)
    p.stdin.close(); p.wait()
    info = build_audio(S, wav)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', vid, '-i', wav, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
                    '-shortest', '-movflags', '+faststart', out], check=True)
    json.dump({'total_s': round(total / FPS, 2), 'audio': info, 'segments': edl}, open(os.path.join(OUT, name + '_edl.json'), 'w'), indent=1)
    print('wrote', out, f'{total / FPS:.2f} s', json.dumps(info))


if __name__ == '__main__':
    render('--draft' in sys.argv)
