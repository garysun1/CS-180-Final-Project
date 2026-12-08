"""Stabilize a recorded shot, align its FLUX stills, and bake the editor's tracking assets."""

import argparse
import gzip
import json
from pathlib import Path
import subprocess
import sys

import cv2
import numpy as np
from PIL import Image

from render_flux_styles import ROOT, STYLES

FPS = 24
FLOW_RANGE = 48
HALF_STYLE_SIZE = 160
SHOTS = {
    "mirror": {
        "name": "Mirror",
        "objects": {
            "Mirror": [(4, 191), (160, 200), (176, 451), (66, 485)],
            "Tile wall": [(0, 191), (169, 210), (171, 541), (0, 636)],
            "Floor": [(0, 637), (193, 526), (205, 767), (0, 767)],
        },
        # Tiles and fixtures around the stationary frame, clear of the foreground actor.
        "camera": [(0, 144), (190, 150), (174, 487), (175, 570), (0, 655)],
        "flow": (0, 187, 178, 495),
    },
    "hallway": {
        "name": "Hallway",
        "objects": {
            "First door": [(142, 70), (273, 86), (279, 320), (174, 347)],
            "Second door": [(381, 101), (440, 108), (434, 269), (379, 289)],
            "Third door": [(543, 119), (568, 123), (558, 233), (530, 245)],
            "Fourth door": [(599, 129), (615, 130), (603, 222), (585, 230)],
            "Wall": [(0, 0), (101, 0), (624, 104), (767, 126), (767, 196), (627, 224), (0, 404)],
            "Floor": [(0, 405), (627, 225), (767, 196), (767, 431), (0, 431)],
            "Ceiling": [(112, 0), (767, 0), (767, 125), (625, 102)],
        },
        # Track from ceiling and door tops, where the actor rarely occludes the background.
        "camera": [(0, 0), (767, 0), (767, 183), (410, 151), (0, 121)],
        "crop": (54, 30, 714, 402),
        "fps": 30,
        "perspective": True,
    },
}


def polygon(shape, points):
    pixels = np.zeros(shape, dtype=np.uint8)
    return cv2.fillPoly(pixels, [np.array(points, dtype=np.int32)], 255)


def scene_objects(shot, shape):
    labels = np.zeros(shape, dtype=np.uint8)
    masks = [polygon(shape, points) for points in shot["objects"].values()]
    for index in reversed(range(len(masks))):
        labels[masks[index] > 0] = index + 1
    return labels


def safe_affine(matrix, limit):
    if matrix is None:
        return False
    scale = np.linalg.norm(matrix[:, 0])
    return 0.93 < scale < 1.08 and abs(matrix[1, 0]) < 0.11 and np.max(abs(matrix[:, 2])) < limit


def perspective_motion(source, target, corners):
    matrix, inliers = cv2.findHomography(source, target, cv2.USAC_MAGSAC, 2)
    if matrix is None or inliers.sum() < 12:
        return None
    warped = cv2.perspectiveTransform(corners, matrix)
    if not np.isfinite(warped).all() or np.max(abs(warped - corners)) > 96:
        return None
    return matrix


