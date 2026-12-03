// Builds index.html for HyperFrames from the same plan the Remotion cut C uses
// (../remotion/src/escalation_c.json), so both variants stay in step.
//   node gen.mjs            real assets from ./assets (a link or copy of ../remotion/public)
//   STANDIN=1 node gen.mjs  every version is the plain clip with a CSS filter; no editor recordings needed
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const P = JSON.parse(fs.readFileSync(new URL('../remotion/src/escalation_c.json', import.meta.url)));
const STANDIN = !!process.env.STANDIN;
const FPS = P.fps, W = 1920, H = 1080;
const fr = (n) => n / FPS;                       // frames -> seconds
const r3 = (x) => Math.round(x * 1000) / 1000;
const IN = fr(16), OUT = fr(14);
const FILTERS = { line: 'sepia(.8) saturate(1.6) brightness(1.05)', portal: 'hue-rotate(150deg) saturate(1.5)', depth: 'saturate(.3) brightness(1.5)',
  carried: 'grayscale(1) contrast(1.8)', full_a: 'sepia(.8) saturate(1.6)', full_b: 'hue-rotate(150deg) saturate(1.5)', full_c: 'saturate(.3) brightness(1.5)',
  full_d: 'hue-rotate(250deg) saturate(2) contrast(1.2)', full_e: 'grayscale(1) contrast(1.8)' };
const srcOf = (v) => 'assets/' + (STANDIN ? P.source : (P.versions[v]?.src ?? P.source));
const filterOf = (v) => (STANDIN && FILTERS[v] ? `filter:${FILTERS[v]};` : '');

// ---- timeline: the take in pieces, with the cutaways between them -------------------------------------
const cutaways = [...(P.cutaways ?? [])].sort((a, b) => a.at - b.at);
const cutLen = (c) => IN + r3(((c.ui.to - (c.ui.from ?? 0)) / (c.ui.speed ?? 1))) + OUT;
const parts = []; let film = 0, t = 0;
for (const c of cutaways) {
  if (c.at > t) { parts.push({ kind: 'take', film, from: t, len: c.at - t }); film += c.at - t; t = c.at; }
  parts.push({ kind: 'cut', film, len: cutLen(c), c }); film += cutLen(c);
}
parts.push({ kind: 'take', film, from: t, len: P.take - t }); film += P.take - t;
const takeEnd = film, END = P.end.seconds, TOTAL = r3(takeEnd + END);
// a span of take time -> the pieces of film time where it shows
const toFilm = (a, b) => parts.filter((p) => p.kind === 'take').map((p) => {
  const s = Math.max(a, p.from), e = Math.min(b, p.from + p.len);
  return e - s > 1e-4 ? { film: p.film + (s - p.from), take: s, len: e - s } : null;
}).filter(Boolean);

// ---- the take's cuts ----------------------------------------------------------------------------------
const flick = []; if (P.flicker) { let x = P.flicker.from, i = 0;
  while (x < P.flicker.to - 1e-6) { flick.push({ at: x, version: P.flicker.versions[i++ % P.flicker.versions.length], enter: { type: 'cut' } });
    const k = (x - P.flicker.from) / (P.flicker.to - P.flicker.from); x += P.flicker.every + ((P.flicker.everyEnd ?? P.flicker.every) - P.flicker.every) * k; } }
const cuts = [...P.segments, ...flick].sort((a, b) => a.at - b.at);
const html = [], tl = []; let id = 0, z = 1;
const video = (v, sp, style = '', extra = '') => { const n = `v${id++}`;
  html.push(`<video id="${n}" class="clip take" muted playsinline src="${srcOf(v)}" data-start="${r3(sp.film)}" data-duration="${r3(sp.len)}" data-media-start="${r3(sp.take)}" style="z-index:${z++};${filterOf(v)}${style}"${extra}></video>`); return n; };

