"""Court Worlds on Modal: split a fixed-camera court video into two worlds at the net.

Stages (each writes into /data/jobs/<job>/ on the `court-worlds` volume):
  analyze    people tracks + masks (YOLO + SAM 2), empty court (masked median), net + split line
  worlds     the empty court redrawn in a style (SDXL + ControlNet depth/canny, IP-Adapter for images)
  character  stylized reference of the away player, then Wan2.2-Animate replaces them in the video
  render     two-world composite with a multi-band seam, real net and home players on top
"""
import json
import os
import time
from pathlib import Path

import modal

APP = 'court-worlds'
DATA = '/data'
vol = modal.Volume.from_name(APP, create_if_missing=True)
app = modal.App(APP)

cv_image = (
    modal.Image.debian_slim(python_version='3.11')
    .apt_install('ffmpeg', 'libgl1', 'libglib2.0-0', 'git')
    .pip_install('torch==2.6.0', 'torchvision==0.21.0')
    .pip_install('ultralytics', 'diffusers', 'transformers', 'accelerate', 'safetensors', 'peft',
                 'opencv-python-headless', 'pillow', 'scipy',
                 'fastapi[standard]', 'python-multipart')
    .env({'HF_HOME': f'{DATA}/hf', 'YOLO_CONFIG_DIR': f'{DATA}/ultra', 'HF_HUB_DISABLE_XET': '1'})
    .apt_install('g++')
    .run_commands('git clone https://github.com/jamriska/ebsynth /opt/ebsynth',
                  'cd /opt/ebsynth && mkdir -p bin && g++ src/ebsynth.cpp src/ebsynth_cpu.cpp src/ebsynth_nocuda.cpp '
                  '-DNDEBUG -O3 -fopenmp -I include -std=c++11 -o bin/ebsynth')
    .add_local_python_source('courtworlds')
)


def reload():
    """Refresh the volume view; retry briefly if a file is still open."""
    for i in range(5):
        try:
            vol.reload()
            return
        except RuntimeError as e:
            print('volume reload retry:', e)
            time.sleep(2)


def job_dir(job):
    return Path(DATA) / 'jobs' / job


def set_status(job, **kw):
    p = job_dir(job) / 'status.json'
    st = json.loads(p.read_text()) if p.exists() else {}
    st.update(kw, updated=time.time())
    p.write_text(json.dumps(st, indent=1))
    vol.commit()


def read_json(job, name, default=None):
    p = job_dir(job) / name
    return json.loads(p.read_text()) if p.exists() else default


# ----------------------------------------------------------------------------------------- analyze

SURFACE_PROMPT = 'table tennis table. tennis court. badminton court. volleyball court. pickleball court.'


def _dino(model, proc, image, text, h, w):
    import torch
    inputs = proc(images=image, text=text, return_tensors='pt').to('cuda')
    with torch.no_grad():
        out = model(**inputs)
    try:
        res = proc.post_process_grounded_object_detection(
            out, inputs.input_ids, threshold=0.2, text_threshold=0.2, target_sizes=[(h, w)])[0]
    except TypeError:
        res = proc.post_process_grounded_object_detection(
            out, inputs.input_ids, box_threshold=0.2, text_threshold=0.2, target_sizes=[(h, w)])[0]
    return res['boxes'].cpu().numpy(), res['scores'].cpu().numpy()


def _detect_split(plate_rgb, sam):
    """Split line from the net, or failing that from the middle of the playing surface.

    Returns (line or None, mask or None, method, candidates)."""
    import numpy as np
    from PIL import Image
    from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor
    from courtworlds import geometry

    h, w = plate_rgb.shape[:2]
    mid = 'IDEA-Research/grounding-dino-base'
    proc = AutoProcessor.from_pretrained(mid)
    model = AutoModelForZeroShotObjectDetection.from_pretrained(mid).to('cuda')
    img = Image.fromarray(plate_rgb)
    bgr = plate_rgb[..., ::-1].copy()
    found = []

    def segment(box):
        """SAM mask for the box, clipped to the box and reduced to its largest piece (SAM can spill
        onto the court around a see-through net)."""
        import cv2
        r = sam(bgr, bboxes=[list(map(float, box))], verbose=False)[0]
        m = r.masks.data[0].cpu().numpy() > 0.5
        x1, y1, x2, y2 = [int(round(v)) for v in box]
        clip = np.zeros_like(m)
        clip[max(0, y1 - 2):y2 + 3, max(0, x1 - 2):x2 + 3] = True
        m &= clip
        n, cc, stats, _ = cv2.connectedComponentsWithStats(m.astype(np.uint8), 8)
        if n > 2:
            m = cc == 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        return m

    # 1. The net: central, not touching the left/right frame edges (barriers, fences), not huge.
    boxes, scores = _dino(model, proc, img, 'net.', h, w)
    ok = []
    for b, s in zip(boxes, scores):
        area = (b[2] - b[0]) * (b[3] - b[1]) / (w * h)
        cx = (b[0] + b[2]) / 2 / w
        good = area < 0.22 and b[0] > 4 and b[2] < w - 4 and 0.15 < cx < 0.85
        found.append({'kind': 'net', 'box': [round(float(v), 1) for v in b], 'score': round(float(s), 3),
                      'used': bool(good)})
        if good:
            ok.append((s * (1 - abs(cx - 0.5)), b))
    if ok:
        mask = segment(max(ok, key=lambda t: t[0])[1])
        line = geometry.fit_split_line(mask)
        if line:
            return line, mask, 'net', found

    # 2. The playing surface, split across its middle.
    boxes, scores = _dino(model, proc, img, SURFACE_PROMPT, h, w)
    for b, s in zip(boxes, scores):
        found.append({'kind': 'surface', 'box': [round(float(v), 1) for v in b], 'score': round(float(s), 3)})
    if len(boxes):
        cx = (boxes[:, 0] + boxes[:, 2]) / 2 / w
        best = boxes[int((scores * (1 - np.abs(cx - 0.5))).argmax())]
        mask = segment(best)
        line = geometry.bisect_surface(mask)
        if line:
            return line, mask, 'surface', found
    return None, None, 'manual', found


def _write_split(jd, plate, sam, tracks, T):
    """Detect the split on the empty court; save split.json, net_mask.png and preview.jpg."""
    import cv2
    import numpy as np
    from courtworlds import geometry
    H, W = plate.shape[:2]
    set_status(jd.name, message='Finding the net')
    try:
        line, net_mask, method, found = _detect_split(plate, sam)
    except Exception as e:  # keep going with a manual line
        line, net_mask, method, found = None, None, 'manual', [{'error': repr(e)}]
    auto = line is not None
    if not auto:
        line = ([0.0, H * 0.5], [W - 1.0, H * 0.5])
    p1, p2 = line
    home = geometry.default_home_sign(p1, p2, W, H)
    nm = jd / 'net_mask.png'
    if method == 'net':
        cv2.imwrite(str(nm), net_mask.astype(np.uint8) * 255)
    elif nm.exists():
        nm.unlink()
    split = {'p1': p1, 'p2': p2, 'home_sign': home, 'auto': auto, 'method': method, 'candidates': found}
    (jd / 'split.json').write_text(json.dumps(split, indent=1))
    prev = plate.copy()
    a, b = geometry.extend_to_frame(p1, p2, W, H)
    cv2.line(prev, tuple(int(v) for v in a), tuple(int(v) for v in b), (255, 60, 60), 3)
    if net_mask is not None:
        prev[net_mask] = (0.5 * prev[net_mask] + [0, 127, 255]).astype(np.uint8)
    mid_t = T // 2
    for lab, rows in tracks.items():
        for row in rows:
            if int(row[0]) == mid_t:
                cv2.rectangle(prev, (int(row[1]), int(row[2])), (int(row[3]), int(row[4])), (60, 255, 60), 2)
                cv2.putText(prev, str(lab), (int(row[1]), int(row[2]) - 4), 0, 0.6, (60, 255, 60), 2)
    cv2.imwrite(str(jd / 'preview.jpg'), prev[..., ::-1])
    vol.commit()
    return split


@app.function(image=cv_image, gpu=['L4', 'A10G', 'L40S'], volumes={DATA: vol}, timeout=900)
def redetect(job: str):
    """Re-run only the net / split detection on the saved empty court."""
    import cv2
    from ultralytics import SAM
    reload()
    jd = job_dir(job)
    os.makedirs(f'{DATA}/models', exist_ok=True)
    os.chdir(f'{DATA}/models')
    sam = SAM('sam2.1_l.pt')
    os.chdir('/')
    plate = cv2.imread(str(jd / 'plate.png'))[..., ::-1].copy()
    tracks = json.loads((jd / 'tracks.json').read_text())
    T = read_json(job, 'meta.json')['frames']
    split = _write_split(jd, plate, sam, tracks, T)
    return {k: split[k] for k in ('p1', 'p2', 'home_sign', 'method')}


