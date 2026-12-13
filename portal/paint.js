// Painting worlds onto the video by hand.
//
// PaintMask: where one world shows. One grey value per frame pixel on an opaque canvas: black (0) is the
// filmed scene, white (1) the world.
// A brush dab is a soft disc, solid out to half its radius and fading to nothing at the edge, so a
// stroke ends in a short ramp. Cut puts its seam at 0.5 on that ramp; Morph uses the ramp itself as the
// band where the world grows in. The eraser paints black.
export class PaintMask {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    this.w = 0; this.h = 0;
    this.dirty = true;                 // changed since the last upload to the GPU
    this.box = null;                   // ... in this rectangle [x0, y0, x1, y1] px (null, while dirty: everywhere)
    this.ext = null;                   // where anything was painted since the last clear (a rectangle; may be generous)
    this.empty = true;                 // nothing painted since the last clear
    // the red channel as bytes (one per pixel), so reading the mask never goes back to the canvas: a canvas
    // read can wait on the graphics card, and the crossings look up thousands of points after each edit.
    // stale: what changed since it was read ('all', a rectangle [x0, y0, x1, y1] px, or null: up to date)
    this.px = null; this.stale = 'all';
  }

  // Match the frame size; a new size starts empty. Returns true when it changed.
  resize(w, h) {
    if (w === this.w && h === this.h) return false;
    this.canvas.width = this.w = w; this.canvas.height = this.h = h;
    this.px = null; this.stale = 'all';
    this.clear();
    return true;
  }

  clear() {
    this.ctx.fillStyle = '#000';
    this.ctx.fillRect(0, 0, this.w, this.h);
    this.dirty = true; this.box = null; this.ext = null; this.empty = true;
    if (this.px) { this.px.fill(0); this.stale = null; }   // (black: no need to read it)
  }
  _changed(b) {                        // (b: the rectangle that changed; null: all of it)
    this.box = !b || (this.dirty && !this.box) ? null : this.dirty ? [Math.min(this.box[0], b[0]), Math.min(this.box[1], b[1]),
      Math.max(this.box[2], b[2]), Math.max(this.box[3], b[3])] : b;
    this.dirty = true;
    const s = this.stale;
    this.stale = !b || s === 'all' ? 'all' : s ? [Math.min(s[0], b[0]), Math.min(s[1], b[1]), Math.max(s[2], b[2]), Math.max(s[3], b[3])] : b.slice();
  }
  // The mask's bytes, one per frame pixel (0 .. 255), read back from the canvas only where it changed.
  bytes() {
    const W = this.w, H = this.h;
    if (!this.px || this.px.length !== W * H) { this.px = new Uint8Array(W * H); this.stale = 'all'; }
    const s = this.stale;
    if (!s || !W || !H) return this.px;
    const x0 = s === 'all' ? 0 : Math.max(0, s[0]), y0 = s === 'all' ? 0 : Math.max(0, s[1]);
    const x1 = s === 'all' ? W : Math.min(W, s[2]), y1 = s === 'all' ? H : Math.min(H, s[3]);
    this.stale = null;
    if (x1 <= x0 || y1 <= y0) return this.px;
    const w = x1 - x0, d = this.ctx.getImageData(x0, y0, w, y1 - y0).data, px = this.px;
    for (let y = y0, j = 0; y < y1; y++) for (let i = y * W + x0, e = i + w; i < e; i++, j += 4) px[i] = d[j];
    return px;
  }

  // One dab at (x, y) in frame fractions, radius r in px.
  // soft: the fraction of the radius that fades (0.5: solid out to half the radius, as always).
  dab(x, y, r, erase = false, soft = 0.5) {
    if (!this.w) return;
    const c = this.ctx, px = x * this.w, py = y * this.h, rgb = erase ? '0,0,0' : '255,255,255';
    const b = [Math.floor(px - r) - 2, Math.floor(py - r) - 2, Math.ceil(px + r) + 2, Math.ceil(py + r) + 2], e = this.ext;
    if (erase && (!e || b[2] < e[0] || b[0] > e[2] || b[3] < e[1] || b[1] > e[3])) return;   // black on black: no change
    if (!erase) this.ext = e ? [Math.min(e[0], b[0]), Math.min(e[1], b[1]), Math.max(e[2], b[2]), Math.max(e[3], b[3])] : b;
    const g = c.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, `rgba(${rgb},1)`); g.addColorStop(1 - soft, `rgba(${rgb},1)`); g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.beginPath(); c.arc(px, py, r, 0, 2 * Math.PI); c.fill();
    this._changed(b);
    if (!erase) this.empty = false;
  }

  // Dabs from (x0, y0) to (x1, y1), a quarter of the radius apart, so a fast drag leaves no gaps.
  stroke(x0, y0, x1, y1, r, erase = false, soft = 0.5) {
    const n = Math.max(1, Math.ceil(Math.hypot((x1 - x0) * this.w, (y1 - y0) * this.h) / (0.25 * r)));
    for (let k = 1; k <= n; k++) this.dab(x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n, r, erase, soft);
  }

  // A whole region at once (Select). `region` holds canvases the size of the frame, its edge anti-aliased:
  // how 'paint' paints it in (white), 'under' clears it for another world (black, so the two blend at the
  // edge), 'erase' takes it back exactly (black, grown past the soft edge).
  fillRegion(region, how = 'paint') {
    if (!this.w) return;
    const c = this.ctx;
    c.save(); c.imageSmoothingEnabled = false;
    c.drawImage(region[how === 'paint' ? 'white' : how === 'under' ? 'under' : 'black'], 0, 0, this.w, this.h);
    c.restore();
    this._changed(null);
    if (how === 'paint') { this.empty = false; this.ext = [-Infinity, -Infinity, Infinity, Infinity]; }
  }

  // The painted value (0 .. 1) at (x, y) in frame fractions: how far a person standing there is in.
  at(x, y) {
    if (!this.w) return 0;
    const px = Math.min(this.w - 1, Math.max(0, Math.floor(x * this.w)));
    const py = Math.min(this.h - 1, Math.max(0, Math.floor(y * this.h)));
    return this.bytes()[py * this.w + px] / 255;
  }

  // A shape (see Painting.shape) filled in, or erased; feather: the width of its soft edge in px.
  // far: the scene's depth map ({w, h, f}), for a depth shape.
  fill(sh, feather, erase = false, far = null) {
    if (!this.w) return;
    const c = this.ctx, W = this.w, H = this.h;
    c.save();
    c.filter = feather > 0.5 ? `blur(${(feather / 2).toFixed(1)}px)` : 'none';
    c.fillStyle = erase ? '#000' : '#fff';
    if (sh.kind === 'depth') c.drawImage(depthCanvas(depthTau(sh, far), W, H, far, erase ? 0 : 255), 0, 0);
    else { c.beginPath(); shapePath(c, sh, W, H); c.fill(); }
    c.restore();
    this._changed(null);
    if (!erase) { this.empty = false; this.ext = [-Infinity, -Infinity, Infinity, Infinity]; }
  }

  // Nothing painted (after an eraser stroke, say).
  isEmpty() {
    const d = this.bytes();
    for (let i = 0; i < d.length; i++) if (d[i]) return false;
    return true;
  }
}

