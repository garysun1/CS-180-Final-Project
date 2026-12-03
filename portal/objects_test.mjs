// Unit tests for the tracker (no browser):  node portal/objects_test.mjs
import { Tracker, hungarian, blobOf, labelGrid, rle, unrle, GW, iou, Prepared, NOISE } from './objects.js';

let fails = 0;
const check = (ok, what) => { if (!ok) { fails++; console.log('FAIL', what); } else console.log('ok  ', what); };
const GH = 90;

// a filled rectangle of grid cells, [x0, y0, x1, y1) in cells
const rect = (x0, y0, x1, y1) => { const c = []; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) c.push(y * GW + x); return c; };
const blob = (...cs) => blobOf(cs.flat(), GH);

// Hungarian against brute force on small random matrices
{
  let ok = true, seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));
  for (let trial = 0; trial < 200; trial++) {
    const n = 1 + Math.floor(rnd() * 4), m = 1 + Math.floor(rnd() * 4);
    const cost = Array.from({ length: n }, () => Array.from({ length: m }, () => Math.round(rnd() * 100)));
    const got = hungarian(cost);
    const sum = got.reduce((s, j, i) => s + (j >= 0 ? cost[i][j] : 0), 0);
    // brute force: assign min(n, m) pairs
    const k = Math.min(n, m);
    let best = Infinity;
    if (n <= m) for (const p of perms([...Array(m).keys()])) best = Math.min(best, p.slice(0, n).reduce((s, j, i) => s + cost[i][j], 0));
    else for (const p of perms([...Array(n).keys()])) best = Math.min(best, p.slice(0, m).reduce((s, i, j) => s + cost[i][j], 0));
    const used = got.filter((j) => j >= 0);
    if (Math.abs(sum - best) > 1e-9 || used.length !== k || new Set(used).size !== k) { ok = false; console.log(cost, got, sum, best); break; }
  }
  check(ok, 'hungarian matches brute force (200 random matrices)');
}

// one object moving right at constant speed keeps one id
{
  const tr = new Tracker();
  const ids = new Set();
  for (let f = 0; f < 60; f++) {
    const x = 10 + f * 2;
    for (const r of tr.step([blob(rect(x, 40, x + 6, 52))], f / 30, GH)) ids.add(r.id);
  }
  check(ids.size === 1, `a steady walker keeps one id (${ids.size})`);
}

// a fast object (a car: 6 cells a frame, faster than its own width every 2 frames) keeps one id
{
  const tr = new Tracker();
  const ids = new Set();
  for (let f = 0; f < 20; f++) {
    const x = 2 + f * 6;
    for (const r of tr.step([blob(rect(x, 30, x + 10, 36))], f / 30, GH)) ids.add(r.id);
  }
  check(ids.size === 1, `a fast car keeps one id (${ids.size})`);
}

// a short gap (hidden for 8 frames, about 0.27 s) keeps the id; the prediction carries it on
{
  const tr = new Tracker();
  const ids = new Set();
  for (let f = 0; f < 50; f++) {
    const x = 10 + f * 2;
    const bs = f >= 20 && f < 28 ? [] : [blob(rect(x, 40, x + 6, 52))];
    for (const r of tr.step(bs, f / 30, GH)) ids.add(r.id);
  }
  check(ids.size === 1, `coasts through a 0.27 s gap (${ids.size})`);
}

// a long gap (1 s) ends the track
{
  const tr = new Tracker();
  const ids = new Set();
  for (let f = 0; f < 80; f++) {
    const x = 10 + f;
    const bs = f >= 20 && f < 50 ? [] : [blob(rect(x, 40, x + 6, 52))];
    for (const r of tr.step(bs, f / 30, GH)) ids.add(r.id);
  }
  check(ids.size === 2, `a 1 s gap starts a new object (${ids.size})`);
}

