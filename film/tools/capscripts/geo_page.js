// Page side of the geometric-mask shots: draws a shape straight into the editor's paint masks (one canvas per
// world, white where that world shows), then the app renders as usual. A script, not an editor tool.
(() => {
  const PHI = (1 + Math.sqrt(5)) / 2;
  const G = window.__geo = { keys: [] };
  G.masks = () => G.keys.map((k) => window.__pmasks.get(k));
  G.commit = (imgs) => {   // imgs[k]: Uint8ClampedArray RGBA for mask k
    G.masks().forEach((m, k) => { m.ctx.putImageData(new ImageData(imgs[k], m.w, m.h), 0, 0);
      m.empty = false; m.dirty = true; m.box = null; m.ext = [-Infinity, -Infinity, Infinity, Infinity]; });
  };
  G.size = () => { const m = G.masks()[0]; return [m.w, m.h]; };
  // Mandelbrot: inside the set -> world 0; escape bands cycle through `cycle` (-1: filmed)
  G.mandel = ({ cx, cy, s, th, band, cycle, inside = 0, ss = 2, maxit = 160 }) => {
    const [W, H] = G.size(), n = G.keys.length, imgs = G.keys.map(() => new Uint8ClampedArray(W * H * 4));
    const cs = Math.cos(th), sn = Math.sin(th), acc = new Float32Array(n);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      acc.fill(0);
      for (let a = 0; a < ss; a++) for (let b = 0; b < ss; b++) {
        const u = (x + (a + 0.5) / ss - W / 2) / H, v = (y + (b + 0.5) / ss - H / 2) / H;
        const cr = cx + s * (cs * u - sn * v), ci = cy + s * (sn * u + cs * v);
        let zr = 0, zi = 0, i = 0, r2 = 0;
        for (; i < maxit; i++) { const t = zr * zr - zi * zi + cr; zi = 2 * zr * zi + ci; zr = t; r2 = zr * zr + zi * zi; if (r2 > 256) break; }
        let w;
        if (i >= maxit) w = inside;
        else { const nu = i + 1 - Math.log2(Math.log2(r2) / 2); w = cycle[((Math.floor(nu / band) % cycle.length) + cycle.length) % cycle.length]; }
        if (w >= 0) acc[w] += 1;
      }
      const o = (y * W + x) * 4;
      for (let k = 0; k < n; k++) { const g = Math.round(255 * acc[k] / (ss * ss)); const d = imgs[k]; d[o] = d[o + 1] = d[o + 2] = g; d[o + 3] = 255; }
    }
    G.commit(imgs);
  };
  // Penrose P3 (rhombs) by subdividing Robinson triangles; thick -> world tk, thin -> world tn (-1: filmed);
  // the rhomb edges stay filmed, `line` px wide. Centre (px, py) in frame fractions, radius R (px), angle th.
  G.penroseTris = (n) => {
    let tris = [];
    for (let i = 0; i < 10; i++) {
      let B = [Math.cos((2 * i - 1) * Math.PI / 10), Math.sin((2 * i - 1) * Math.PI / 10)];
      let C = [Math.cos((2 * i + 1) * Math.PI / 10), Math.sin((2 * i + 1) * Math.PI / 10)];
      if (i % 2 === 0) [B, C] = [C, B];
      tris.push([0, [0, 0], B, C]);
    }
    const lerp = (P, Q, f) => [P[0] + (Q[0] - P[0]) * f, P[1] + (Q[1] - P[1]) * f];
    for (let k = 0; k < n; k++) {
      const out = [];
      for (const [t, A, B, C] of tris) {
        if (t === 0) { const P = lerp(A, B, 1 / PHI); out.push([0, C, P, B], [1, P, C, A]); }
        else { const Q = lerp(B, A, 1 / PHI), R = lerp(B, C, 1 / PHI); out.push([1, R, C, A], [1, Q, R, B], [0, R, Q, A]); }
      }
      tris = out;
    }
    return tris;
  };
  G.penrose = ({ n, px, py, R, th, tk, tn, line }) => {
    const [W, H] = G.size(), tris = G.penroseTris(n), cs = Math.cos(th), sn = Math.sin(th);
    const X = (P) => [px * W + R * (cs * P[0] - sn * P[1]), py * H + R * (sn * P[0] + cs * P[1])];
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true });
    const imgs = G.keys.map((_, k) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineWidth = 1; g.lineJoin = 'round';
      for (const [t, A, B, C] of tris) {
        const want = t === 0 ? tn : tk; if (want !== k) continue;
        const a = X(A), b = X(B), cc = X(C);
        g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.lineTo(...cc); g.closePath(); g.fill(); g.stroke();
      }
      if (line > 0) {   // rhomb edges (A-B and A-C of each triangle; B-C is the shared diagonal) back to filmed
        g.strokeStyle = '#000'; g.lineWidth = line; g.lineCap = 'round'; g.beginPath();
        for (const [t, A, B, C] of tris) { const a = X(A), b = X(B), cc = X(C); g.moveTo(...b); g.lineTo(...a); g.lineTo(...cc); }
        g.stroke();
      }
      return new Uint8ClampedArray(g.getImageData(0, 0, W, H).data);
    });
    G.commit(imgs);
  };
})();