@app.function(image=cv_image, gpu=['L4', 'A10G', 'L40S'], volumes={DATA: vol}, timeout=3600, memory=16384)
def analyze(job: str):
    import cv2
    import numpy as np
    from ultralytics import SAM, YOLO

    from courtworlds import geometry, media

    reload()
    jd = job_dir(job)
    set_status(job, stage='analyze', state='running', message='Finding people')
    frames, fps = media.read_frames(jd / 'input.mp4')
    T, H, W, _ = frames.shape

    os.makedirs(f'{DATA}/models', exist_ok=True)
    os.chdir(f'{DATA}/models')
    det = YOLO('yolo11x.pt')
    sam = SAM('sam2.1_l.pt')
    os.chdir('/')  # a cwd inside the volume blocks vol.reload() for the next input

    labels = np.zeros((T, H, W), np.uint8)
    idmap, tracks = {}, {}
    for t in range(T):
        bgr = frames[t][..., ::-1].copy()
        r = det.track(bgr, persist=True, classes=[0], conf=0.15, imgsz=1280,
                      tracker='bytetrack.yaml', verbose=False)[0]
        if r.boxes.id is None or len(r.boxes) == 0:
            continue
        boxes = r.boxes.xyxy.cpu().numpy()
        ids = r.boxes.id.int().cpu().numpy()
        masks = sam(bgr, bboxes=boxes.tolist(), verbose=False)[0].masks.data.cpu().numpy() > 0.5
        area = (boxes[:, 2] - boxes[:, 0]) * (boxes[:, 3] - boxes[:, 1])
        for i in np.argsort(-area):  # big first, so smaller (farther) people stay visible on top
            lab = idmap.setdefault(int(ids[i]), len(idmap) + 1)
            if lab > 250:
                continue
            m = masks[i]
            labels[t][m] = lab
            x1, y1, x2, y2 = boxes[i].tolist()
            tracks.setdefault(lab, []).append([t, round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1),
                                               int(m.sum())])
        if t % 30 == 0:
            set_status(job, message=f'Finding people: frame {t}/{T}')

    set_status(job, message='Building the empty court')
    people = labels > 0
    k = np.ones((15, 15), np.uint8)
    idx = np.linspace(0, T - 1, min(T, 90)).astype(int)
    plate = np.zeros((H, W, 3), np.float32)
    hole = np.zeros((H, W), bool)
    for y0 in range(0, H, 90):
        y1 = min(H, y0 + 90)
        stack = frames[idx, y0:y1].astype(np.float32)
        cover = np.stack([cv2.dilate(people[i, :, :].astype(np.uint8), k)[y0:y1] > 0 for i in idx])
        stack[cover] = np.nan
        plate[y0:y1] = np.nanmedian(stack, axis=0)
        hole[y0:y1] = cover.all(0)
    plate = np.nan_to_num(plate).clip(0, 255).astype(np.uint8)
    if hole.any():
        plate = cv2.inpaint(plate, hole.astype(np.uint8) * 255, 7, cv2.INPAINT_TELEA)

    cv2.imwrite(str(jd / 'plate.png'), plate[..., ::-1])
    np.savez_compressed(jd / 'labels.npz', labels=labels)
    (jd / 'tracks.json').write_text(json.dumps({str(k): v for k, v in tracks.items()}))
    (jd / 'meta.json').write_text(json.dumps({'fps': fps, 'frames': T, 'width': W, 'height': H}))
    split = _write_split(jd, plate, sam, tracks, T)
    set_status(job, stage='analyze', state='done', message='Analysis done', auto_net=split['auto'])
    return {'frames': T, 'tracks': len(tracks), 'split': {k: split[k] for k in ('p1', 'p2', 'method')}}


# ------------------------------------------------------------------------------- worlds, character

SDXL = 'stabilityai/stable-diffusion-xl-base-1.0'
NEG = ('people, person, crowd in foreground, players, text, watermark, logo, blurry, lowres, '
       'distorted geometry, extra lines, frame, border')


WEAPONS = 'gun, rifle, weapon, sword, knife, blade, two people, crowd, '


def _fit_size(w, h, area=1344 * 768):
    s = (area / (w * h)) ** 0.5
    return int(round(w * s / 64)) * 64, int(round(h * s / 64)) * 64