// two objects walk toward each other, touch (one blob) for 10 frames, and part: both keep their ids,
// and while merged the blob is split between them
{
  const tr = new Tracker();
  const left = [], right = [];
  let splitSeen = 0;
  for (let f = 0; f < 60; f++) {
    const a = 20 + f, b = 100 - f;                 // left edge of A, right edge of B
    const A = rect(a, 40, a + 8, 56), B = rect(b - 8, 40, b, 56);
    const merged = a + 8 >= b - 8;
    const bs = merged ? [blob(A, B.filter((j) => !A.includes(j)))] : [blob(A), blob(B)];
    const out = tr.step(bs, f / 30, GH);
    if (merged && out.length === 2) splitSeen++;
    for (const r of out) {
      const cx = r.blob.cx * GW;
      if (merged) { if (cx < 60) left.push(r.id); else right.push(r.id); }
      else (cx < 60 ? left : right).push(r.id);
    }
  }
  const before = (arr) => arr[0];
  // after crossing, A (from the left) is on the right: ids follow the objects, not the sides
  check(splitSeen > 0, `a merged blob is split between its two tracks (${splitSeen} frames)`);
  const ids = new Set([...left, ...right]);
  check(ids.size === 2, `two objects that touch keep two ids (${ids.size}: ${[...ids]})`);
  void before;
}

// two objects crossing paths keep their ids (A goes right, B goes left, at different heights)
{
  const tr = new Tracker();
  const traj = new Map();
  for (let f = 0; f < 70; f++) {
    const a = 10 + 2 * f, b = 150 - 2 * f;
    const out = tr.step([blob(rect(a, 30, a + 6, 44)), blob(rect(b - 6, 50, b, 64))], f / 30, GH);
    for (const r of out) { const ys = r.blob.cy < 0.5 ? 'top' : 'bottom'; if (!traj.has(r.id)) traj.set(r.id, new Set()); traj.get(r.id).add(ys); }
  }
  check(traj.size === 2 && [...traj.values()].every((s) => s.size === 1), `crossing paths keep ids (${traj.size})`);
}

// a track that lost its blob (coasting) never takes a share of another object walking into its box
{
  const tr = new Tracker();
  let ghost = 0;
  for (let f = 0; f < 60; f++) {
    const bs = [];
    if (f < 20) bs.push(blob(rect(60, 40, 68, 60)));          // A stands still, then is gone
    const x = 20 + f; bs.push(blob(rect(x, 40, x + 8, 60)));  // B walks through where A stood
    const out = tr.step(bs, f / 30, GH);
    if (f >= 20 && out.length > 1) ghost++;
  }
  check(ghost === 0, `no ghost share (${ghost} frames split)`);
}

// track ids past 65535 are not confused (labels are kept wide until relabelled)
{
  const lab = new Uint32Array(8); lab.fill(70000, 0, 4);
  const back = unrle(rle(lab, Uint32Array), 8, new Uint32Array(8));
  check(back[0] === 70000 && back[5] === 0, 'wide rle keeps big ids');
}

// run-length coding round-trips
{
  const lab = new Uint8Array(GW * GH);
  for (const j of rect(5, 5, 30, 20)) lab[j] = 3;
  for (const j of rect(50, 50, 60, 80)) lab[j] = NOISE;
  const back = unrle(rle(lab), lab.length);
  check(back.every((v, i) => v === lab[i]), 'rle round-trips');
}

// Prepared: blobs per object and per noise patch, frame lookup, objectAt
{
  const lab = new Uint8Array(GW * GH);
  for (const j of rect(10, 10, 20, 30)) lab[j] = 1;
  for (const j of rect(100, 40, 110, 60)) lab[j] = NOISE;
  const objs = [{ id: 7, idx: 1, first: 0, last: 2, best: { t: 1, box: [0, 0, 1, 1] } }];
  const P = new Prepared({ GH, times: Float64Array.from([0, 1 / 30, 2 / 30]), runs: [rle(lab), rle(lab), rle(lab)], objects: objs }, 320, 180);
  const bs = P.blobs(1);
  check(bs.length === 2 && bs.filter((b) => b.obj).length === 1 && bs.find((b) => b.obj).obj.id === 7, 'blobs: one object, one noise patch');
  check(P.frameAt(0) === 0 && P.frameAt(1 / 30) === 1 && P.frameAt(0.05) === 1 && P.frameAt(2 / 30 - 1e-4) === 2 && P.frameAt(10) === 2, 'frameAt');
  check(P.objectAt(0, 15 / GW, 20 / GH)?.id === 7 && P.objectAt(0, 105 / GW, 50 / GH) === null, 'objectAt');
  check(Math.abs(iou([0, 0, 1, 1], [0.5, 0, 1.5, 1]) - 1 / 3) < 1e-9, 'iou');
  void labelGrid;
}

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log('all passed');
