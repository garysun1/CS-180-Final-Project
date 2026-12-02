// Unit tests for depth.js's post-processing (no browser, no model):  node portal/depth_test.mjs
// (Checked once against scripts/build_portal_artifact.py's far_png on a synthetic map: farness within
// 0.0003, gradient within 1% of its range.)
import { farFromDisparity, percentile, resize } from './depth.js';

let fails = 0;
const check = (ok, what) => { if (!ok) { fails++; console.log('FAIL', what); } else console.log('ok  ', what); };
const close = (a, b, e) => Math.abs(a - b) <= e;

// percentile, as numpy's default (linear)
check(percentile([1, 2, 3, 4], 50) === 2.5 && percentile([5], 98) === 5 && close(percentile([0, 10], 2), 0.2, 1e-6), 'percentile interpolates like numpy');

// resizing a constant keeps it; a ramp stays a ramp
{
  const c = resize(new Float32Array(16).fill(3), 4, 4, 7, 5);
  check(c.every((v) => close(v, 3, 1e-6)), 'resize keeps a constant');
  const ramp = Float32Array.from({ length: 64 }, (_, i) => i % 8);
  const r = resize(ramp, 8, 8, 16, 16);
  let mono = true; for (let y = 0; y < 16; y++) for (let x = 1; x < 16; x++) mono = mono && r[y * 16 + x] >= r[y * 16 + x - 1];
  check(mono, 'resize keeps a ramp increasing');
}

// disparity falling to the right (nearer on the left) -> farness rising to the right, 0 .. 1
{
  const sw = 64, sh = 32, d = Float32Array.from({ length: sw * sh }, (_, i) => 10 - (i % sw) / (sw - 1) * 10);
  const w = 200, h = 100, r = farFromDisparity(d, sw, sh, w, h);
  check(r.w === w && r.h === h && r.f.length === w * h && r.fg.length === 2 * w * h, 'the map is the asked size');
  check(r.f[50 * w] === 0 && r.f[50 * w + w - 1] === 1, 'nearest is 0, farthest is 1 (clipped at p2 / p98)');
  check(r.f.every((v, i) => r.fg[2 * i] === v), 'fg carries the farness');
  // the gradient: a ramp of s per map pixel gives s / 2 per frame pixel (the map is at half size)
  const s = r.f[50 * w + 101] - r.f[50 * w + 100];
  check(close(r.fg[2 * (50 * w + 100) + 1], s / 2, 1e-4), `gradient per frame pixel (${r.fg[2 * (50 * w + 100) + 1].toFixed(5)} vs ${(s / 2).toFixed(5)})`);
  // nothing above the image's own gradient, flat in y
  check(close(r.fg[2 * (10 * w + 100) + 1], r.fg[2 * (90 * w + 100) + 1], 1e-5), 'a gradient only along x is the same on every row');
}

// a flat map: farness 0 everywhere (no division by zero), no gradient
{
  const r = farFromDisparity(new Float32Array(100).fill(1), 10, 10, 8, 6);
  check(r.f.every((v) => v === 0) && r.fg.every((v) => Number.isFinite(v)), 'a flat map is all near, with no NaN');
}

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log('all passed');