@app.cls(image=cv_image, gpu=['L40S', 'A100', 'A100-80GB'], volumes={DATA: vol}, timeout=3600, scaledown_window=240)
class Painter:
    @modal.enter()
    def load(self):
        import torch
        from diffusers import (AutoencoderKL, ControlNetModel,
                               StableDiffusionXLControlNetImg2ImgPipeline)
        from transformers import pipeline

        dt = torch.float16
        cns = [ControlNetModel.from_pretrained('diffusers/controlnet-depth-sdxl-1.0', torch_dtype=dt, variant='fp16'),
               ControlNetModel.from_pretrained('diffusers/controlnet-canny-sdxl-1.0', torch_dtype=dt, variant='fp16')]
        vae = AutoencoderKL.from_pretrained('madebyollin/sdxl-vae-fp16-fix', torch_dtype=dt)
        self.pipe = StableDiffusionXLControlNetImg2ImgPipeline.from_pretrained(
            SDXL, controlnet=cns, vae=vae, torch_dtype=dt, variant='fp16').to('cuda')
        self.pipe.load_ip_adapter('h94/IP-Adapter', subfolder='sdxl_models', weight_name='ip-adapter_sdxl.bin')
        self.pipe.vae.enable_tiling()  # 1536 x 1024 keyframe canvases
        self.depth = pipeline('depth-estimation', model='depth-anything/Depth-Anything-V2-Large-hf', device=0)
        vol.commit()

    def _controls(self, rgb, size, canny=(80, 180)):
        import cv2
        import numpy as np
        from PIL import Image
        d = np.array(self.depth(Image.fromarray(rgb))['depth']).astype(np.float32)
        d = ((d - d.min()) / (np.ptp(d) + 1e-6) * 255).astype(np.uint8)
        depth = Image.fromarray(np.repeat(d[..., None], 3, 2)).resize(size)
        edges = cv2.Canny(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY), *canny)
        canny = Image.fromarray(np.repeat(edges[..., None], 3, 2)).resize(size)
        return depth, canny

    def _paint(self, init, controls, prompt, ref, strength, scales, seed, steps=30, ip_scale=0.6, neg=NEG):
        import torch
        from PIL import Image
        self.pipe.set_ip_adapter_scale(ip_scale if ref is not None else 0.0)
        g = torch.Generator('cuda').manual_seed(seed)
        return self.pipe(prompt=prompt, negative_prompt=neg, image=init, control_image=list(controls),
                         controlnet_conditioning_scale=list(scales), strength=strength,
                         ip_adapter_image=ref if ref is not None else init,
                         num_inference_steps=steps, guidance_scale=6.5, generator=g,
                         width=init.size[0], height=init.size[1]).images[0]

    @modal.method()
    def worlds(self, job: str, prompt: str, ref_name: str = '', n: int = 3, strength: float = 0.95,
               seed: int = 0, depth_scale: float = 0.65, edge_scale: float = 0.3):
        """Redraw the empty court n times in the style; saves worlds/world_<k>.png."""
        import numpy as np
        from PIL import Image
        reload()
        jd = job_dir(job)
        set_status(job, stage='worlds', state='running', message='Painting worlds')
        plate = np.array(Image.open(jd / 'plate.png').convert('RGB'))
        h, w = plate.shape[:2]
        size = _fit_size(w, h)
        init = Image.fromarray(plate).resize(size)
        controls = self._controls(plate, size)
        ref = Image.open(jd / ref_name).convert('RGB') if ref_name else None
        full = f'{prompt}, the same sports court seen from the same camera, detailed, cohesive art style'
        out_dir = jd / 'worlds'
        out_dir.mkdir(exist_ok=True)
        names = []
        for k in range(n):
            img = self._paint(init, controls, full, ref, strength, (depth_scale, edge_scale), seed + k, steps=32)
            name = f'world_{k}.png'
            img.resize((w, h), Image.LANCZOS).save(out_dir / name)
            names.append(f'worlds/{name}')
            set_status(job, message=f'Painted world {k + 1}/{n}')
        (jd / 'worlds.json').write_text(json.dumps({'prompt': prompt, 'ref': ref_name, 'files': names}))
        set_status(job, stage='worlds', state='done', message='Worlds ready', worlds=names, prompt=prompt)
        return names

    @modal.method()
    def character_ref(self, job: str, prompt: str, ref_name: str = '', seed: int = 0, strength: float = 0.88):
        """A stylized full-body image of the away player, from their own best frame."""
        import cv2
        import numpy as np
        from PIL import Image
        from courtworlds import players
        reload()
        jd = job_dir(job)
        meta = read_json(job, 'meta.json')
        split = read_json(job, 'split.json')
        tracks = players.load_tracks(jd)
        _, away, _ = players.pick_players(tracks, split['p1'], split['p2'], split['home_sign'], meta['frames'])
        if away is None:
            raise ValueError('No away player found')
        rows = tracks[away]
        W, H = meta['width'], meta['height']
        inside = (rows[:, 1] > 2) & (rows[:, 2] > 2) & (rows[:, 3] < W - 3) & (rows[:, 4] < H - 3)
        cand = rows[inside] if inside.any() else rows
        row = cand[np.argsort(cand[:, 5])[int(len(cand) * 0.8)]]
        t = int(row[0])
        cap = cv2.VideoCapture(str(jd / 'input.mp4'))
        cap.set(cv2.CAP_PROP_POS_FRAMES, t)
        frame = cv2.cvtColor(cap.read()[1], cv2.COLOR_BGR2RGB)
        mask = np.load(jd / 'labels.npz')['labels'][t] == away
        x1, y1, x2, y2 = row[1:5]
        bw, bh = x2 - x1, y2 - y1
        x1, x2 = int(max(0, x1 - 0.15 * bw)), int(min(W, x2 + 0.15 * bw))
        y1, y2 = int(max(0, y1 - 0.08 * bh)), int(min(H, y2 + 0.08 * bh))
        crop = frame[y1:y2, x1:x2].astype(np.float32)
        m = cv2.GaussianBlur(mask[y1:y2, x1:x2].astype(np.float32), (0, 0), 1)[..., None]
        person = (crop * m + 128 * (1 - m)).astype(np.uint8)
        ch, cw = person.shape[:2]
        s = 1024 / ch
        size = (max(512, int(round(cw * s / 64)) * 64), 1024)
        canvas = np.full((size[1], size[0], 3), 128, np.uint8)
        pr = cv2.resize(person, (int(cw * s), 1024), interpolation=cv2.INTER_CUBIC)
        ox = (size[0] - pr.shape[1]) // 2
        canvas[:, max(0, ox):max(0, ox) + pr.shape[1]] = pr[:, :size[0]]
        init = Image.fromarray(canvas)
        controls = self._controls(canvas, size)
        ref = Image.open(jd / ref_name).convert('RGB') if ref_name else None
        full = (f'stylized character who lives in this world: {prompt}. full body illustration of an athlete '
                'transformed into this art style, costume and colours of the world, same pose, same body '
                'proportions, holding a racket, plain grey background, character concept art, sharp')
        img = self._paint(init, controls, full, ref, strength, (0.75, 0.3), seed, ip_scale=0.55)
        cdir = jd / 'character'
        cdir.mkdir(exist_ok=True)
        img.save(cdir / 'char_ref.png')
        Image.fromarray(canvas).save(cdir / 'player_crop.png')
        vol.commit()
        return {'away': away, 'frame': t}

    def _pose_mode(self, on):
        """Swap the canny ControlNet for an OpenPose one (and back). One call at a time per container."""
        import torch
        from diffusers import ControlNetModel
        nets = self.pipe.controlnet.nets
        if on:
            if not hasattr(self, 'pose_cn'):
                self.pose_cn = ControlNetModel.from_pretrained('xinsir/controlnet-openpose-sdxl-1.0',
                                                               torch_dtype=torch.float16).to('cuda')
                self.canny_cn = nets[1]
                from ultralytics import YOLO
                os.makedirs(f'{DATA}/models', exist_ok=True)
                os.chdir(f'{DATA}/models')
                self.posedet = YOLO('yolo11x-pose.pt')
                os.chdir('/')
                vol.commit()
            nets[1] = self.pose_cn
        elif hasattr(self, 'canny_cn'):
            nets[1] = self.canny_cn

    def _pose_map(self, guide, person):
        """OpenPose skeleton of the person in a working crop (the detection that best covers the mask)."""
        import numpy as np
        from courtworlds import restyle as rs
        h, w = guide.shape[:2]
        r = self.posedet.predict(guide[..., ::-1].copy(), conf=0.1, imgsz=640, verbose=False)[0]
        if r.keypoints is None or len(r.boxes) == 0:
            return np.zeros((h, w, 3), np.uint8)
        ys, xs = np.nonzero(person)
        best, score = 0, -1.0
        for i, b in enumerate(r.boxes.xyxy.cpu().numpy()):
            if len(xs):
                ix = max(0, min(b[2], xs.max()) - max(b[0], xs.min())) * max(0, min(b[3], ys.max()) - max(b[1], ys.min()))
                sc = ix / ((b[2] - b[0]) * (b[3] - b[1]) + 1e-6)
            else:
                sc = 0
            if sc > score:
                best, score = i, sc
        kp = r.keypoints.xy[best].cpu().numpy()
        cf = r.keypoints.conf[best].cpu().numpy() if r.keypoints.conf is not None else np.ones(17)
        return rs.openpose_map(kp, cf, h, w)

    def _transform_inputs(self, jd, plan, fg, racket, ts):
        """Per frame: the real guide (for depth), the flat grey silhouette (init) and the pose skeleton."""
        import cv2
        import numpy as np
        from PIL import Image
        from courtworlds import media, restyle as rs
        frames, _ = media.read_frames(jd / 'input.mp4', max_frames=max(ts) + 1)
        H, W = frames.shape[1:3]
        world = cv2.resize(np.array(Image.open(jd / plan['world']).convert('RGB')), (W, H), interpolation=cv2.INTER_AREA)
        _, _, hs = rs.load_masks(jd / 'restyle')
        g = rs.guides_at(frames, world, plan, fg, list(ts), hs)
        flat = {t: rs.flat_silhouette(g[t], fg[t], racket[t]) for t in ts}
        if hs is not None:  # bent body: draw the skeleton straight from the bent keypoints
            pose = {t: rs.openpose_map(*rs.handles_pose(hs[1][t]), rs.WORK_H, rs.WORK_W) for t in ts}
        else:
            pose = {t: self._pose_map(g[t], fg[t] & ~racket[t]) for t in ts}
        return g, flat, pose

    @modal.method()
    def character_designs(self, job: str, prompt: str, n: int = 4, seed: int = 0, strength: float = 0.97,
                          item: str = 'a sports racket'):
        """n candidate characters for the away player, drawn in their own pose but none of their clothes."""
        import cv2
        import numpy as np
        from PIL import Image
        from courtworlds import restyle as rs
        reload()
        jd = job_dir(job)
        rd = jd / 'restyle'
        plan = rs.load_plan(rd / 'plan.json')
        d = np.load(rd / 'fg.npz')
        fg, racket = d['fg'], d['racket']
        T = len(fg)
        # a frame where the whole player is inside the crop and large
        inner = fg[:, 4:-4, 4:-4].reshape(T, -1).sum(1) - 0.5 * (fg.reshape(T, -1).sum(1) - fg[:, 4:-4, 4:-4].reshape(T, -1).sum(1))
        t = int(np.argmax(inner))
        self._pose_mode(True)
        try:
            g, flat, pose = self._transform_inputs(jd, plan, fg, racket, [t])
            size = (rs.WORK_W * 2, rs.WORK_H * 2)
            depth, _ = self._controls(g[t], size)
            pose_img = Image.fromarray(cv2.resize(pose[t], size, interpolation=cv2.INTER_NEAREST))
            init = Image.fromarray(flat[t]).resize(size, Image.LANCZOS)
            full = (f'{prompt}. full body character design of one athlete, a completely new outfit, holding {item}, '
                    'sharp detailed illustration')
            neg = WEAPONS + ('photo, photorealistic, hoodie, sweatshirt, casual clothes, blurry, lowres, extra limbs, '
                             'extra arms, deformed, text, watermark')
            (rd / 'designs').mkdir(exist_ok=True)
            names = []
            for k in range(n):
                img = self._paint(init, (depth, pose_img), full, None, strength, (0.3, 0.9), seed + k,
                                  steps=32, neg=neg)
                name = f'restyle/designs/design_{k}.png'
                img.save(jd / name)
                names.append(name)
        finally:
            self._pose_mode(False)
        Image.fromarray(np.concatenate([np.array(Image.open(jd / nm).resize((384, 512))) for nm in names], 1)).save(
            rd / 'designs_sheet.jpg', quality=90)
        cv2.imwrite(str(rd / 'design_pose.png'), pose[t][..., ::-1])
        vol.commit()
        return {'frame': t, 'designs': names}

    @modal.method()
    def restyle_keys(self, job: str, prompt: str, ref_name: str = '', strength: float = 0.65, seed: int = 0,
                     scales: tuple = (0.55, 0.5), design: str = '', ip_scale: float = 0.7,
                     item: str = 'a sports racket'):
        """Style the away player's keyframes in the world's look, 8 to a canvas so they share one look."""
        import cv2
        import numpy as np
        from PIL import Image
        from courtworlds import media, restyle as rs
        reload()
        jd = job_dir(job)
        rd = jd / 'restyle'
        plan = rs.load_plan(rd / 'plan.json')
        fg, _, hs = rs.load_masks(rd)
        plan['keys'] = rs.pick_keys(fg)
        rs.save_plan(rd / 'plan.json', plan['x0'], plan['y0'], plan['cw'], plan['ch'], plan['keys'],
                     {k: v for k, v in plan.items() if k not in ('x0', 'y0', 'cw', 'ch', 'keys')})
        frames, _ = media.read_frames(jd / 'input.mp4')
        H, W = frames.shape[1:3]
        world = cv2.resize(np.array(Image.open(jd / plan['world']).convert('RGB')), (W, H), interpolation=cv2.INTER_AREA)
        guides = rs.guide_frames(frames, world, plan, fg, hs)
        cref = jd / 'character' / 'char_ref.png'
        ref = Image.open(cref).convert('RGB') if cref.exists() else (
            Image.open(jd / ref_name).convert('RGB') if ref_name else None)
        full = (f'{prompt}. a full body athlete drawn in this art style, same pose, same body proportions, '
                'holding a racket, clean bold outlines, flat stylized shading, sharp illustration, '
                'consistent character design in every panel')
        neg = ('photo, photorealistic, realistic skin, blurry, lowres, extra limbs, extra arms, deformed, '
               'text, watermark, panel borders, grid lines')
        if design:
            return self._transform_keys(jd, plan, fg, prompt, design, strength, seed, scales, ip_scale, item)
        (rd / 'keys').mkdir(exist_ok=True)
        styled = {}
        groups = rs.grids(plan['keys'])
        set_status(job, stage='restyle', state='running', message=f'Styling keyframes (0/{len(groups)} canvases)')
        for gi, g in enumerate(groups):
            real = [guides[k] for k in g]
            init = [styled.get(k, guides[k]) for k in g]          # the anchor enters already styled
            pad = rs.GRID_COLS * rs.GRID_ROWS - len(g)
            real += [real[-1]] * pad
            init += [init[-1]] * pad
            canvas_real, canvas_init = rs.tile(real), rs.tile(init)
            size = (canvas_init.shape[1], canvas_init.shape[0])
            controls = self._controls(canvas_real, size, canny=(40, 120))
            out = self._paint(Image.fromarray(canvas_init), controls, full, ref, strength, scales, seed,
                              steps=30, ip_scale=0.5, neg=neg)
            for k, im in zip(g, rs.untile(np.array(out), len(g))):
                if k not in styled:
                    styled[k] = im
                    Image.fromarray(im).save(rd / 'keys' / f'{k:04d}.png')
            set_status(job, message=f'Styling keyframes ({gi + 1}/{len(groups)} canvases)')
        sheet = rs.tile([styled[k] for k in plan['keys'][:8]])
        Image.fromarray(sheet).save(rd / 'keys_sheet.jpg', quality=90)
        vol.commit()
        return {'keys': len(styled), 'canvases': len(groups)}

    def _paint_anchored(self, init, controls, prompt, ref, strength, scales, seed, ip_scale, neg, steps=32):
        """img2img on a keyframe canvas whose first tile (the design) is held fixed: after every denoising
        step its latents are replaced by the design's latents noised to the next step (RePaint), so the
        other tiles attend to the real design all the way through."""
        import torch
        from courtworlds import restyle as rs
        pipe = self.pipe
        lh, lw = rs.WORK_H // 8, rs.WORK_W // 8
        with torch.no_grad():
            img = pipe.image_processor.preprocess(init).to('cuda', dtype=pipe.vae.dtype)
            lat0 = pipe.vae.encode(img).latent_dist.mean * pipe.vae.config.scaling_factor
        anchor = lat0[:, :, :lh, :lw]
        noise = torch.randn(anchor.shape, generator=torch.Generator('cuda').manual_seed(seed + 99),
                            device='cuda', dtype=anchor.dtype)

        def hold(p, i, t, kw):
            lat = kw['latents']
            ts = p.scheduler.timesteps
            off = len(ts) - getattr(p, '_num_timesteps', len(ts))  # img2img runs only the tail of the schedule
            nxt = ts[off + i + 1] if off + i + 1 < len(ts) else None
            a = anchor if nxt is None else p.scheduler.add_noise(anchor, noise, nxt.reshape(1))
            lat[:, :, :lh, :lw] = a.to(lat.dtype)
            return {'latents': lat}

        pipe.set_ip_adapter_scale(ip_scale)
        return pipe(prompt=prompt, negative_prompt=neg, image=init, control_image=list(controls),
                    controlnet_conditioning_scale=list(scales), strength=strength, ip_adapter_image=ref,
                    num_inference_steps=steps, guidance_scale=6.5,
                    generator=torch.Generator('cuda').manual_seed(seed), width=init.size[0], height=init.size[1],
                    callback_on_step_end=hold, callback_on_step_end_tensor_inputs=['latents']).images[0]

    def _transform_keys(self, jd, plan, fg, prompt, design, strength, seed, scales, ip_scale, item):
        """Keyframes as a new character: grey silhouette + pose skeleton + the chosen design via IP-Adapter."""
        import numpy as np
        from PIL import Image
        from courtworlds import restyle as rs
        rd = jd / 'restyle'
        racket = np.load(rd / 'fg.npz')['racket']
        keys = plan['keys']
        ref = Image.open(jd / design).convert('RGB')
        full = (f'{prompt}. the same athlete in every panel, identical outfit and colours, full body, '
                f'holding {item}, sharp detailed illustration')
        neg = WEAPONS + ('photo, photorealistic, hoodie, sweatshirt, casual clothes, blurry, lowres, extra limbs, '
                         'extra arms, deformed, text, watermark, panel borders, grid lines')
        (rd / 'keys').mkdir(exist_ok=True)
        styled = {}
        # The first canvas paints 8 keyframes (consistent with each other). Every later canvas holds one of
        # those, already styled, fixed as tile 0 during denoising (RePaint-style) and paints 7 more next to it;
        # self-attention across the canvas copies its outfit, so all canvases wear the same thing.
        n = rs.GRID_COLS * rs.GRID_ROWS
        # First canvas: the keyframes showing the most body (near-empty silhouettes, e.g. a player walking
        # into frame, let SDXL draw one giant figure across the canvas). The rest follow in time order.
        body = {k: int(fg[k][4:-4, 4:-4].sum()) for k in keys}
        first = sorted(sorted(keys, key=lambda k: -body[k])[:n])
        rest = [k for k in keys if k not in first]
        groups = [first] + [rest[i:i + n - 1] for i in range(0, len(rest), n - 1)]
        self._pose_mode(True)
        try:
            g, flat, pose = self._transform_inputs(jd, plan, fg, racket, keys)
            akey = None
            for gi, grp in enumerate(groups):
                lead = [] if akey is None else [akey]
                pad = n - len(lead) - len(grp)
                real = [g[k] for k in lead + grp] + [g[grp[-1]]] * pad
                init = [styled[k] for k in lead] + [flat[k] for k in grp] + [flat[grp[-1]]] * pad
                poses = [pose[k] for k in lead + grp] + [pose[grp[-1]]] * pad
                canvas_real, canvas_init, canvas_pose = rs.tile(real), rs.tile(init), rs.tile(poses)
                size = (canvas_init.shape[1], canvas_init.shape[0])
                depth, _ = self._controls(canvas_real, size)
                controls = (depth, Image.fromarray(canvas_pose))
                if akey is None:
                    out = self._paint(Image.fromarray(canvas_init), controls, full, ref, strength, scales, seed,
                                      steps=32, ip_scale=ip_scale, neg=neg)
                else:
                    out = self._paint_anchored(Image.fromarray(canvas_init), controls, full, ref, strength, scales,
                                               seed, ip_scale, neg)
                tiles = rs.untile(np.array(out), len(lead) + len(grp))[len(lead):]
                if akey is None:
                    # anchor for later canvases: the first canvas's keyframe with the most body inside the crop
                    akey = max(grp, key=lambda k: fg[k][4:-4, 4:-4].sum())
                for k, im in zip(grp, tiles):
                    styled[k] = im
                    Image.fromarray(im).save(rd / 'keys' / f'{k:04d}.png')
                set_status(jd.name, message=f'Drawing the new character ({gi + 1}/{len(groups)} canvases)')
        finally:
            self._pose_mode(False)
        Image.fromarray(rs.tile([styled[k] for k in groups[0]])).save(rd / 'keys_sheet.jpg', quality=90)
        Image.fromarray(rs.tile([pose[k] for k in groups[0]])).save(rd / 'pose_sheet.jpg', quality=90)
        vol.commit()
        return {'keys': len(styled), 'canvases': len(groups), 'mode': 'transform'}