cuts.forEach((c, i) => {
  const next = cuts[i + 1];
  const tail = next?.enter && next.enter.type !== 'cut' ? fr(next.enter.frames + 10) : 0;   // stay under an incoming wipe
  const b = Math.min(P.snap, (next ? next.at : P.snap) + tail);
  toFilm(c.at, b).forEach((sp) => {
    const first = Math.abs(sp.take - c.at) < 1e-4, e = c.enter;
    if (!first || !e || e.type === 'cut') { video(c.version, sp); return; }
    const d = fr(e.frames);
    if (e.type === 'fade') { const n = video(c.version, sp, 'opacity:0;'); tl.push(`tl.to("#${n}",{opacity:1,duration:${r3(d)},ease:"none"},${r3(sp.film)});`); }
    else if (e.type === 'iris') { const n = video(c.version, sp, `clip-path:circle(0% at ${e.x * 100}% ${e.y * 100}%);`);
      tl.push(`tl.to("#${n}",{clipPath:"circle(130% at ${e.x * 100}% ${e.y * 100}%)",duration:${r3(d)},ease:"power3.inOut"},${r3(sp.film)});`); }
    else { // wipe: a soft edge that travels; linear wipes follow the train
      const to = (e.to ?? (e.from === 'right' ? 0 : 1)) * 100, from = e.from === 'right' ? 100 : 0, soft = e.linear ? 5 : 0.2;
      const dir = e.from === 'right' ? 'to left' : 'to right';
      const pos = (x) => (e.from === 'right' ? 100 - x : x);                               // distance travelled along `dir`
      const n = video(c.version, sp, `--x:${pos(from) - soft}%;--s:${soft}%;-webkit-mask-image:linear-gradient(${dir},#000 var(--x),transparent calc(var(--x) + var(--s)));mask-image:linear-gradient(${dir},#000 var(--x),transparent calc(var(--x) + var(--s)));`);
      tl.push(`tl.to("#${n}",{"--x":"${pos(to)}%",duration:${r3(d)},ease:"${e.linear ? 'none' : 'power3.inOut'}"},${r3(sp.film)});`);
      tl.push(`tl.set("#${n}",{"--x":"200%"},${r3(sp.film + d + 0.01)});`);                // then show the whole version
      if (!e.linear && e.line !== false) { const h = `h${id++}`;
        html.push(`<div id="${h}" class="clip hair" data-start="${r3(sp.film)}" data-duration="${r3(d + 0.35)}" style="z-index:900;left:${from}%"></div>`);
        tl.push(`tl.to("#${h}",{left:"${to}%",duration:${r3(d)},ease:"power3.inOut"},${r3(sp.film)});tl.to("#${h}",{opacity:0,duration:.3},${r3(sp.film + d)});`); }
    }
  });
});
if (P.mosaic) P.mosaic.strips.forEach((s, i) => toFilm(P.mosaic.at + fr(i * P.mosaic.stagger), P.snap).forEach((sp) => {
  video(s.version, sp, `clip-path:inset(0 ${(1 - s.x1) * 100}% 0 ${s.x0 * 100}%);`);
  if (i) html.push(`<div class="clip seam" data-start="${r3(sp.film)}" data-duration="${r3(sp.len)}" style="z-index:901;left:${s.x0 * 100}%"></div>`);
}));
toFilm(P.snap, P.take).forEach((sp) => video('plain', sp));
html.push(`<div class="clip vignette" data-start="0" data-duration="${r3(takeEnd)}" style="z-index:950"></div>`);