def stable_frames(frames, plate, camera_mask, perspective=False):
    gray = cv2.cvtColor(plate, cv2.COLOR_BGR2GRAY)
    height, width = gray.shape
    points = cv2.goodFeaturesToTrack(gray, 550, .006, 6, mask=camera_mask)
    matrix = np.eye(2, 3, dtype=np.float32)
    motion = []
    corners = np.array([[[0, 0]], [[width - 1, 0]], [[width - 1, height - 1]], [[0, height - 1]]],
                       dtype=np.float32)
    for frame in frames:
        target = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        guess = cv2.transform(points, matrix)
        moved, found, _ = cv2.calcOpticalFlowPyrLK(
            gray, target, points, guess, winSize=(27, 27), maxLevel=3, flags=cv2.OPTFLOW_USE_INITIAL_FLOW)
        back, valid, _ = cv2.calcOpticalFlowPyrLK(target, gray, moved, None, winSize=(27, 27), maxLevel=3)
        keep = (found.ravel() > 0) & (valid.ravel() > 0) & (np.linalg.norm(back - points, axis=2).ravel() < 1.7)
        projective = None
        if keep.sum() >= 10:
            estimate, inliers = cv2.estimateAffinePartial2D(points[keep], moved[keep], ransacReprojThreshold=2.2)
            if safe_affine(estimate, 96) and inliers.sum() >= 9:
                matrix = estimate
            if perspective:
                projective = perspective_motion(points[keep], moved[keep], corners)
        if perspective:
            if projective is None:
                projective = motion[-1] if motion else np.vstack([matrix, [0, 0, 1]])
            motion.append(projective)
        else:
            motion.append(matrix.copy())
    warp = cv2.warpPerspective if perspective else cv2.warpAffine
    for index, frame in enumerate(frames):
        if perspective:
            # The ceiling and walls are stable references. Smooth their correction across adjacent frames.
            before = motion[max(0, index - 1)]
            after = motion[min(len(motion) - 1, index + 1)]
            matrix = (before + 4 * motion[index] + after) / 6
        else:
            matrix = np.median(motion[max(0, index - 1):index + 2], axis=0)
        yield warp(frame, matrix, (width, height), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
                   borderMode=cv2.BORDER_REFLECT101)
    print(f"Camera corrections, largest translation {np.max(np.abs(np.asarray(motion)[:, :, 2])):.1f} px",
          file=sys.stderr, flush=True)


def crop_stabilized(image, box, interpolation=cv2.INTER_LINEAR):
    if box is None:
        return image
    left, top, right, bottom = box
    height, width = image.shape[:2]
    return cv2.resize(image[top:bottom, left:right], (width, height), interpolation=interpolation)


def align_style(painting, plate):
    """Correct small global framing drift using matches shared by the photograph and painted image."""
    shape = plate.shape
    painting = cv2.resize(painting, (shape[1], shape[0]), interpolation=cv2.INTER_AREA)
    detector = cv2.SIFT_create(nfeatures=1600, contrastThreshold=.02)
    original_keys, original_descriptors = detector.detectAndCompute(plate, None)
    painted_keys, painted_descriptors = detector.detectAndCompute(painting, None)
    if original_descriptors is None or painted_descriptors is None:
        return painting
    matches = cv2.BFMatcher().knnMatch(original_descriptors, painted_descriptors, k=2)
    pairs = [(original_keys[best.queryIdx].pt, painted_keys[best.trainIdx].pt)
             for best, other in matches if best.distance < .79 * other.distance
             and np.linalg.norm(np.subtract(original_keys[best.queryIdx].pt, painted_keys[best.trainIdx].pt)) < 24]
    if len(pairs) < 8:
        return painting
    source, dest = (np.ascontiguousarray(points) for points in np.array(pairs, dtype=np.float32).transpose(1, 0, 2))
    matrix, inliers = cv2.estimateAffinePartial2D(source, dest, ransacReprojThreshold=3)
    if not safe_affine(matrix, 18) or inliers.sum() < 8:
        return painting
    return cv2.warpAffine(painting, matrix, (shape[1], shape[0]),
                          flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REFLECT101)