# --------------------------------------------------------------------------- Wan2.2-Animate character

WAN_COMMIT = '1ea34ff48f87168174e12956e200b1d908b1c5ff'
WAN_DIR = f'{DATA}/wan/Wan2.2-Animate-14B'


def _patch_wan():
    """The face encoder calls flash-attn directly; use PyTorch attention instead of building flash-attn."""
    p = Path('/opt/wan/wan/modules/animate/face_blocks.py')
    s = p.read_text()
    if 'scaled_dot_product_attention(q.transpose' in s:
        s = None
    old = 'x = flash_attn_func(\n            q,\n            k,\n            v,\n        )'
    new = ('x = (flash_attn_func(q, k, v) if flash_attn_func is not None else '
           'F.scaled_dot_product_attention(q.transpose(1, 2), k.transpose(1, 2), v.transpose(1, 2)).transpose(1, 2))')
    if s is not None:
        assert old in s, 'Wan face_blocks changed; update the patch'
        p.write_text(s.replace(old, new))
    # SAM 2's hole filling needs its compiled extension, which we do not build; skip that cleanup step.
    m = Path('/opt/sam2/sam2/utils/misc.py')
    u = m.read_text()
    hook = '    assert max_area > 0, "max_area must be positive"\n'
    if hook in u and 'court-worlds: no _C' not in u:
        m.write_text(u.replace(hook, hook + '    try:\n        from sam2 import _C  # noqa: F401\n'
                               '    except ImportError:  # court-worlds: no _C\n        return mask\n'))
    # Frames where the player is out of shot give an empty mask; the box helper cannot handle that.
    g = Path('/opt/wan/wan/modules/animate/preprocess/utils.py')
    v = g.read_text()
    hook = 'def get_aug_mask(body_mask, w_len=10, h_len=20):\n'
    if 'court-worlds: empty mask' not in v:
        v = v.replace(hook, hook + '    if body_mask.sum() == 0:  # court-worlds: empty mask\n        return body_mask\n')
        v = v.replace('w_slice = np.int32(bbox_wh[0] / w_len)', 'w_slice = max(1, np.int32(bbox_wh[0] / w_len))')
        v = v.replace('h_slice = np.int32(bbox_wh[1] / h_len)', 'h_slice = max(1, np.int32(bbox_wh[1] / h_len))')
        g.write_text(v)
    # Read the reference image with Pillow (OpenCV's PNG reader hit a zlib mismatch in this image).
    a = Path('/opt/wan/wan/animate.py')
    w = a.read_text()
    if 'refer_images = cv2.imread(src_ref_path)[..., ::-1]' in w:
        a.write_text(w.replace('refer_images = cv2.imread(src_ref_path)[..., ::-1]',
                               "refer_images = np.array(__import__('PIL.Image', fromlist=['Image']).open(src_ref_path)"
                               ".convert('RGB'))"))
    # Pose retargeting with FLUX Kontext is unused in replacement mode; make its import optional.
    q = Path('/opt/wan/wan/modules/animate/preprocess/process_pipepline.py')
    t = q.read_text()
    if 'from diffusers import FluxKontextPipeline\n' in t:
        q.write_text(t.replace('from diffusers import FluxKontextPipeline\n',
                               'try:\n    from diffusers import FluxKontextPipeline\nexcept ImportError:\n'
                               '    FluxKontextPipeline = None\n'))