// The outline of a shape in px on a W x H frame (frame fractions in sh). line: everything on one side of
// a line through a and b ('far': the side away from the camera, up the frame); ring: an ellipse lying on
// the ground; lens: an upright circle; fill: the whole frame. r: a fraction of the width.
export const RING_SQUASH = 0.38;
export function shapePath(c, sh, W, H) {
  if (sh.kind === 'fill') { c.rect(-W, -H, 3 * W, 3 * H); return; }
  if (sh.kind === 'ring' || sh.kind === 'lens') {
    const rx = sh.r * W, ry = sh.kind === 'ring' ? rx * RING_SQUASH : rx;
    c.ellipse(sh.c[0] * W, sh.c[1] * H, rx, ry, 0, 0, 2 * Math.PI); return;
  }
  if (sh.kind === 'line') {
    const ax = sh.a[0] * W, ay = sh.a[1] * H, bx = sh.b[0] * W, by = sh.b[1] * H;
    const len = Math.hypot(bx - ax, by - ay) || 1, dx = (bx - ax) / len, dy = (by - ay) / len, far = 4 * (W + H);
    let nx = -dy, ny = dx;                                   // a normal; 'far' turns it up the frame
    if ((ny > 0 || (Math.abs(ny) < 1e-6 && nx > 0)) === (sh.side !== 'near')) { nx = -nx; ny = -ny; }
    const p0 = [ax - dx * far, ay - dy * far], p1 = [bx + dx * far, by + dy * far];
    c.moveTo(...p0); c.lineTo(...p1); c.lineTo(p1[0] + nx * far, p1[1] + ny * far); c.lineTo(p0[0] + nx * far, p0[1] + ny * far);
    c.closePath();
  }
}
// A depth shape's threshold: the farness at the point clicked (at), read from the depth map the mask is
// drawn with, so a map that arrives later (your own video's) redraws it; older shapes keep their tau.
export function depthTau(sh, far) {
  if (!sh.at) return sh.tau;
  const [x, y] = sh.at;
  const v = far ? far.f[Math.min(far.h - 1, Math.max(0, Math.floor(y * far.h))) * far.w + Math.min(far.w - 1, Math.max(0, Math.floor(x * far.w)))] : 1 - y;
  return Math.min(0.98, Math.max(0.02, v));
}

