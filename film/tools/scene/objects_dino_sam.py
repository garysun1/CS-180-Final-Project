#!/usr/bin/env python3
"""Per-object id map for a scene's empty plate: Grounding DINO boxes -> SAM 2.1 masks (CPU).

    python3 -I objects_dino_sam.py <plate.jpg|png> <outdir> --prompts "door. painting. bench." \
        [--box-thr 0.3 --text-thr 0.25 --max 40 --min-area 0.002 --src media/<scene>_objects.png]

Writes, in the editor's format (portal/app.js loadObjects: the R channel is the object id, 0 = none):
  objects.png      RGB, plate resolution, R = id (1..N, left to right), G = B = 0
  objects.json     the scenes.json entry: {"src": ..., "names": {"1": "Door 1", ...}}
  detections.json  per object: phrase, score, box, area (for checking; the editor does not read it)
  preview.jpg      the plate with each object tinted and labelled
"""
import argparse, json, os, re, sys, time

import numpy as np
import torch
from PIL import Image, ImageDraw, ImageFont

DINO = {'base': 'IDEA-Research/grounding-dino-base', 'tiny': 'IDEA-Research/grounding-dino-tiny'}
SAM = 'facebook/sam2.1-hiera-small'


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def parse_prompts(s):
    """'door. Lamp post.' -> ['door', 'lamp post'] (Grounding DINO wants lower case, '.'-separated)"""
    out = []
    for p in re.split(r'[.\n]', s):
        p = ' '.join(p.strip().lower().split())
        if p and p not in out:
            out.append(p)
    if not out:
        sys.exit('no prompts')
    return out


def to_phrase(label, phrases):
    """Map a detected label (a span of the prompt, sometimes partial or two phrases run together) to one phrase."""
    label = ' '.join(str(label).lower().replace('.', ' ').split())
    if not label:
        return None
    if label in phrases:
        return label
    lw = set(label.split())
    best, best_s = None, 0.0
    for p in phrases:
        pw = set(p.split())
        s = len(lw & pw) / len(pw | lw)
        if p in label:                    # 'building sign' -> both inside; prefer the longest whole phrase
            s += 1 + len(p) / 100
        if s > best_s:
            best, best_s = p, s
    return best if best_s > 0 else None


def detect(img, phrases, size, box_thr, text_thr, max_n):
    from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor
    proc = AutoProcessor.from_pretrained(DINO[size])
    model = AutoModelForZeroShotObjectDetection.from_pretrained(DINO[size]).eval()
    text = '. '.join(phrases) + '.'
    inputs = proc(images=img, text=text, return_tensors='pt')
    with torch.inference_mode():
        out = model(**inputs)
    res = proc.post_process_grounded_object_detection(
        out, inputs['input_ids'], threshold=box_thr, text_threshold=text_thr,
        target_sizes=[(img.height, img.width)])[0]
    labels = res.get('text_labels', res.get('labels'))
    dets = []
    for box, score, lab in zip(res['boxes'].tolist(), res['scores'].tolist(), labels):
        ph = to_phrase(lab, phrases)
        if ph is None:
            continue
        x0, y0, x1, y1 = box
        x0, y0 = max(0.0, x0), max(0.0, y0)
        x1, y1 = min(img.width - 1.0, x1), min(img.height - 1.0, y1)
        if x1 - x0 < 2 or y1 - y0 < 2:
            continue
        dets.append({'phrase': ph, 'label': str(lab), 'score': float(score), 'box': [x0, y0, x1, y1]})
    dets = drop_groups(dets)
    # at most max_n, shared out between the phrases (best of each first) so 30 windows do not crowd out
    # the buildings
    rank = {}
    for d in sorted(dets, key=lambda d: -d['score']):
        d['rank'] = rank[d['phrase']] = rank.get(d['phrase'], -1) + 1
    dets.sort(key=lambda d: (d['rank'], -d['score']))
    return sorted(dets[:max_n], key=lambda d: -d['score'])


def drop_groups(dets):
    """Drop 'group' boxes: one box drawn around two or more boxes of its own phrase (all the buildings, a
    row of windows), which would otherwise take whatever its members leave."""
    def area(b):
        return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])

    def inside(a, b):                 # share of a inside b
        i = [max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])]
        return area(i) / max(area(a), 1e-6)
    keep = []
    for d in dets:
        members = [e for e in dets if e is not d and e['phrase'] == d['phrase']
                   and area(e['box']) < 0.8 * area(d['box']) and inside(e['box'], d['box']) > 0.85]
        if len(members) < 2:
            keep.append(d)
    return keep