wan_image = (
    modal.Image.from_registry('nvidia/cuda:12.4.1-devel-ubuntu22.04', add_python='3.11')
    .apt_install('git', 'ffmpeg', 'libgl1', 'libglib2.0-0', 'build-essential')
    .pip_install('torch==2.6.0', 'torchvision==0.21.0', 'torchaudio==2.6.0')
    .pip_install('opencv-python-headless==4.11.0.86', 'diffusers==0.33.1', 'transformers==4.51.3',
                 'tokenizers==0.21.1', 'accelerate==1.6.0', 'huggingface_hub==0.30.2', 'hf_transfer',
                 'peft==0.15.2', 'tqdm', 'imageio[ffmpeg]', 'easydict', 'ftfy', 'imageio-ffmpeg',
                 'numpy==1.26.4', 'decord==0.6.0', 'onnxruntime-gpu==1.20.2', 'pandas==2.2.3', 'matplotlib==3.9.4',
                 'loguru', 'sentencepiece', 'moviepy==1.0.3', 'einops', 'dashscope==1.23.4', 'librosa==0.10.2.post1', 'soundfile',
                 'scipy==1.14.1', 'hydra-core', 'iopath')
    .run_commands(f'git clone https://github.com/Wan-Video/Wan2.2 /opt/wan && cd /opt/wan && git checkout {WAN_COMMIT}')
    .env({'CUDA_HOME': '/usr/local/cuda', 'TORCH_CUDA_ARCH_LIST': '8.0;8.9;9.0', 'SAM2_BUILD_ALLOW_ERRORS': '1',
          'CC': 'gcc', 'CXX': 'g++', 'LDSHARED': 'g++ -pthread -shared'})
    .run_commands('pip install -U pip wheel setuptools && git clone https://github.com/facebookresearch/sam2.git /opt/sam2 '
                  '&& cd /opt/sam2 && git checkout 0e78a118995e66bb27d78518c4bd9a3e95b4e266 '
                  '&& pip install --no-build-isolation -e . && rm -f /opt/sam2/sam2/_C*.so')
    .pip_install('https://github.com/Dao-AILab/flash-attention/releases/download/v2.7.4.post1/'
                 'flash_attn-2.7.4.post1+cu12torch2.6cxx11abiFALSE-cp311-cp311-linux_x86_64.whl')
    .env({'HF_HOME': f'{DATA}/hf', 'HF_HUB_ENABLE_HF_TRANSFER': '1'})
    .add_local_python_source('courtworlds')
)


@app.function(image=wan_image, volumes={DATA: vol}, timeout=7200, cpu=8, memory=16384)
def fetch_wan():
    """Download the Wan2.2-Animate weights to the volume once (about 57 GB)."""
    from huggingface_hub import snapshot_download
    skip = ['xlm-roberta-large/flax_model.msgpack', 'xlm-roberta-large/tf_model.h5', 'xlm-roberta-large/onnx/*',
            'xlm-roberta-large/pytorch_model.bin', 'xlm-roberta-large/model.safetensors', 'relighting_lora/*',
            'process_checkpoint/sam2/sam2_hiera_base_plus.pt', 'process_checkpoint/sam2/sam2_hiera_small.pt',
            'process_checkpoint/sam2/sam2_hiera_tiny.pt']
    snapshot_download('Wan-AI/Wan2.2-Animate-14B', local_dir=WAN_DIR, ignore_patterns=skip, max_workers=16)
    vol.commit()
    return sorted(str(p.relative_to(WAN_DIR)) for p in Path(WAN_DIR).rglob('*') if p.is_file()
                  and p.stat().st_size > 1e8)


def _away_driving_clip(jd, world_path):
    """Crop around the away player: their real pixels over the people-free two-world background."""
    import cv2
    import numpy as np
    from courtworlds import geometry, media, players, render
    frames, fps = media.read_frames(jd / 'input.mp4')
    T, H, W, _ = frames.shape
    labels = np.load(jd / 'labels.npz')['labels']
    split = json.loads((jd / 'split.json').read_text())
    p1, p2, home = split['p1'], split['p2'], split['home_sign']
    tracks = players.load_tracks(jd)
    _, away, _ = players.pick_players(tracks, p1, p2, home, T)
    rows = tracks[away]
    x1, y1 = rows[:, 1].min(), rows[:, 2].min()
    x2, y2 = rows[:, 3].max(), rows[:, 4].max()
    bh = np.median(rows[:, 4] - rows[:, 2])
    pad = 0.45 * bh
    x1, y1 = int(max(0, x1 - pad)), int(max(0, y1 - 0.25 * bh))
    x2, y2 = int(min(W, x2 + pad)), int(min(H, y2 + 0.2 * bh))
    x2 -= (x2 - x1) % 2
    y2 -= (y2 - y1) % 2
    plate = cv2.imread(str(jd / 'plate.png'))[..., ::-1].astype(np.float32)
    world = cv2.resize(cv2.imread(str(world_path))[..., ::-1], (W, H), interpolation=cv2.INTER_AREA).astype(np.float32)
    side = cv2.GaussianBlur(geometry.side_mask(H, W, p1, p2, -home), (0, 0), 4.0)
    bg = render.collapse([g[..., None] * a + (1 - g[..., None]) * b for g, a, b in
                          zip(render.gauss_pyr(side), render.lap_pyr(world), render.lap_pyr(plate))])
    cdir = jd / 'character'
    cdir.mkdir(exist_ok=True)
    w = media.VideoWriter(cdir / 'driving.mp4', x2 - x1, y2 - y1, fps, crf=12)
    for t in range(T):
        a = render.soft(labels[t] == away, 1.0)
        img = render.over(bg, frames[t].astype(np.float32), a)
        w.write(img[y1:y2, x1:x2].clip(0, 255))
    w.close()
    bg_crop = bg[y1:y2, x1:x2].clip(0, 255).astype(np.uint8)
    cv2.imwrite(str(cdir / 'bg_crop.png'), bg_crop[..., ::-1])
    box = {'x0': x1, 'y0': y1, 'x1': x2, 'y1': y2, 'away': away, 'fps': fps, 'frames': T}
    (cdir / 'crop.json').write_text(json.dumps(box))
    return box


def _character_alpha(out_rgb, bg, src_mask):
    """Where the generated character is: differs from the known background, inside Wan's mask."""
    import cv2
    import numpy as np
    d = np.abs(out_rgb.astype(np.int16) - bg.astype(np.int16)).sum(2)
    m = ((d > 40) & (src_mask > 127)).astype(np.uint8)
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
    n, cc, stats, _ = cv2.connectedComponentsWithStats(m, 8)
    if n > 1:
        keep = 1 + np.argsort(-stats[1:, cv2.CC_STAT_AREA])[:3]
        big = stats[keep[0], cv2.CC_STAT_AREA]
        m = np.isin(cc, [k for k in keep if stats[k, cv2.CC_STAT_AREA] > 0.15 * big]).astype(np.uint8)
    cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    filled = np.zeros_like(m)
    cv2.drawContours(filled, cnts, -1, 1, -1)
    return cv2.GaussianBlur(filled.astype(np.float32), (0, 0), 1.0)


def _run_logged(cmd, log, **kw):
    """Run a command, keep its output in `log` (on the volume), raise with the tail on failure."""
    import subprocess
    with open(log, 'w') as f:
        r = subprocess.run(cmd, stdout=f, stderr=subprocess.STDOUT, **kw)
    vol.commit()
    if r.returncode != 0:
        tail = Path(log).read_text()[-3000:]
        raise RuntimeError(f'{cmd[1]} failed ({r.returncode}):\n{tail}')


