"""Build Jonah's narration track for cut 21 (89.54 s) from his phone takes.

Each line is cut from its take, trimmed to the speech (plus a short lead-in and tail), cleaned (high-pass;
the first take, recorded further from the phone, gets its top end lowered to match the others; the one
take with a clipped plosive is de-clipped), levelled to the same speech loudness and placed so its first
syllable lands at the time the film's placeholder voice said the same line.

usage: python3 -I build_narration.py UPLOADS_DIR OUT_DIR
writes OUT_DIR/narration_cut21.wav (48 kHz mono, film length) and OUT_DIR/narration_cut21.json
"""
import glob, json, os, subprocess, sys
import numpy as np

SR = 48000
FILM = 89.54
UP, OUT = sys.argv[1], sys.argv[2]


def take(n):
    return glob.glob(os.path.join(UP, f'*New_Recording_{n}.m4a'))[0]


# (line, source take, window in the take (s), film time of the first syllable, options)
# Film times: near where cut 21's placeholder voice starts each line, spread so each sentence gets ~0.2 s of air (explainer from 10.08 s; demo shots
# rally 53.92, object 57.08, distance 60.83, moment 64.08, shape 70.04; montage 73.00).
LINES = [
    ('Restyling a whole video is nothing new.', 10, None, 10.42, {}),
    ('That’s why we built Worlds.', 9, (4.9, 6.6), 13.39, {'far': True}),          # take 1: falls on "Worlds"
    ('It’s a video editor where you choose which parts of a scene get restyled, and which parts stay real.', 12, None, 15.11, {}),
    ('Here’s how it works.', 13, None, 21.40, {}),
    ('Every frame is built from four layers.', 14, None, 22.68, {}),
    ('The empty scene, with the moving people removed.', 9, (19.65, 23.45), 25.68,
     {'far': True, 'cut': (20.87, 21.18)}),                                         # take 1 wording; its 0.43-s pause shortened
    ('A world: the empty scene redrawn once with Stable Diffusion, held in place by its depth and edges.', 16, None, 28.90, {}),
    ('The objects: the people, tracked through the video.', 9, (32.25, 35.55), 35.92, {'far': True}),  # take 1 wording
    ('And the mask, which says where the world shows:', 18, None, 39.04, {}),
    ('a shape you draw, an object you click, or a distance from the camera.', 19, None, 42.20, {}),
    ('Every pixel is just a blend of the real video and the world, so it plays back right in the browser, and all of it stays editable.', 20, None, 46.40, {}),
    ('Paint a world in with a brush.', 21, None, 54.55, {}),
    ('Click an object.', 22, None, 57.45, {}),
    ('Pull a world toward the camera.', 23, None, 61.20, {'declip': True}),
    ('Change masks over time.', 24, None, 64.45, {}),
    ('Or animate the mask itself.', 25, None, 70.40, {}),
    ('Now combine them.', 9, (68.85, 70.4), 73.31, {'far': True}),
]
PRE, POST = 0.08, 0.18          # kept before the first syllable / after the last
TARGET = -20.0                  # speech level (dBFS RMS over voiced 10-ms frames)


def decode(path, flt=''):
    af = ['-af', flt] if flt else []
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, *af, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, np.float32).copy()


def frames_db(a):
    hop = SR // 100; nb = len(a) // hop
    return 20 * np.log10(np.sqrt((a[:nb * hop].reshape(nb, hop) ** 2).mean(1)) + 1e-9)


def extent(a):
    db = frames_db(a); fl = np.percentile(db, 10)
    idx = np.nonzero(db > fl + 10)[0]
    runs = [r for r in np.split(idx, np.nonzero(np.diff(idx) > 1)[0] + 1) if len(r) >= 5]
    return runs[0][0] / 100, (runs[-1][-1] + 1) / 100


def speech_rms_db(a):
    db = frames_db(a); return float(np.mean(db[db > np.percentile(db, 90) - 18]))


def main():
    os.makedirs(OUT, exist_ok=True)
    track = np.zeros(int(FILM * SR), np.float32); log = []
    for text, n, win, at, opt in LINES:
        flt = ['highpass=f=75']
        if opt.get('declip'):
            flt.insert(0, 'adeclip')
        if opt.get('far'):
            flt.append('equalizer=f=300:t=q:w=1:g=1.2,highshelf=f=1500:g=-4.5')
        a = decode(take(n), ','.join(flt))
        if win:
            a = a[int(win[0] * SR):int(win[1] * SR)]
        if opt.get('cut'):
            c0, c1 = (int((x - win[0]) * SR) for x in opt['cut']); x = int(0.03 * SR)
            ramp = np.linspace(1, 0, x, dtype=np.float32)
            a = np.concatenate([a[:c0 - x], a[c0 - x:c0] * ramp + a[c1:c1 + x] * ramp[::-1], a[c1 + x:]])
        t0, t1 = extent(a)
        s0, s1 = max(0, int((t0 - PRE) * SR)), min(len(a), int((t1 + POST) * SR))
        seg = a[s0:s1].copy()
        fi, fo = int(0.015 * SR), int(0.08 * SR)
        seg[:fi] *= np.linspace(0, 1, fi); seg[-fo:] *= np.linspace(1, 0, fo)
        seg *= 10 ** ((TARGET - speech_rms_db(seg)) / 20)
        o = int((at - PRE) * SR); track[o:o + len(seg)] += seg[:len(track) - o]
        log.append({'line': text, 'take': n, 'film_start': round(at, 2), 'film_end': round(at + (t1 - t0), 2),
                    'spoken_s': round(t1 - t0, 2)})
    tmp = os.path.join(OUT, '_raw.f32'); track.tofile(tmp)
    wav = os.path.join(OUT, 'narration_cut21.wav')
    # gentle compression and a ceiling, so no line jumps out over the music
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', tmp, '-af',
                    'acompressor=threshold=-26dB:ratio=2.5:attack=8:release=160:makeup=1.5,alimiter=limit=0.84',
                    '-c:a', 'pcm_s16le', wav], check=True)
    os.remove(tmp)
    for i in range(len(log) - 1):
        log[i]['gap_to_next_s'] = round(log[i + 1]['film_start'] - log[i]['film_end'], 2)
    json.dump(log, open(os.path.join(OUT, 'narration_cut21.json'), 'w'), indent=1, ensure_ascii=False)
    for r in log:
        print(f"{r['film_start']:6.2f}-{r['film_end']:6.2f}  take {r['take']:2d}  gap {r.get('gap_to_next_s', '')!s:>5}  {r['line'][:60]}")
    print('wrote', wav)


if __name__ == '__main__':
    main()