// White where the scene is at least tau far from the camera (depth map far.f, 0 near .. 1 far), else
// black; without a map, higher up the frame counts as farther.
export function depthCanvas(tau, W, H, far, grey) {
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d'), img = x.createImageData(W, H), d = img.data;
  for (let y = 0; y < H; y++) for (let i = 0; i < W; i++) {
    const v = far ? far.f[Math.min(far.h - 1, Math.floor(y / H * far.h)) * far.w + Math.min(far.w - 1, Math.floor(i / W * far.w))] : 1 - y / H;
    const o = 4 * (y * W + i), on = v >= tau;
    d[o] = d[o + 1] = d[o + 2] = grey; d[o + 3] = on ? 255 : 0;
  }
  x.putImageData(img, 0, 0);
  return cv;
}

// Painting: several masks at once, one PaintMask per key, the latest paint on top. A key is a world (the
// kiosk: one mask per world) or a mask of the editor's (a region with its own world and settings).
// A stroke paints its key in and erases the same dabs from every other key, so the masks never
// overlap (a shape, and an object of the empty scene picked with Select, the same, in one go); the eraser erases from all of them. Every stroke is kept (key, radius, points), so undo
// clears the masks and paints the strokes again, all but the last; redo puts it back.
// Each key has a softness (soft(): the fraction of the brush radius that fades, 0.5 by default): its
// edge, and in Morph the band where its world grows in. Changing it repaints the strokes. A hidden key
// is still painted (and still takes its space from the others) but neither drawn nor stood in.
export class Painting {
  constructor() {
    this.masks = new Map();            // key -> PaintMask, in the order first painted
    this.strokes = [];                 // {world: key, r, erase, pts}, {world: key, shape} or {clear: true} or {clear: key}
    this.undone = [];                  // strokes taken back, for redo
    this.cur = null;
    this.softs = new Map();            // key -> softness
    this.hidden = new Set();           // keys not drawn
    this.w = 0; this.h = 0;
    this.far = null;                   // the scene's depth map, for depth shapes (app.js sets it)
    this.objects = null;               // object id -> its region's canvases (app.js objectRegion), for object shapes
  }

  // Match the frame size; a new size (or a new scene: reset) starts with nothing painted and no history.
  resize(w, h) {
    if (w === this.w && h === this.h) return false;
    this.w = w; this.h = h;
    this.reset();
    return true;
  }
  reset() { this.masks.clear(); this.strokes = []; this.undone = []; this.cur = null; }

  // The keys with paint, in the order they were first painted (drawn in that order, later on top);
  // all: hidden ones too.
  worlds(all = false) { return [...this.masks].filter(([k, m]) => !m.empty && (all || !this.hidden.has(k))).map(([k]) => k); }
  mask(k) {
    let m = this.masks.get(k);
    if (!m) { m = new PaintMask(); m.resize(this.w, this.h); this.masks.set(k, m); }
    return m;
  }
  soft(k) { return this.softs.has(k) ? this.softs.get(k) : 0.5; }
  // A key's softness (0.05 .. 0.95); repaints when it changed.
  setSoft(k, v) {
    v = Math.min(0.95, Math.max(0.05, v));
    if (Math.abs(this.soft(k) - v) < 1e-4) return;
    this.softs.set(k, v);
    this._replay();
  }
  // A new depth map: depth shapes clicked by point (depthTau) are redrawn with it.
  setFar(far) {
    this.far = far;
    if (!this.strokes.some((s) => s.shape && s.shape.kind === 'depth' && s.shape.at)) return;
    const cur = this.cur;                // a stroke being drawn goes on (it is among the strokes replayed)
    this._replay();
    this.cur = cur;
  }
  setHidden(k, on) { if (on) this.hidden.add(k); else this.hidden.delete(k); }

  begin(world, r, erase = false) {
    this.cur = { world, r, erase, pts: [] }; this.strokes.push(this.cur); this.undone = [];
  }
  to(x, y) {
    const s = this.cur; if (!s) return;
    const [x0, y0] = s.pts.length ? s.pts[s.pts.length - 1] : [x, y];
    s.pts.push([x, y]);
    this._segment(s, x0, y0, x, y);
  }
  end() {
    if (!this.cur) return;
    this.cur = null;
    for (const m of this.masks.values()) if (!m.empty) m.empty = m.isEmpty();
  }
  _segment(s, x0, y0, x1, y1) {
    const soft = s.erase ? 0.5 : this.soft(s.world);
    if (!s.erase) this.mask(s.world).stroke(x0, y0, x1, y1, s.r, false, soft);
    for (const [k, m] of this.masks) if (!m.empty && (s.erase || k !== s.world)) m.stroke(x0, y0, x1, y1, s.r, true, soft);
  }