def _wan_env():
    import glob
    nv = '/usr/local/lib/python3.11/site-packages/nvidia'
    libs = [d for d in (f'{nv}/{k}/lib' for k in ('cudnn', 'cublas', 'cuda_runtime', 'cufft', 'curand', 'cuda_nvrtc'))
            if glob.glob(d)]  # what onnxruntime-gpu needs from the torch wheels (cuDNN 9 etc.)
    return dict(os.environ, PYTHONPATH='/opt/wan:/opt/sam2', PYTHONFAULTHANDLER='1',
                LD_LIBRARY_PATH=':'.join(libs + [os.environ.get('LD_LIBRARY_PATH', '')]))


@app.function(image=wan_image, gpu=['L40S', 'A100', 'A10G'], volumes={DATA: vol}, timeout=3600, memory=32768)
def animate_prep(job: str, world: str, area: str = '832 480'):
    """Away-player crop, then Wan's pose / face / mask extraction (no big model needed)."""
    import subprocess
    _patch_wan()
    reload()
    jd = job_dir(job)
    cdir = jd / 'character'
    set_status(job, stage='character', state='running', message='Preparing the away player clip')
    box = _away_driving_clip(jd, jd / world)
    proc = cdir / 'proc'
    proc.mkdir(exist_ok=True)
    set_status(job, message='Reading the away player pose')
    t0 = time.time()
    _run_logged(['python', '/opt/wan/wan/modules/animate/preprocess/preprocess_data.py',
                 '--ckpt_path', f'{WAN_DIR}/process_checkpoint', '--video_path', str(cdir / 'driving.mp4'),
                 '--refer_path', str(cdir / 'char_ref.png'), '--save_path', str(proc),
                 '--resolution_area', *area.split(), '--iterations', '3', '--k', '7',
                 '--w_len', '1', '--h_len', '1', '--replace_flag'], cdir / 'prep.log', env=_wan_env(),
                cwd='/opt/wan/wan/modules/animate/preprocess')
    vol.commit()
    return {'pose_s': round(time.time() - t0), 'crop': box}


@app.function(image=wan_image, gpu=['H100', 'A100-80GB'], volumes={DATA: vol}, timeout=7200, memory=65536)
def animate_gen(job: str, steps: int = 20, seed: int = 42, relight: bool = False):
    """Wan2.2-Animate replacement on the prepared materials, then the character's alpha matte."""
    import subprocess
    import cv2
    import numpy as np
    from courtworlds import media
    _patch_wan()
    reload()
    jd = job_dir(job)
    cdir = jd / 'character'
    proc = cdir / 'proc'
    box = json.loads((cdir / 'crop.json').read_text())
    set_status(job, stage='character', state='running', message='Animating the character (Wan2.2-Animate)')
    t1 = time.time()
    _run_logged(['python', '/opt/wan/generate.py', '--task', 'animate-14B', '--ckpt_dir', WAN_DIR,
                 '--src_root_path', str(proc), '--refert_num', '1', '--replace_flag',
                 *(['--use_relighting_lora'] if relight else []), '--offload_model', 'False', '--convert_model_dtype',
                 '--sample_steps', str(steps), '--base_seed', str(seed),
                 '--save_file', str(proc / 'out.mp4')], cdir / 'gen.log', env=_wan_env(), cwd='/opt/wan')
    t2 = time.time()
    out, _ = media.read_frames(proc / 'out.mp4')
    smask, _ = media.read_frames(proc / 'src_mask.mp4')
    cw, ch = box['x1'] - box['x0'], box['y1'] - box['y0']
    bg = cv2.imread(str(cdir / 'bg_crop.png'))[..., ::-1]
    T = box['frames']
    wr = media.VideoWriter(cdir / 'char.mp4', cw, ch, box['fps'], crf=14)
    wa = media.VideoWriter(cdir / 'char_alpha.mp4', cw, ch, box['fps'], crf=10)
    for t in range(T):
        i = min(t, len(out) - 1)
        o = cv2.resize(out[i], (cw, ch), interpolation=cv2.INTER_CUBIC)
        sm = cv2.resize(smask[min(t, len(smask) - 1)][..., 0], (cw, ch), interpolation=cv2.INTER_NEAREST)
        a = _character_alpha(o, bg, sm)
        wr.write(o)
        wa.write(np.repeat((a * 255)[..., None], 3, 2))
    wr.close()
    wa.close()
    info = {'generate_s': round(t2 - t1), 'wan_frames': len(out), 'frames': T, 'wan_size': list(out.shape[1:3])}
    (cdir / 'animate.json').write_text(json.dumps(info))
    set_status(job, stage='character', state='done', message='Character ready')
    vol.commit()
    return info


@app.function(image=cv_image, volumes={DATA: vol}, timeout=3 * 3600)
def animate(job: str, world: str):
    """Pose extraction on a mid-size GPU, then generation on an H100."""
    prep = animate_prep.remote(job, world)
    return {**prep, **animate_gen.remote(job)}


# ----------------------------------------------------------------------------------- split, render

@app.function(image=cv_image, volumes={DATA: vol}, timeout=300)
def set_split(job: str, p1: list = None, p2: list = None, home_point: list = None):
    """Move the split line and/or choose the home side by a point on it."""
    from courtworlds import geometry
    reload()
    jd = job_dir(job)
    sp = read_json(job, 'split.json')
    if p1 and p2:
        sp['p1'], sp['p2'], sp['auto'] = [float(v) for v in p1], [float(v) for v in p2], False
    if home_point:
        sp['home_sign'] = 1 if geometry.side_of([home_point], sp['p1'], sp['p2'])[0] > 0 else -1
    (jd / 'split.json').write_text(json.dumps(sp, indent=1))
    vol.commit()
    return sp


@app.function(image=cv_image, volumes={DATA: vol}, timeout=3600, cpu=4, memory=16384)
def render_job(job: str, world: str, mode: str = 'tint'):
    """Write out/<mode>_<world>.mp4 and return its path inside the job."""
    from courtworlds import render
    reload()
    jd = job_dir(job)
    (jd / 'out').mkdir(exist_ok=True)
    name = f'out/{mode}_{Path(world).stem}.mp4'
    set_status(job, stage='render', state='running', message='Rendering')
    res = render.render(jd, jd / world, jd / name, mode=mode,
                        progress=lambda t, T: set_status(job, message=f'Rendering frame {t}/{T}'))
    set_status(job, stage='render', state='done', message='Video ready', video=name)
    return {'video': name, **res}


# ------------------------------------------------------------------------------- keyframe restyle

# EbSynth's CUDA backend, built for current GPUs (the repo's script targets compute_30, gone from CUDA 12).
eb_image = (
    modal.Image.from_registry('nvidia/cuda:12.4.1-devel-ubuntu22.04', add_python='3.11')
    .apt_install('git', 'ffmpeg', 'libgl1', 'libglib2.0-0')
    .pip_install('numpy<2', 'opencv-python-headless', 'pillow', 'scipy')
    .run_commands('git clone https://github.com/jamriska/ebsynth /opt/ebsynth',
                  'cd /opt/ebsynth && mkdir -p bin && nvcc -gencode arch=compute_80,code=sm_80 '
                  '-gencode arch=compute_86,code=sm_86 -gencode arch=compute_89,code=sm_89 '
                  '-gencode arch=compute_90,code=sm_90 src/ebsynth.cpp src/ebsynth_cpu.cpp src/ebsynth_cuda.cu '
                  '-I include -DNDEBUG -D__CORRECT_ISO_CPP11_MATH_H_PROTO -O3 -std=c++14 -w -Xcompiler -fopenmp '
                  '-o bin/ebsynth')
    .env({'EBSYNTH_BACKEND': 'cuda'})
    .add_local_python_source('courtworlds')
)