def segment(img, dets, chunk=16):
    """SAM 2.1 masks, one per box. Sam2Processor needs torchvision (not installed here), so its steps are done
    by hand, as in transformers' Sam2ImageProcessor / Sam2Processor: the image resized to 1024 x 1024
    (bilinear), scaled to 0..1 and ImageNet-normalized; boxes scaled by 1024/w, 1024/h; the 256 x 256 mask
    logits resized bilinearly to the plate and thresholded at 0."""
    import torch.nn.functional as F
    from transformers import Sam2Model
    model = Sam2Model.from_pretrained(SAM).eval()
    S = 1024
    x = np.asarray(img.resize((S, S), Image.BILINEAR), np.float32) / 255.0
    x = (x - np.array([0.485, 0.456, 0.406], np.float32)) / np.array([0.229, 0.224, 0.225], np.float32)
    pix = torch.from_numpy(x).permute(2, 0, 1)[None].contiguous()
    with torch.inference_mode():
        emb = model.get_image_embeddings(pix)
    sx, sy = S / img.width, S / img.height
    masks = []
    for i in range(0, len(dets), chunk):
        boxes = torch.tensor([[[b[0] * sx, b[1] * sy, b[2] * sx, b[3] * sy] for b in (d['box'] for d in dets[i:i + chunk])]],
                             dtype=torch.float32)
        with torch.inference_mode():
            out = model(input_boxes=boxes, image_embeddings=emb, multimask_output=False)
            lo = out.pred_masks[0]                                   # (n, 1, 256, 256) logits
            m = F.interpolate(lo, (img.height, img.width), mode='bilinear', align_corners=False) > 0
        masks.extend(m[:, 0].numpy())
    return masks


def resolve(dets, masks, h, w, min_frac):
    """One id per pixel: smaller masks win (a window over its building), then the higher score; drop
    near-duplicates and anything left under min_frac of the frame; ids left to right."""
    items = []
    for d, m in zip(dets, masks):
        a = int(m.sum())
        if a:
            items.append((d, m, a))
    kept = []                                      # near-duplicate masks (any phrase): keep the higher score
    for d, m, a in sorted(items, key=lambda t: -t[0]['score']):
        if any((m & k[1]).sum() / (a + k[2] - (m & k[1]).sum()) > 0.85 for k in kept):
            continue
        kept.append((d, m, a))
    owner = np.full((h, w), -1, np.int32)
    order = sorted(range(len(kept)), key=lambda i: (-kept[i][2], kept[i][0]['score']))  # big first, small last
    for i in order:
        owner[kept[i][1]] = i
    min_px = min_frac * h * w
    xs = np.arange(w)[None, :]
    objs = []
    for i, (d, m, a) in enumerate(kept):
        reg = owner == i
        n = int(reg.sum())
        if n < min_px:
            continue
        cx = float((reg * xs).sum() / n)
        objs.append({**d, 'region': reg, 'area': n, 'cx': cx})
    objs.sort(key=lambda o: o['cx'])
    if len(objs) > 255:
        objs = objs[:255]
    count = {}
    for o in objs:
        count[o['phrase']] = count.get(o['phrase'], 0) + 1
    seen = {}
    for o in objs:
        p = o['phrase']
        base = p[0].upper() + p[1:]
        if count[p] > 1:
            seen[p] = seen.get(p, 0) + 1
            o['name'] = f'{base} {seen[p]}'
        else:
            o['name'] = base
    return objs


def palette(n):
    import colorsys
    return [tuple(int(255 * c) for c in colorsys.hsv_to_rgb((i * 0.618034) % 1, 0.75, 1.0)) for i in range(n)]


