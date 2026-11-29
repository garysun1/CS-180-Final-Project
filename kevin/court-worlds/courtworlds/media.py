"""Video reading and writing (OpenCV in, ffmpeg out, original audio kept)."""
import subprocess

import cv2
import numpy as np


def read_frames(path, max_frames=None):
    """All frames as an RGB uint8 array (T, H, W, 3), and the frame rate."""
    cap = cv2.VideoCapture(str(path))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    frames = []
    while True:
        ok, f = cap.read()
        if not ok or (max_frames and len(frames) >= max_frames):
            break
        frames.append(cv2.cvtColor(f, cv2.COLOR_BGR2RGB))
    cap.release()
    return np.stack(frames), float(fps)


class VideoWriter:
    """Pipe RGB frames to ffmpeg as H.264; optionally copy the audio of another file."""

    def __init__(self, path, w, h, fps, audio_from=None, crf=17):
        cmd = ['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
               '-s', f'{w}x{h}', '-r', f'{fps}', '-i', '-']
        if audio_from:
            cmd += ['-i', str(audio_from), '-map', '0:v:0', '-map', '1:a:0?', '-c:a', 'aac', '-shortest']
        cmd += ['-c:v', 'libx264', '-crf', str(crf), '-preset', 'medium', '-pix_fmt', 'yuv420p',
                '-movflags', '+faststart', str(path)]
        self.p = subprocess.Popen(cmd, stdin=subprocess.PIPE)

    def write(self, rgb):
        self.p.stdin.write(np.ascontiguousarray(rgb, dtype=np.uint8).tobytes())

    def close(self):
        self.p.stdin.close()
        if self.p.wait() != 0:
            raise RuntimeError('ffmpeg failed')


def normalize_upload(src, dst, max_seconds=12, width=1280):
    """Trim to max_seconds, scale to `width` wide (even height), 30 fps, keep audio."""
    cmd = ['ffmpeg', '-v', 'error', '-y', '-t', str(max_seconds), '-i', str(src),
           '-vf', f'scale={width}:-2', '-r', '30', '-c:v', 'libx264', '-crf', '16',
           '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-map', '0:v:0', '-map', '0:a:0?', str(dst)]
    subprocess.run(cmd, check=True)
