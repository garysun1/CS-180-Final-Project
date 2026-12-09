"""Lay Jonah's narration track over the no-voice cut 21 and write the voiced film.

The film's own audio (music and room sound) is lowered under the words (about 6 dB, smooth in and out; with the voice at -21.5 LUFS this matches cut 21's balance: voice ~15 dB over the music, film about -19 LUFS),
the voice is set to a fixed loudness, and a ceiling keeps peaks below -1 dBFS. The picture is copied
untouched; only the audio is re-encoded.

usage: python3 -I mix_narration.py NOVOICE.mp4 narration_cut21.wav OUT.mp4 [--voice-lufs -21.5] [--duck-db 6]
"""
import json, os, subprocess, sys, tempfile
import numpy as np

SR = 48000


def arg(name, default):
    return float(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else default


def decode(path, ch):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vn', '-ac', str(ch), '-ar', str(SR), '-f', 'f32le', '-'],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, ch).copy()


def lufs(x, tmp):
    x.astype(np.float32).tofile(tmp)
    err = subprocess.run(['ffmpeg', '-nostats', '-f', 'f32le', '-ar', str(SR), '-ac', str(x.shape[1]), '-i', tmp,
                          '-af', 'ebur128', '-f', 'null', '-'], capture_output=True, text=True).stderr
    return float(err.split('Summary:')[1].split('I:')[1].split('LUFS')[0])


def main():
    film, voice, out = sys.argv[1], sys.argv[2], sys.argv[3]
    target, duck = arg('--voice-lufs', -21.5), arg('--duck-db', 6.0)
    tmp = os.path.join(tempfile.mkdtemp(), 'x.f32')
    F = decode(film, 2); V = decode(voice, 1)[:, 0]
    n = len(F); V = np.pad(V, (0, max(0, n - len(V))))[:n]
    V *= 10 ** ((target - lufs(V[:, None], tmp)) / 20)
    # where the voice speaks (10-ms frames), smoothed: ~60 ms down, ~350 ms back up
    hop = SR // 100; nb = n // hop
    act = (np.sqrt((V[:nb * hop].reshape(nb, hop) ** 2).mean(1)) > 10 ** (-45 / 20)).astype(np.float32)
    sm = np.zeros(nb, np.float32); x = 0.0
    for i in range(nb):
        x += (act[i] - x) * (0.16 if act[i] > x else 0.03); sm[i] = x
    sm = np.pad(np.repeat(sm, hop), (0, n - nb * hop), mode='edge')
    g = 1 - (1 - 10 ** (-duck / 20)) * np.clip(sm * 1.3, 0, 1)
    M = F * g[:, None] + V[:, None]
    M.astype(np.float32).tofile(tmp)
    wav = tmp.replace('.f32', '.wav')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '2', '-i', tmp,
                    '-af', 'alimiter=limit=0.89:level=false', wav], check=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', film, '-i', wav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
                    '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out], check=True)
    print(json.dumps({'out': out, 'voice_lufs': target, 'duck_db': duck, 'mix_lufs': lufs(M, tmp)}))


if __name__ == '__main__':
    main()