@app.function(image=cv_image, gpu=['L4', 'A10G', 'L40S'], volumes={DATA: vol}, timeout=3600, memory=16384)
def restyle_prep(job: str, world: str, chibi: bool = False, pixel: int = 0):
    """Crop window that follows the away player, a clean mask of player + racket per frame, keyframes.
    chibi: bend the player into video-game proportions (big head, short body); pixel: block size of the
    16-bit pass on the world side at render time (0 = off)."""
    import cv2
    import numpy as np
    from ultralytics import SAM, YOLO
    from courtworlds import media, players, restyle as rs
    reload()
    jd = job_dir(job)
    rd = jd / 'restyle'
    rd.mkdir(exist_ok=True)
    set_status(job, stage='restyle', state='running', message='Cutting out the away player and racket')
    frames, _ = media.read_frames(jd / 'input.mp4')
    T, H, W, _ = frames.shape
    labels = np.load(jd / 'labels.npz')['labels']
    sp = read_json(job, 'split.json')
    tracks = players.load_tracks(jd)
    _, away, _ = players.pick_players(tracks, sp['p1'], sp['p2'], sp['home_sign'], T)
    if away is None:
        raise ValueError('No away player found')
    boxes = players.boxes_by_frame(tracks[away], T)
    x0, y0, cw, ch = rs.plan_crop(boxes, W, H)
    sx, sy = rs.WORK_W / cw, rs.WORK_H / ch

    from PIL import Image
    from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor
    os.chdir(f'{DATA}/models')
    det = YOLO('yolo11x.pt')
    sam = SAM('sam2.1_l.pt')
    posedet = YOLO('yolo11x-pose.pt')
    os.chdir('/')
    kps = np.full((T, 17, 2), np.nan, np.float32)
    dino_id = 'IDEA-Research/grounding-dino-base'
    dproc = AutoProcessor.from_pretrained(dino_id)
    dmodel = AutoModelForZeroShotObjectDetection.from_pretrained(dino_id).to('cuda')
    fg = np.zeros((T, rs.WORK_H, rs.WORK_W), bool)
    racket = np.zeros_like(fg)
    for t in range(T):
        crop = rs.crop_work(frames[t], x0[t], y0[t], cw, ch)
        prior = cv2.resize((labels[t, y0[t]:y0[t] + ch, x0[t]:x0[t] + cw] == away).astype(np.uint8),
                           (rs.WORK_W, rs.WORK_H), interpolation=cv2.INTER_NEAREST) > 0
        if np.isnan(boxes[t, 0]):
            if not prior.any():
                continue
            ys, xs = np.nonzero(prior)
            pbox = [xs.min(), ys.min(), xs.max(), ys.max()]
        else:
            b = boxes[t]
            pbox = [(b[0] - x0[t]) * sx, (b[1] - y0[t]) * sy, (b[2] - x0[t]) * sx, (b[3] - y0[t]) * sy]
        # Rackets and paddles: YOLO's COCO "tennis racket" class misses table-tennis paddles, so add
        # Grounding DINO's open-vocabulary detection, keeping only boxes much smaller than the player.
        r = det.predict(crop[..., ::-1].copy(), classes=[38], conf=0.08, imgsz=640, verbose=False)[0]
        rboxes = r.boxes.xyxy.cpu().numpy().tolist() if len(r.boxes) else []
        db, dsc = _dino(dmodel, dproc, Image.fromarray(crop), 'racket. paddle. bat.', rs.WORK_H, rs.WORK_W)
        parea = max(1.0, (pbox[2] - pbox[0]) * (pbox[3] - pbox[1]))
        rboxes += [b.tolist() for b, sc in zip(db, dsc)
                   if sc > 0.25 and (b[2] - b[0]) * (b[3] - b[1]) < 0.25 * parea]
        ms = sam(crop[..., ::-1].copy(), bboxes=[pbox] + rboxes, verbose=False)[0].masks.data.cpu().numpy() > 0.5
        person = ms[0] if rs.iou(ms[0], prior) > 0.3 or not prior.any() else prior
        near = cv2.dilate(person.astype(np.uint8), np.ones((41, 41), np.uint8)) > 0
        rk = np.zeros_like(person)
        for m in ms[1:]:
            if (m & near).sum() > 0.3 * max(1, m.sum()) and m.sum() < 0.5 * max(1, person.sum()):
                rk |= m
        fg[t] = person | rk
        racket[t] = rk & ~person
        pr = posedet.predict(crop[..., ::-1].copy(), conf=0.1, imgsz=640, verbose=False)[0]
        if pr.keypoints is not None and len(pr.boxes):
            i = rs.pick_pose(pr.boxes.xyxy.cpu().numpy(), None, None, person)
            if i is not None:
                k = pr.keypoints.xy[i].cpu().numpy()
                c = pr.keypoints.conf[i].cpu().numpy() if pr.keypoints.conf is not None else np.ones(17)
                kps[t] = np.where((c > 0.3)[:, None], k, np.nan)
        if t % 30 == 0:
            set_status(job, message=f'Cutting out the away player: frame {t}/{T}')
    extra = {}
    if chibi:
        set_status(job, message='Bending the player into video-game proportions')
        ks = rs.smooth_tracks(kps)
        hs = np.stack([rs.chibi_handles(ks[t], fg[t])[0] for t in range(T)])
        hd = np.stack([rs.chibi_handles(ks[t], fg[t])[1] for t in range(T)])
        hs, hd = rs.smooth_tracks(hs), rs.smooth_tracks(hd)
        for t in range(T):
            mx, my = rs.mls_backward_map(hs[t], hd[t], rs.WORK_H, rs.WORK_W)
            fg[t] = cv2.remap(fg[t].astype(np.float32), mx, my, cv2.INTER_LINEAR) > 0.5
            racket[t] = cv2.remap(racket[t].astype(np.float32), mx, my, cv2.INTER_LINEAR) > 0.5
        extra = {'hsrc': hs, 'hdst': hd}
    keys = rs.pick_keys(fg)
    np.savez_compressed(rd / 'fg.npz', fg=fg, racket=racket, kps=kps, **extra)
    racket_frames = int((racket.reshape(T, -1).sum(1) > 0).sum())
    rs.save_plan(rd / 'plan.json', x0, y0, cw, ch, keys,
                 {'world': world, 'away': int(away), 'chibi': bool(chibi), 'pixel': int(pixel)})
    vol.commit()
    return {'crop': [cw, ch], 'keys': len(keys), 'racket_frames': racket_frames, 'frames': T,
            'pose_frames': int((~np.isnan(kps[:, 5, 0])).sum())}


def _restyle_inputs(job, lo, hi):
    """Guides, edges and masks for frames lo..hi (inclusive) of the restyle crop."""
    import cv2
    import numpy as np
    from PIL import Image
    from courtworlds import media, restyle as rs
    jd = job_dir(job)
    rd = jd / 'restyle'
    plan = rs.load_plan(rd / 'plan.json')
    fg, _, hs = rs.load_masks(rd)
    frames, fps = media.read_frames(jd / 'input.mp4', max_frames=hi + 1)
    H, W = frames.shape[1:3]
    world = cv2.resize(np.array(Image.open(jd / plan['world']).convert('RGB')), (W, H), interpolation=cv2.INTER_AREA)
    sub = {'x0': plan['x0'][lo:hi + 1], 'y0': plan['y0'][lo:hi + 1], 'cw': plan['cw'], 'ch': plan['ch']}
    g = rs.guide_frames(frames[lo:hi + 1], world, sub, fg[lo:hi + 1],
                        (hs[0][lo:hi + 1], hs[1][lo:hi + 1]) if hs is not None else None)
    # index by absolute frame number; frames outside lo..hi are never touched
    guides = {lo + i: g[i] for i in range(len(g))}
    edges = {t: rs.edge_map(v) for t, v in guides.items()}
    masks3 = {t: np.repeat((fg[t] * 255).astype(np.uint8)[..., None], 3, 2) for t in guides}
    return plan, guides, edges, masks3, fps


@app.function(image=eb_image, gpu=['L4', 'A10G', 'L40S'], volumes={DATA: vol}, timeout=3600, cpu=4, memory=8192)
def restyle_segment(job: str, k0: int, k1: int):
    """EbSynth the frames strictly between keyframes k0 and k1 (forward and backward in parallel)."""
    from concurrent.futures import ThreadPoolExecutor
    import numpy as np
    from PIL import Image
    from courtworlds import restyle as rs
    os.environ['OMP_NUM_THREADS'] = '4'
    reload()
    rd = job_dir(job) / 'restyle'
    _, guides, edges, masks3, _ = _restyle_inputs(job, k0, k1)
    s0 = np.array(Image.open(rd / 'keys' / f'{k0:04d}.png').convert('RGB'))
    s1 = np.array(Image.open(rd / 'keys' / f'{k1:04d}.png').convert('RGB'))
    inner = list(range(k0 + 1, k1))
    if not inner:
        return 0
    with ThreadPoolExecutor(2) as ex:
        f = ex.submit(rs.run_direction, k0, s0, inner, guides, edges, masks3)
        b = ex.submit(rs.run_direction, k1, s1, inner[::-1], guides, edges, masks3)
        fwd, bwd = f.result(), b.result()
    out = np.stack([rs.blend(fwd[t], bwd[t], (t - k0) / (k1 - k0)) for t in inner])
    (rd / 'seg').mkdir(exist_ok=True)
    np.savez_compressed(rd / 'seg' / f'{k0:04d}.npz', frames=out, first=inner[0])
    vol.commit()
    return len(inner)


@app.function(image=cv_image, volumes={DATA: vol}, timeout=3600, memory=8192)
def restyle_propagate(job: str):
    """Fan the keyframe gaps out to parallel EbSynth workers, then stitch the styled crop video."""
    import shutil
    import numpy as np
    from PIL import Image
    from courtworlds import media, restyle as rs
    reload()
    jd = job_dir(job)
    rd = jd / 'restyle'
    plan = rs.load_plan(rd / 'plan.json')
    shutil.rmtree(rd / 'seg', ignore_errors=True)
    vol.commit()
    keys = plan['keys']
    pairs = [(a, b) for a, b in zip(keys[:-1], keys[1:]) if b - a > 1]
    T = len(plan['x0'])
    set_status(job, stage='restyle', state='running', message=f'Carrying the style to all {T} frames')
    t0 = time.time()
    list(restyle_segment.starmap([(job, a, b) for a, b in pairs]))
    reload()
    out = {k: np.array(Image.open(rd / 'keys' / f'{k:04d}.png').convert('RGB')) for k in keys}
    for a, _ in pairs:
        d = np.load(rd / 'seg' / f'{a:04d}.npz')
        for i, fr in enumerate(d['frames']):
            out[int(d['first']) + i] = fr
    fps = read_json(job, 'meta.json')['fps']
    wr = media.VideoWriter(rd / 'styled.mp4', rs.WORK_W, rs.WORK_H, fps, crf=10)
    for t in range(T):
        wr.write(out[t])
    wr.close()
    vol.commit()
    return {'frames': T, 'segments': len(pairs), 'seconds': round(time.time() - t0)}