def preview(img, ids, objs, path):
    from scipy import ndimage
    base = np.asarray(img, np.float32)
    out = base.copy()
    cols = palette(len(objs))
    for k, o in enumerate(objs, 1):
        r = ids == k
        out[r] = 0.45 * base[r] + 0.55 * np.array(cols[k - 1], np.float32)
    edge = ids != np.roll(ids, 1, 0)
    edge |= ids != np.roll(ids, 1, 1)
    out[edge & (ids > 0)] = 255
    pim = Image.fromarray(out.clip(0, 255).astype(np.uint8))
    dr = ImageDraw.Draw(pim)
    try:
        font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', max(11, img.width // 70))
    except OSError:
        font = ImageFont.load_default()
    for k, o in enumerate(objs, 1):
        dist = ndimage.distance_transform_edt(ids == k)   # label at the region's most inner point
        y, x = np.unravel_index(int(dist.argmax()), dist.shape)
        t = f'{k} {o["name"]}'
        l, tp, rr, b = dr.textbbox((0, 0), t, font=font)
        x = int(min(max(0, x - (rr - l) / 2), img.width - (rr - l) - 2))
        y = int(min(max(0, y - (b - tp) / 2), img.height - (b - tp) - 2))
        dr.rectangle([x - 2, y - 1, x + rr - l + 2, y + b - tp + 3], fill=(0, 0, 0))
        dr.text((x - l, y - tp + 1), t, fill=cols[k - 1], font=font)
    pim.save(path, quality=90)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('plate')
    ap.add_argument('outdir')
    ap.add_argument('--prompts', required=True, help='"door. painting. bench."')
    ap.add_argument('--box-thr', type=float, default=0.3)
    ap.add_argument('--text-thr', type=float, default=0.25)
    ap.add_argument('--max', type=int, default=40, help='most detections passed to SAM (by score)')
    ap.add_argument('--min-area', type=float, default=0.002, help='drop objects under this fraction of the frame')
    ap.add_argument('--dino', choices=sorted(DINO), default='base')
    ap.add_argument('--src', default='objects.png', help='"src" written in objects.json, e.g. media/crowd_objects.png')
    ap.add_argument('--threads', type=int, default=os.cpu_count() or 4)
    a = ap.parse_args()
    torch.set_num_threads(a.threads)
    os.makedirs(a.outdir, exist_ok=True)
    phrases = parse_prompts(a.prompts)
    img = Image.open(a.plate).convert('RGB')
    w, h = img.size
    t0 = time.time()
    dets = detect(img, phrases, a.dino, a.box_thr, a.text_thr, a.max)
    t1 = time.time()
    log(f'grounding-dino-{a.dino}: {len(dets)} boxes in {t1 - t0:.1f}s')
    masks = segment(img, dets) if dets else []
    t2 = time.time()
    log(f'sam2.1-hiera-small: {len(masks)} masks in {t2 - t1:.1f}s')
    objs = resolve(dets, masks, h, w, a.min_area)

    ids = np.zeros((h, w), np.uint8)
    for k, o in enumerate(objs, 1):
        ids[o['region']] = k
    rgb = np.zeros((h, w, 3), np.uint8)
    rgb[..., 0] = ids
    Image.fromarray(rgb, 'RGB').save(os.path.join(a.outdir, 'objects.png'), optimize=True)
    entry = {'src': a.src, 'names': {str(k): o['name'] for k, o in enumerate(objs, 1)}}
    with open(os.path.join(a.outdir, 'objects.json'), 'w') as f:
        json.dump(entry, f, indent=1)
    with open(os.path.join(a.outdir, 'detections.json'), 'w') as f:
        json.dump({'plate': os.path.abspath(a.plate), 'size': [w, h], 'prompts': phrases,
                   'box_thr': a.box_thr, 'text_thr': a.text_thr, 'dino': DINO[a.dino], 'sam': SAM,
                   'boxes_found': len(dets),
                   'objects': [{'id': k, 'name': o['name'], 'phrase': o['phrase'], 'label': o['label'],
                                'score': round(o['score'], 3), 'box': [round(v, 1) for v in o['box']],
                                'area': o['area'], 'frac': round(o['area'] / (w * h), 4)}
                               for k, o in enumerate(objs, 1)]}, f, indent=1)
    preview(img, ids, objs, os.path.join(a.outdir, 'preview.jpg'))
    log(f'{len(objs)} objects, total {time.time() - t0:.1f}s -> {a.outdir}')
    for k, o in enumerate(objs, 1):
        log(f'  {k:3d} {o["name"]:<22} score {o["score"]:.2f}  {100 * o["area"] / (w * h):5.1f}%')


if __name__ == '__main__':
    main()