// ---- cutaways: the frame steps back onto a stage screen, the editor does the work, and we step in again ----
fs.mkdirSync(new URL('./frames/', import.meta.url), { recursive: true });
const activeAt = (at) => [...cuts].filter((c) => c.at < at - 1e-4).pop()?.version ?? 'plain';
cutaways.forEach((c, i) => {
  const T = parts.find((p) => p.c === c).film, L = cutLen(c), r = c.rect, rate = (c.ui.to - (c.ui.from ?? 0)) / L;
  const still = `frames/cut_${i}.jpg`;
  try { execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', String(Math.max(0, c.at - fr(1))), '-i', srcOf(activeAt(c.at)), '-frames:v', '1', '-q:v', '2', still], { cwd: new URL('.', import.meta.url) }); }
  catch (e) { console.error('could not extract', still, String(e).slice(0, 200)); }
  const s0 = 1 / r.w, x0 = -r.x * W * s0, y0 = -r.y * H * s0;                            // pose in which the canvas fills the frame
  const pose0 = `x:${r3(x0)},y:${r3(y0)},scale:${r3(s0)},rotationY:0,rotationX:0`;
  const pose1 = `x:${i % 2 ? 150 : 610},y:170,scale:0.62,rotationY:${i % 2 ? 13 : -13},rotationX:3`;
  const k = `c${i}`;
  html.push(`<div id="${k}" class="clip stage" data-start="${r3(T)}" data-duration="${r3(L)}" style="z-index:${1000 + i}">
  <div class="floor"></div>
  <div class="label ${i % 2 ? 'right' : 'left'}"><div id="${k}n" class="num">${String(i + 1).padStart(2, '0')}</div><div id="${k}t" class="tool">${c.label ?? ''}</div></div>
  <div id="${k}s" class="screen">
    ${STANDIN && !process.env.STANDIN_UI ? `<div class="uistand"><div class="canvas" style="left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%"></div></div>`
      : `<video class="clip ui" muted playsinline src="assets/${STANDIN ? P.source : c.ui.src}" data-start="${r3(T)}" data-duration="${r3(L)}" data-media-start="${r3(c.ui.from ?? 0)}" data-playback-rate="${r3(rate)}"></video>`}
    <img id="${k}f" class="frozen" src="${still}" style="left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%;${STANDIN ? filterOf(activeAt(c.at)) : ''}">
    <div id="${k}c" class="cursor"><div id="${k}r" class="ring"></div><svg width="30" height="30" viewBox="0 0 24 24"><path d="M4 2 L4 19 L8.5 14.8 L11.6 21.5 L14.3 20.3 L11.3 13.8 L17.5 13.8 Z" fill="#fff" stroke="#111" stroke-width="1.2" stroke-linejoin="round"/></svg></div>
  </div></div>`);
  tl.push(`tl.fromTo("#${k}s",{${pose0},boxShadow:"0 0 0 rgba(0,0,0,0)"},{${pose1},boxShadow:"0 60px 140px rgba(0,0,0,.7)",duration:${r3(IN + 0.5)},ease:"power3.inOut"},${r3(T)});`);
  tl.push(`tl.to("#${k}s",{${pose0},boxShadow:"0 0 0 rgba(0,0,0,0)",duration:${r3(OUT + 0.45)},ease:"power3.inOut"},${r3(T + L - OUT - 0.45)});`);
  tl.push(`tl.to("#${k}f",{opacity:0,duration:.125,ease:"none"},${r3(T + IN - 0.1)});`);
  tl.push(`tl.fromTo("#${k}n",{opacity:0,y:30},{opacity:1,y:0,duration:.45,ease:"power3.out"},${r3(T + IN + 0.1)});tl.fromTo("#${k}t",{opacity:0,y:50},{opacity:1,y:0,duration:.55,ease:"power3.out"},${r3(T + IN + 0.18)});`);
  tl.push(`tl.to(["#${k}n","#${k}t"],{opacity:0,y:-24,duration:.3,ease:"power2.in"},${r3(T + L - OUT - 0.75)});`);
  const pts = (c.ui.clicks ?? []).map((p) => ({ ...p, f: T + (p.t - (c.ui.from ?? 0)) / rate })).filter((p) => p.f >= T && p.f <= T + L);
  if (pts.length) { tl.push(`tl.set("#${k}c",{left:"${pts[0].x * 100}%",top:"${pts[0].y * 100}%",opacity:1},${r3(pts[0].f)});`);
    pts.slice(1).forEach((p, j) => { const a = pts[j]; if (p.f - a.f > 1e-3) tl.push(`tl.to("#${k}c",{left:"${r3(p.x * 100)}%",top:"${r3(p.y * 100)}%",duration:${r3(p.f - a.f)},ease:"power2.inOut"},${r3(a.f)});`); });
    pts.filter((p) => p.click).forEach((p) => tl.push(`tl.fromTo("#${k}r",{opacity:.8,scale:.6},{opacity:0,scale:1.5,duration:.35,ease:"power2.out"},${r3(p.f)});`));
    tl.push(`tl.to("#${k}c",{opacity:0,duration:.2},${r3(T + L - OUT - 0.3)});`); }
});

// ---- end card -------------------------------------------------------------------------------------------
html.push(`<div id="end" class="clip end" data-start="${r3(takeEnd)}" data-duration="${r3(END)}" style="z-index:2000">
  <div id="endline" class="endline"></div><div id="endtext" class="endtext"><div class="t">${P.end.title}</div><div class="u">${P.end.url}</div><div class="n">${P.end.team}</div></div></div>`);
tl.push(`tl.fromTo("#endline",{height:"0%"},{height:"100%",duration:.9,ease:"power3.inOut"},${r3(takeEnd + 0.1)});`);
tl.push(`tl.fromTo("#endtext",{opacity:0},{opacity:1,duration:.6,ease:"none"},${r3(takeEnd + 0.45)});tl.to("#end",{opacity:0,duration:.55,ease:"none"},${r3(TOTAL - 0.6)});`);
if (P.music && !STANDIN) html.push(`<audio id="music" src="assets/${P.music.src}" data-start="0" data-duration="${TOTAL}" data-media-start="${P.music.from ?? 0}" data-volume="${P.music.volume ?? 0.9}" data-fade-out="2.5"></audio>`);

const page = `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=${W}, height=${H}">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@300;500;600&display=block">
<script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
<style>
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:#000;font-family:Inter,"Helvetica Neue",Arial,sans-serif}
#root{position:relative;width:${W}px;height:${H}px;overflow:hidden;background:#000}
.clip{position:absolute;left:0;top:0;width:100%;height:100%}
video.take{object-fit:cover}
.hair{width:2px;margin-left:-1px;background:#fff;box-shadow:0 0 16px 1px rgba(255,255,255,.8)}
.seam{width:1px;background:rgba(255,255,255,.85)}
.vignette{background:radial-gradient(ellipse at 50% 48%,rgba(0,0,0,0) 55%,rgba(0,0,0,.38) 100%);pointer-events:none}
.stage{background:radial-gradient(ellipse 70% 60% at 50% 42%,#26262a 0%,#141416 55%,#070708 100%);perspective:2400px;overflow:hidden}
.floor{position:absolute;left:0;right:0;top:79%;height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.22) 30%,rgba(255,255,255,.22) 70%,transparent)}
.screen{position:absolute;left:0;top:0;width:${W}px;height:${H}px;transform-origin:0 0;overflow:hidden;background:#2b2b2b;border-radius:6px;
  -webkit-box-reflect:below 10px linear-gradient(transparent 78%,rgba(255,255,255,.10))}
.screen video.ui{object-fit:cover}
.uistand{position:absolute;inset:0;background:#2b2b2b}.uistand:before{content:"";position:absolute;left:0;right:0;top:0;height:6%;background:#353535}
.uistand:after{content:"";position:absolute;right:0;top:6%;bottom:0;width:15%;background:#353535}.uistand .canvas{position:absolute;background:#111}
.frozen{position:absolute;object-fit:cover}
.cursor{position:absolute;left:50%;top:50%;opacity:0;width:0;height:0}.cursor svg{position:absolute;left:-3px;top:-2px;filter:drop-shadow(0 2px 5px rgba(0,0,0,.55))}
.ring{position:absolute;left:-24px;top:-24px;width:48px;height:48px;border-radius:24px;border:2px solid #fff;opacity:0}
.label{position:absolute;top:36%;color:#f2f2f2}.label.left{left:110px}.label.right{right:110px;text-align:right}
.num{font-weight:300;font-size:30px;letter-spacing:6px;color:#8e8e8e;opacity:0}.tool{font-weight:600;font-size:124px;letter-spacing:-3px;line-height:1.05;margin-top:10px;opacity:0;max-width:520px}
.end{background:#000;display:flex;align-items:center;justify-content:center}
.endline{position:absolute;left:50%;top:0;width:2px;margin-left:-1px;background:#fff;opacity:.9}
.endtext{position:relative;text-align:center;color:#f2f2f2;opacity:0}.endtext div{background:#000}
.endtext .t{font-weight:600;font-size:108px;letter-spacing:-2px;padding:4px 40px}.endtext .u{font-weight:500;font-size:32px;padding:10px 24px;display:inline-block;margin-top:8px}
.endtext .n{font-weight:300;font-size:24px;letter-spacing:1px;color:#e4e4e4;padding:8px 24px;margin-top:10px}
</style></head>
<body><div id="root" data-composition-id="main" data-start="0" data-duration="${TOTAL}" data-width="${W}" data-height="${H}">
${html.join('\n')}
</div>
<script>
window.__timelines = window.__timelines || {};
const tl = gsap.timeline({ paused: true });
${tl.join('\n')}
tl.set({}, {}, ${TOTAL});
window.__timelines["main"] = tl;
tl.seek(0);
</script></body></html>`;
fs.writeFileSync(new URL('./index.html', import.meta.url), page);
console.log(`index.html: ${TOTAL}s, ${id} clips, ${cutaways.length} cutaways${STANDIN ? ' (stand-in)' : ''}`);