@app.function(image=cv_image, volumes={DATA: vol}, timeout=3 * 3600)
def restyle_pipeline(job: str, world: str, char_prompt: str = ''):
    """Cut out the away player -> style keyframes -> carry the style to every frame -> final render."""
    try:
        reload()
        cfg = read_json(job, 'worlds.json', {}) or {}
        restyle_prep.remote(job, world)
        Painter().restyle_keys.remote(job, char_prompt or cfg.get('prompt', ''), cfg.get('ref', ''))
        restyle_propagate.remote(job)
        return render_job.remote(job, world, 'styled')
    except Exception as e:
        set_status(job, state='error', message=f'Styled render failed: {e!r}'[:400])
        raise


# --------------------------------------------------------------------------------- AI pipeline, web

@app.function(image=cv_image, volumes={DATA: vol}, timeout=3 * 3600)
def ai_pipeline(job: str, world: str, char_prompt: str = ''):
    """Stylized reference of the away player -> Wan2.2-Animate replacement -> final render."""
    try:
        reload()
        cfg = read_json(job, 'worlds.json', {}) or {}
        set_status(job, stage='character', state='running', message='Drawing the away player in the world style')
        prompt = char_prompt or cfg.get('prompt', '')
        Painter().character_ref.remote(job, prompt, cfg.get('ref', ''), strength=0.95 if char_prompt else 0.88)
        animate.remote(job, world)
        return render_job.remote(job, world, 'ai')
    except Exception as e:
        set_status(job, state='error', message=f'AI render failed: {e!r}'[:400])
        raise


web_image = cv_image.add_local_dir('web', '/web')


@app.function(image=web_image, volumes={DATA: vol}, secrets=[modal.Secret.from_name('court-worlds-key')],
              timeout=900, scaledown_window=600)
@modal.concurrent(max_inputs=20)
@modal.asgi_app()
def web():
    import secrets as pysecrets
    import shutil
    import tempfile

    from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
    from fastapi.responses import FileResponse, HTMLResponse

    from courtworlds import geometry, media

    api = FastAPI()
    key = os.environ['KEY']

    def check(req: Request):
        given = req.headers.get('x-key') or req.query_params.get('key') or ''
        if not pysecrets.compare_digest(given, key):
            raise HTTPException(401, 'bad key')

    def job_ok(job):
        if not job.replace('-', '').replace('_', '').isalnum() or not (job_dir(job) / 'input.mp4').exists():
            raise HTTPException(404, 'no such job')
        return job_dir(job)

    @api.get('/', response_class=HTMLResponse)
    def index():
        return Path('/web/index.html').read_text()

    @api.get('/api/jobs')
    def jobs(req: Request):
        check(req)
        reload()
        root = Path(DATA) / 'jobs'
        names = sorted(p.name for p in root.iterdir() if (p / 'split.json').exists()) if root.exists() else []
        return {'jobs': names}

    @api.post('/api/jobs')
    def create(req: Request, video: UploadFile = File(...)):
        check(req)
        job = time.strftime('%m%d-%H%M%S') + '-' + pysecrets.token_hex(2)
        jd = job_dir(job)
        jd.mkdir(parents=True)
        with tempfile.NamedTemporaryFile(suffix=Path(video.filename or 'v.mp4').suffix) as tmp:
            shutil.copyfileobj(video.file, tmp)
            tmp.flush()
            media.normalize_upload(tmp.name, jd / 'input.mp4')
        set_status(job, stage='analyze', state='queued', message='Queued for analysis')
        analyze.spawn(job)
        return {'job': job}

    @api.get('/api/jobs/{job}')
    def status(job: str, req: Request):
        check(req)
        reload()
        job_ok(job)
        w = read_json(job, 'worlds.json')
        return {'status': read_json(job, 'status.json', {}), 'meta': read_json(job, 'meta.json'),
                'split': read_json(job, 'split.json'), 'worlds': (w or {}).get('files', [])}

    @api.get('/api/jobs/{job}/file/{name:path}')
    def file(job: str, name: str, req: Request):
        check(req)
        jd = job_ok(job).resolve()
        p = (jd / name).resolve()
        if jd not in p.parents or not p.is_file():
            raise HTTPException(404)
        return FileResponse(p)

    @api.post('/api/jobs/{job}/split')
    async def split(job: str, req: Request):
        check(req)
        reload()
        jd = job_ok(job)
        body = await req.json()
        sp = read_json(job, 'split.json')
        if body.get('p1') and body.get('p2'):
            sp['p1'] = [float(v) for v in body['p1']]
            sp['p2'] = [float(v) for v in body['p2']]
        if body.get('home_point'):
            sp['home_sign'] = 1 if geometry.side_of([body['home_point']], sp['p1'], sp['p2'])[0] > 0 else -1
        (jd / 'split.json').write_text(json.dumps(sp, indent=1))
        vol.commit()
        return sp

    @api.post('/api/jobs/{job}/worlds')
    def worlds(job: str, req: Request, prompt: str = Form(...), ref: UploadFile = File(None)):
        check(req)
        jd = job_ok(job)
        ref_name = ''
        if ref is not None and ref.filename:
            ref_name = f'ref_{int(time.time())}.png'
            from PIL import Image
            Image.open(ref.file).convert('RGB').save(jd / ref_name)
        set_status(job, stage='worlds', state='queued', message='Queued for painting')
        Painter().worlds.spawn(job, prompt[:400], ref_name, 3)
        return {'ok': True}

    @api.post('/api/jobs/{job}/render')
    async def render(job: str, req: Request):
        check(req)
        job_ok(job)
        body = await req.json()
        world = body['world']
        if not world.startswith('worlds/') or '..' in world:
            raise HTTPException(400)
        set_status(job, stage='render', state='queued', message='Queued for rendering', video=None)
        if body.get('mode') == 'ai':
            ai_pipeline.spawn(job, world, str(body.get('char_prompt') or '')[:400])
        elif body.get('mode') == 'styled':
            restyle_pipeline.spawn(job, world, str(body.get('char_prompt') or '')[:400])
        else:
            render_job.spawn(job, world, 'tint')
        return {'ok': True}

    return api


# ------------------------------------------------------------------------------------ local entry

@app.local_entrypoint()
def main(stage: str = 'analyze', jobs: str = 'pingpong,tennis,badminton', samples: str = 'samples'):
    names = [j for j in jobs.split(',') if j]
    if stage == 'upload':
        with vol.batch_upload(force=True) as b:
            for n in names:
                b.put_file(f'{samples}/{n}.mp4', f'/jobs/{n}/input.mp4')
        print('uploaded', names)
        return
    if stage == 'redetect':
        for n, res in zip(names, redetect.map(names, return_exceptions=True)):
            print(n, res)
    elif stage == 'analyze':
        for n, res in zip(names, analyze.map(names, return_exceptions=True)):
            print(n, json.dumps(res, default=str)[:800])
    elif stage == 'worlds':
        cfg = json.loads(Path('samples/worlds.json').read_text())
        calls = [(n, Painter().worlds.spawn(n, cfg[n]['prompt'], cfg[n].get('ref', ''), cfg[n].get('n', 3)))
                 for n in names]
        for n, c in calls:
            print(n, c.get())
    elif stage == 'split':
        cfg = json.loads(Path('samples/worlds.json').read_text())
        for n in names:
            print(n, set_split.remote(n, cfg[n].get('p1'), cfg[n].get('p2'), cfg[n].get('home_point')))
    elif stage == 'render':
        cfg = json.loads(Path('samples/worlds.json').read_text())
        modes = [cfg[n].get('mode', 'tint') for n in names]
        for n, res in zip(names, render_job.map(names, [cfg[n]['pick'] for n in names], modes,
                                                 return_exceptions=True)):
            print(n, res)
    elif stage == 'fetch_wan':
        print(fetch_wan.remote())
    elif stage == 'animate':
        cfg = json.loads(Path('samples/worlds.json').read_text())
        for n, res in zip(names, animate.map(names, [cfg[n]['pick'] for n in names], return_exceptions=True)):
            print(n, res)
    elif stage == 'prep':
        cfg = json.loads(Path('samples/worlds.json').read_text())
        for n, res in zip(names, animate_prep.map(names, [cfg[n]['pick'] for n in names], return_exceptions=True)):
            print(n, res)
    elif stage == 'gen':
        for n, res in zip(names, animate_gen.map(names, return_exceptions=True)):
            print(n, res)
    elif stage == 'charref':
        cfg = json.loads(Path('samples/worlds.json').read_text())
        for n in names:
            print(n, Painter().character_ref.remote(n, cfg[n]['prompt'], cfg[n].get('ref', '')))