  // A shape painted in one go (PaintMask.fill): its key filled in and erased from every other key, like a
  // stroke. The soft edge is the key's softness times a tenth of the frame width.
  shape(world, sh) {
    const s = { world, shape: sh }; this.strokes.push(s); this.undone = []; this.cur = null;
    this._apply(s);
    for (const m of this.masks.values()) if (!m.empty) m.empty = m.isEmpty();
  }
  _shape(s) {
    const sh = s.shape;
    if (sh.kind === 'object') {        // an object of the empty scene: in (and out of the others), or taken back
      const c = this.objects && this.objects(sh.id); if (!c) return;
      if (!sh.erase) this.mask(s.world).fillRegion(c, 'paint');
      for (const [k, m] of this.masks) if (!m.empty && (sh.erase || k !== s.world)) m.fillRegion(c, sh.erase ? 'erase' : 'under');
      return;
    }
    const feather = this.soft(s.world) * 0.1 * this.w;
    this.mask(s.world).fill(s.shape, feather, false, this.far);
    for (const [k, m] of this.masks) if (!m.empty && k !== s.world) m.fill(s.shape, feather, true, this.far);
  }

  // Clear everything, or (key) one mask.
  clear(key) {
    this.strokes.push(key == null ? { clear: true } : { clear: key }); this.undone = [];
    this._apply(this.strokes[this.strokes.length - 1]);
  }
  // Take a key out as if it had never been painted (a deleted mask): what its strokes painted over in the
  // other keys comes back. One step, like a stroke (undo puts it back).
  drop(key) { this.strokes.push({ drop: key }); this.undone = []; this._replay(); }
  _apply(s) {
    if (s.drop != null) { this._replay(); return; }
    if (s.clear === true) { for (const m of this.masks.values()) m.clear(); return; }
    if (s.clear != null) { const m = this.masks.get(s.clear); if (m) m.clear(); return; }
    if (s.shape) { this._shape(s); return; }
    s.pts.forEach(([x, y], i) => { const [x0, y0] = s.pts[Math.max(0, i - 1)]; this._segment(s, x0, y0, x, y); });
  }
  _replay() {
    this.cur = null;
    for (const m of this.masks.values()) m.clear();
    const dropAt = new Map();                       // a key's last drop: its strokes before it are skipped
    this.strokes.forEach((s, i) => { if (s.drop != null) dropAt.set(s.drop, i); });
    const from = this.strokes.findLastIndex((s) => s.clear === true);   // the last Clear all: nothing before it shows
    this.strokes.forEach((s, i) => {
      if (s.drop != null) return;
      const k = s.clear != null && s.clear !== true ? s.clear : s.world;
      const own = !s.erase && !(s.shape && s.shape.erase);   // (erasing acts on every key: it stays, whoever made it)
      if (own && dropAt.get(k) > i) return;
      if (i >= from) { this._apply(s); return; }
      // before that Clear: only make the mask it would have made, so the masks keep their first-painted order
      if (s.clear != null) return;
      const makes = s.shape ? (s.shape.kind !== 'object' || (!s.shape.erase && this.objects && this.objects(s.shape.id)))
        : (!s.erase && s.pts && s.pts.length > 0);
      if (makes) this.mask(s.world);
    });
    for (const m of this.masks.values()) if (!m.empty) m.empty = m.isEmpty();
  }

  // Take back the last stroke (or Clear). Returns false when there is nothing to undo.
  undo() {
    if (!this.strokes.length) return false;
    this.undone.push(this.strokes.pop());
    this._replay();
    return true;
  }
  // Put back the last stroke taken back. Returns false when there is nothing to redo.
  redo() {
    if (!this.undone.length) return false;
    const s = this.undone.pop();
    this.strokes.push(s); this._apply(s);
    for (const m of this.masks.values()) if (!m.empty) m.empty = m.isEmpty();
    return true;
  }

  // The strokes, to save (frame fractions and radii in px), and back.
  save() {
    return this.strokes.map((s) => (s.drop != null ? { drop: s.drop } : s.clear != null ? { clear: s.clear } : s.shape ? { world: s.world, shape: s.shape }
      : { world: s.world, r: s.r, erase: s.erase, pts: s.pts }));
  }
  load(strokes) { this.strokes = strokes.map((s) => ({ ...s })); this.undone = []; this._replay(); }

  // The key painted most at a point, and how much (world -1: none). Hidden keys are not there.
  top(x, y) {
    let world = -1, v = 0;
    for (const [k, m] of this.masks) {
      if (m.empty || this.hidden.has(k)) continue;
      const p = m.at(x, y);
      if (p > v) { v = p; world = k; }
    }
    return { world, v };
  }
}
