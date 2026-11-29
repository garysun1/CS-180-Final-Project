"""Court split geometry: a line through the base of the net, and which side of it a point is on."""
import numpy as np


def fit_split_line(net_mask):
    """Line through the two ground contact points of the net.

    The net's long axis is found with PCA. At each end of the net, the lowest pixel in the image is
    taken as where that end meets the ground (or the table). This works for a net seen from behind
    the baseline (tennis, badminton) and from the side (table tennis).
    Returns two points (x, y) as floats, or None if the mask is empty.
    """
    ys, xs = np.nonzero(net_mask)
    if len(xs) < 20:
        return None
    pts = np.stack([xs, ys], 1).astype(np.float64)
    c = pts.mean(0)
    _, _, vt = np.linalg.svd(pts - c, full_matrices=False)
    u = vt[0]
    proj = (pts - c) @ u
    lo, hi = np.percentile(proj, [4, 96])
    a = pts[proj <= lo]
    b = pts[proj >= hi]
    pa = a[a[:, 1].argmax()]
    pb = b[b[:, 1].argmax()]
    if pa[0] > pb[0]:
        pa, pb = pb, pa
    return [float(pa[0]), float(pa[1])], [float(pb[0]), float(pb[1])]


def side_of(points, p1, p2):
    """Signed side of each point relative to the directed line p1 -> p2 (cross product sign)."""
    points = np.asarray(points, dtype=np.float64).reshape(-1, 2)
    d = np.array(p2, np.float64) - np.array(p1, np.float64)
    r = points - np.array(p1, np.float64)
    return d[0] * r[:, 1] - d[1] * r[:, 0]


def side_mask(h, w, p1, p2, sign):
    """1.0 where pixels are on the side with the given sign (+1 or -1), else 0.0."""
    yy, xx = np.mgrid[0:h, 0:w]
    d = np.array(p2, np.float64) - np.array(p1, np.float64)
    s = d[0] * (yy - p1[1]) - d[1] * (xx - p1[0])
    return (np.sign(s) == sign).astype(np.float32)


def extend_to_frame(p1, p2, w, h):
    """The two points where the infinite line through p1, p2 leaves the frame."""
    p1 = np.array(p1, np.float64)
    d = np.array(p2, np.float64) - p1
    ts = []
    for axis, limit in ((0, 0), (0, w - 1), (1, 0), (1, h - 1)):
        if abs(d[axis]) > 1e-9:
            t = (limit - p1[axis]) / d[axis]
            q = p1 + t * d
            if -1 <= q[0] <= w and -1 <= q[1] <= h:
                ts.append(t)
    if len(ts) < 2:
        return p1.tolist(), (p1 + d).tolist()
    ts.sort()
    return (p1 + ts[0] * d).tolist(), (p1 + ts[-1] * d).tolist()


def default_home_sign(p1, p2, w, h):
    """Home defaults to the side holding the bottom centre of the frame (the camera's side)."""
    s = side_of([[w / 2, h - 1]], p1, p2)[0]
    if abs(s) < 1e-6:
        s = side_of([[0, h / 2]], p1, p2)[0]
    return 1 if s > 0 else -1


def bisect_surface(mask):
    """Fallback split: across the middle of the playing surface (table or court), perpendicular to its
    long axis. A table seen from the side gives a vertical line through its centre, where the net is."""
    ys, xs = np.nonzero(mask)
    if len(xs) < 50:
        return None
    pts = np.stack([xs, ys], 1).astype(np.float64)
    c = pts.mean(0)
    _, _, vt = np.linalg.svd(pts - c, full_matrices=False)
    v = vt[1]  # minor axis: the direction of the net
    proj = (pts - c) @ v
    lo, hi = np.percentile(proj, [2, 98])
    a, b = c + lo * v, c + hi * v
    if a[1] < b[1]:
        a, b = b, a
    return [float(a[0]), float(a[1])], [float(b[0]), float(b[1])]