def reflection_motion(frames, plate, labels, box, output):
    left, top, right, bottom = box
    region = (slice(top, bottom), slice(left, right))
    inside = (labels[region] == 1).astype(np.uint8)
    weight = np.clip(cv2.distanceTransform(inside, cv2.DIST_L2, 5) / 13, 0, 1)
    gray = cv2.cvtColor(plate[region], cv2.COLOR_BGR2GRAY)
    tracker = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    grid_y, grid_x = np.indices(gray.shape, dtype=np.float32)
    size = (round(gray.shape[1] / 2), round(gray.shape[0] / 2))
    history = []
    for frame in frames:
        current = cv2.cvtColor(frame[region], cv2.COLOR_BGR2GRAY)
        flow = tracker.calc(current, gray, None)
        back = tracker.calc(gray, current, None)
        mapped = cv2.remap(back, grid_x + flow[:, :, 0], grid_y + flow[:, :, 1],
                           cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        agreement = np.linalg.norm(flow + mapped, axis=2)
        confidence = cv2.GaussianBlur(np.clip(1 - (agreement - 2) / 12, 0, 1), (0, 0), 2)
        flow = cv2.GaussianBlur(flow, (0, 0), 1.6) * (weight * confidence)[..., None]
        history.append(cv2.resize(flow, size, interpolation=cv2.INTER_AREA))
    with gzip.open(output, "wb", compresslevel=6) as stream:
        for index, flow in enumerate(history):
            before, after = history[max(0, index-1)], history[min(len(history)-1, index+1)]
            filtered = (before + 4 * flow + after) / 6
            stream.write(np.rint(np.clip(filtered / FLOW_RANGE, -1, 1) * 127 + 128).astype(np.uint8).tobytes())


def person_matte(frames, model_path, labels, reflection, output):
    import torch
    torch.set_num_threads(4)
    model = torch.jit.load(str(model_path), map_location="cpu").eval()
    state = [None] * 4
    height, width = labels.shape
    # The mirror itself is the target. Keep its reflected figure out of the foreground holdout.
    mirror = labels == 1 if reflection else None
    with torch.inference_mode(), gzip.open(output, "wb", compresslevel=5) as stream:
        for frame in frames:
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            tensor = torch.from_numpy(rgb).permute(2, 0, 1).unsqueeze(0).float() / 255
            _, alpha, *state = model(tensor, *state, 0.5)
            opacity = alpha[0, 0].numpy().clip(0, 1)
            if mirror is not None:
                opacity[mirror] = 0
            mask = cv2.resize(opacity, (width // 2, height // 2), interpolation=cv2.INTER_AREA)
            stream.write(np.rint(mask * 255).astype(np.uint8).tobytes())


def write_video(frames, source, output, fps):
    height, width = frames[0].shape[:2]
    args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pixel_format", "bgr24",
            "-video_size", f"{width}x{height}", "-framerate", str(fps), "-i", "pipe:0", "-i", str(source),
            "-map", "0:v:0", "-map", "1:a:0?", "-map_metadata", "-1", "-c:v", "libx264", "-crf", "18",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(output)]
    subprocess.run(args, input=np.stack(frames).tobytes(), check=True)


def write_styles(directory, endpoint_dir, plate, media, crop):
    credits = json.loads((ROOT / "styles/adain/styles.json").read_text())
    gallery = {}
    height, width = plate.shape[:2]
    thumb = tuple(round(HALF_STYLE_SIZE * x / max(width, height)) for x in (width, height))
    for style in STYLES:
        still = cv2.imread(str(endpoint_dir / f"{style}.png"))
        if still is None:
            raise ValueError(f"Missing FLUX render for {style}")
        painting = crop_stabilized(align_style(still, plate), crop)
        cv2.imwrite(str(directory / f"{style}.webp"), painting, [cv2.IMWRITE_WEBP_QUALITY, 94])
        preview = np.hstack([cv2.resize(frame, thumb, interpolation=cv2.INTER_AREA)
                             for frame in (crop_stabilized(plate, crop), painting)])
        cv2.imwrite(str(directory / f"{style}-preview.webp"), preview, [cv2.IMWRITE_WEBP_QUALITY, 84])
        label = "Halftone comic" if style == "halftone" else credits[style]["label"]
        gallery[style] = {"label": label, "src": f"{media}/{style}.webp",
                          "preview": f"{media}/{style}-preview.webp", "columns": 2, "rows": 1, "samples": 2}
        if style != "impasto":
            gallery[style]["credit"] = credits[style]["credit"]
    return gallery


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shot", choices=SHOTS)
    parser.add_argument("input", type=Path)
    parser.add_argument("reference_frame", type=Path)
    parser.add_argument("--person-model", type=Path)
    parser.add_argument("--hosted", type=Path, default=ROOT / "portal/hosted")
    parser.add_argument("--tracking-only", action="store_true")
    parser.add_argument("--styles-only", action="store_true")
    args = parser.parse_args()
    if args.tracking_only and args.styles_only:
        parser.error("Choose one partial bake at a time.")
    if not args.styles_only and args.person_model is None:
        parser.error("Tracking requires --person-model pointing to the RVM TorchScript checkpoint.")
    cv2.setNumThreads(4)
    shot = SHOTS[args.shot]
    crop = shot.get("crop")
    fps = shot.get("fps", FPS)
    media = f"media/flux/{args.shot}"
    directory = args.hosted / media
    directory.mkdir(parents=True, exist_ok=True)
    plate = cv2.imread(str(args.reference_frame))
    if plate is None:
        parser.error(f"Unreadable reference frame: {args.reference_frame}")
    height, width = plate.shape[:2]
    names = dict(enumerate(shot["objects"], 1))
    scene = {"id": args.shot, "name": shot["name"], "clip": f"{media}/clip.mp4", "plate": f"{media}/plate.webp",
             "worlds": [], "objects": {"src": f"{media}/objects.png", "names": names},
             "matte": {"src": f"{media}/matte.bin.gz", "w": width//2, "h": height//2, "fps": fps},
             "flux": {}}
    if box := shot.get("flow"):
        left, top, right, bottom = box
        scene["flux"]["flow"] = {"src": f"{media}/flow.bin.gz",
                                 "w": round((right - left) / 2), "h": round((bottom - top) / 2), "fps": fps,
                                 "box": [left / width, top / height, (right - left) / width, (bottom - top) / height],
                                 "scale": [FLOW_RANGE / width, FLOW_RANGE / height]}
    if not args.styles_only:
        command = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(args.input), "-vf",
                   f"fps={fps},scale={width}:{height}", "-pix_fmt", "bgr24", "-f", "rawvideo", "pipe:1"]
        raw = subprocess.check_output(command)
        frames = np.frombuffer(raw, dtype=np.uint8).reshape(-1, height, width, 3)
        labels = scene_objects(shot, (height, width))
        camera_mask = polygon((height, width), shot["camera"])
        if box:
            camera_mask[cv2.dilate((labels == 1).astype(np.uint8), np.ones((15, 15), np.uint8)) > 0] = 0
        stabilized = [crop_stabilized(frame, crop)
                      for frame in stable_frames(frames, plate, camera_mask, shot.get("perspective", False))]
        display_plate = crop_stabilized(plate, crop)
        labels = crop_stabilized(labels, crop, cv2.INTER_NEAREST)
        write_video(stabilized, args.input, directory / "clip.mp4", fps)
        cv2.imwrite(str(directory / "plate.webp"), display_plate, [cv2.IMWRITE_WEBP_QUALITY, 95])
        Image.fromarray(labels).save(directory / "objects.png", optimize=True)
        print(f"{args.shot}: saved {len(stabilized)} stabilized frames and {len(names)} selectable masks",
              file=sys.stderr, flush=True)
        if box:
            reflection_motion(stabilized, display_plate, labels, box, directory / "flow.bin.gz")
        person_matte(stabilized, args.person_model, labels, bool(box), directory / "matte.bin.gz")
        print(f"{args.shot}: baked foreground holdout", file=sys.stderr, flush=True)
    if not args.tracking_only:
        scene["flux"]["styles"] = write_styles(directory, args.reference_frame.parent, plate, media, crop)
        print(json.dumps(scene, indent=2))


if __name__ == "__main__":
    main()
