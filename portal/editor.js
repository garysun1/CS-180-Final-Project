// The canvas editor: the hosted page's interface (artifact/page.html), around app.js's engine.
//
// The picture is a fixed canvas. Tools are icons in the top bar after the scene picker (Select, Paint,
// Eraser; name and key on hover); the panel on the right follows the tool. Select is about what is already painted: the list of masks (hover one to see it on
// the picture, click to open its settings as a dropdown under its row). Brush is about what to paint: its own
// settings, then the worlds to pick from (or the mask it paints into). Eraser shows only its own settings.
// The timeline plays and
// scrubs the clip. A mask is a region with its own world and transition (Cut or Morph,
// and in Morph its edge width); app.js paints each mask under its own key (paint.js).
//
// Tools are modular: each declares its settings (TOOLS below) and the panel draws them. A new tool adds an
// entry and its pointer behaviour; nothing else in the layout changes.
//
// Select also lists the objects found in the clip (objects.js, app.js prepareObjects): each one crosses into
// the world it stands in (the default), stays real, or carries its own world. Hover or click one on the
// picture or in the list; the selected one's time on screen shows on the timeline.
//
// Undo covers every edit: strokes, changes to the masks (new, delete, clear, world, transition,
// edge, hide, rename) and to the objects (behaviour, world, rename). Each scene's masks are kept in this browser (localStorage) and come back on
// reload; your own video's are kept only while the tab is open.

const TOOLS = [
  { id: 'select', name: 'Select', key: 'V', select: true, hint: 'Click a mask or object to select it.', settings: [],
    icon: 'M5 3l6 17 2.5-7.5L21 10z' },
  { id: 'brush', name: 'Paint', key: 'B', erase: false, hint: 'a brush or a shape',
    settings: [{ id: 'shape', label: 'Shape' }, { id: 'size', label: 'Size', min: 4, max: 120, shape: 'brush' },
               { id: 'side', label: 'World side', shape: 'line' }],
    icon: 'M18.4 2.6a2 2 0 0 1 2.9 2.9L12 14.8l-2.9-2.9zM9.1 11.9c-2.4 0-4.1 1.7-4.1 4.1 0 1.6-.8 2.9-2 3.5 1 .9 2.5 1.5 4 1.5 3 0 6-2 6-5.2' },
  { id: 'eraser', name: 'Eraser', key: 'E', erase: true, hint: 'drag to erase',
    settings: [{ id: 'size', label: 'Size', min: 4, max: 120 }],
    icon: 'M20 20H9l-5-5a2 2 0 0 1 0-2.8L13.2 3a2 2 0 0 1 2.8 0l4.9 4.9a2 2 0 0 1 0 2.8L11 20.5M7.5 10.5l6 6' },
];
// Paint's shapes: the brush, or a shape the kiosk's rules made, painted into the mask in one go (paint.js)
const SHAPES = [
  { id: 'brush', name: 'Brush', hint: 'Drag to paint.',
    icon: 'M18.4 2.6a2 2 0 0 1 2.9 2.9L12 14.8l-2.9-2.9zM9.1 11.9c-2.4 0-4.1 1.7-4.1 4.1 0 1.6-.8 2.9-2 3.5 1 .9 2.5 1.5 4 1.5 3 0 6-2 6-5.2' },
  { id: 'line', name: 'Line', hint: 'Drag across the picture.',
    icon: 'M4 20L20 4' },
  { id: 'ring', name: 'Portal', hint: 'Drag out a ring on the ground.',
    icon: 'M3 15a9 4 0 1 0 18 0a9 4 0 1 0-18 0' },
  { id: 'lens', name: 'Lens', hint: 'Drag out a circle.',
    icon: 'M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0' },
  { id: 'depth', name: 'Depth', hint: 'Click where the world should start.',
    icon: 'M3 20h18M6 16h12M9 12h6M11 8h2' },
  { id: 'fill', name: 'Fill frame', hint: 'Click to fill the frame.', icon: 'M4 4h16v16H4z' },
];
const GROUPS = { generated: 'AI-generated', yours: 'Your images', filter: 'Filter (no AI)' };
// Your own pictures as worlds (app.js takeFile): off for now; true brings back the gallery tile and image drops.
const YOUR_IMAGES = false;
const SWATCH = ['#dce5ee', '#3b5bdb', '#c2255c', '#1f2a44', '#a8814a', '#d9480f', '#0b7285', '#f59f00', '#2b8a3e', '#7048e8'];
const EDGE = { min: 0.1, max: 0.9 };                 // a mask's softness (paint.js): the fraction of the brush that fades

import { shapePath, depthCanvas, depthTau } from './paint.js';
import { GW } from './objects.js';
import { masksKey, recent } from './uploads.js';

export function createEditor(app) {
  const { S, painting } = app;
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, kids = []) => {
    const e = Object.assign(document.createElement(tag), props);
    for (const k of [].concat(kids)) if (k != null) e.append(k);
    return e;
  };
  const svg = (d, size = 18) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size);
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d); p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '1.7'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round');
    s.append(p);
    return s;
  };

  let tool = 'select', nextId = 1, renaming = null, plateThumb = null;
  let shape = 'brush', lineSide = 'far', draft = null;   // Paint's shape, the side a line fills, a shape being drawn
  const hist = [], redos = [];                       // {kind: 'paint'} | {kind: 'masks', before, after, strokes}

  // ---------------------------------------------------------------- masks
  const region = () => app.regionOf(S.region);
  const snapshot = () => S.regions.map((r) => ({ ...r }));
  // a world's colour for swatches: the mean of its image (a filter: a fixed one)
  const colours = new Map();
  function colourOf(i) {
    const w = S.worlds[i]; if (!w) return '#777';
    if (colours.has(w)) return colours.get(w);
    let c = SWATCH[i % SWATCH.length];
    if (w.img && S.plateData) {
      // where the world differs most from the empty scene: its own colour, not the scene's
      try {
        const W = 48, H = 36, read = (src) => {
          const cv = el('canvas', { width: W, height: H }), x = cv.getContext('2d', { willReadFrequently: true });
          x.drawImage(src, 0, 0, W, H); return x.getImageData(0, 0, W, H).data;
        };
        const pc = el('canvas', { width: S.plateData.width, height: S.plateData.height });
        pc.getContext('2d').putImageData(S.plateData, 0, 0);
        const d = read(w.img), q = read(pc);
        let r = 0, g = 0, b = 0, n = 0;
        for (let k = 0; k < d.length; k += 4) {
          const e = Math.abs(d[k] - q[k]) + Math.abs(d[k + 1] - q[k + 1]) + Math.abs(d[k + 2] - q[k + 2]), wt = e * e;
          r += wt * d[k]; g += wt * d[k + 1]; b += wt * d[k + 2]; n += wt;
        }
        const v = (a) => Math.round(a / n).toString(16).padStart(2, '0');
        if (n > 0) c = `#${v(r)}${v(g)}${v(b)}`;
      } catch { /* keep the fixed colour */ }
    }
    colours.set(w, c);
    return c;
  }
  function syncPainting() {
    for (const r of S.regions) { painting.setSoft(r.id, r.soft); painting.setHidden(r.id, r.hidden); }
  }
  function applyRegions(list) {
    S.regions = list.map((r) => ({ ...r }));
    if (!app.regionOf(S.region)) S.region = null;
    syncPainting();
  }
  // Change the masks as one undoable step; strokes: how many paint strokes fn adds (a Clear)
  function edit(fn, strokes = 0) {
    const before = snapshot();
    fn();
    syncPainting();
    hist.push({ kind: 'masks', before, after: snapshot(), strokes }); redos.length = 0;
    changed();
  }
  function newRegion(world = defaultWorld()) {
    const n = nextId++;
    const r = { id: `m${n}`, name: `Mask ${n}`, world, grow: S.seam !== 'cut', soft: 0.5, hidden: false, fresh: true };
    S.regions.push(r); S.region = r.id;
    return r;
  }
  // the style for a new mask: the next one no other mask uses, starting from the scene's own
  function defaultWorld() {
    const order = app.visualOrder(), used = new Set(S.regions.map((r) => r.world));
    const from = Math.max(0, order.indexOf(S.world));
    for (let k = 0; k < order.length; k++) { const i = order[(from + k) % order.length]; if (!used.has(i)) return i; }
    return S.world;
  }
  function addMask() { startMask(defaultWorld()); }
  // a new mask in style i, selected, with the Brush on: what picking a style in the default view does
  function startMask(i) { dropFresh(); edit(() => newRegion(i)); app.setWorld(i, true); toolSet('brush'); }
  // a mask made but never painted goes away once it is no longer selected
  function dropFresh(keep = null) {
    const r = region();
    if (r && r.fresh && r.id !== keep) {
      S.regions = S.regions.filter((x) => x !== r); S.region = null;
      if (r.id === `m${nextId - 1}`) nextId--;                 // its number is free again
    }
  }
  function deselect() { dropFresh(); S.region = null; S.object = null; changed(false); }
  function deleteMask(id) {
    const r = app.regionOf(id); if (!r) return;
    edit(() => { app.clearPaint(id); S.regions = S.regions.filter((x) => x.id !== id); if (S.region === id) S.region = null; }, 1);
    app.toast(`Deleted ${r.name}`);
  }
  function clearMask(id) { edit(() => app.clearPaint(id), 1); }
  function setRegion(patch) { const r = region(); if (r) edit(() => Object.assign(r, patch)); }
  function selectMask(id) { dropFresh(id); S.object = null; S.region = id; const r = region(); if (r) app.setWorld(r.world, true); changed(false); }

  // ---------------------------------------------------------------- history
  function undo() {
    const e = hist.pop();
    if (!e) { app.toast('Nothing to undo', 1000); return; }
    if (e.kind === 'paint') app.undoPaint();
    else if (e.kind === 'objs') S.objSet = new Map(e.before);
    else { for (let k = 0; k < e.strokes; k++) app.undoPaint(); applyRegions(e.before); }
    redos.push(e); changed();
  }
  function redo() {
    const e = redos.pop();
    if (!e) { app.toast('Nothing to redo', 1000); return; }
    if (e.kind === 'paint') app.redoPaint();
    else if (e.kind === 'objs') S.objSet = new Map(e.after);
    else { for (let k = 0; k < e.strokes; k++) app.redoPaint(); applyRegions(e.after); }
    hist.push(e); changed();
  }

  // ---------------------------------------------------------------- saving (per scene, in this browser)
  // a world by name and kind: a generated Winter and the Winter filter share a name
  const worldId = (i) => S.worlds[i] && `${S.worlds[i].kind}:${S.worlds[i].name}`;
  let saveTimer = null, saveState = 'saved', pendingSave = null;
  const storeKey = () => {
    if (S.upload) return masksKey(S.upload.id);
    const sc = S.scenes[S.scene]; return sc ? `cross-the-line:masks:${sc.id || sc.name}` : null;
  };
  function scheduleSave() {
    if (!storeKey()) { saveState = 'tab'; return; }
    saveState = 'saving';
    clearTimeout(saveTimer);
    // the key and the masks as they are now: a scene or video opened before the write keeps its own
    const key = storeKey();
    if (pendingSave && pendingSave.key !== key) pendingSave.write();     // another scene's save still waiting
    let data = null;
    try {
      data = JSON.stringify({
          v: 1, next: nextId, sel: S.region, strokes: painting.save(),
          regions: S.regions.filter((r) => !r.fresh).map((r) => ({ ...r, worldName: worldId(r.world) })),
          // object settings, by id; they come back only on the same objects (objSig)
          objSig: S.objs ? objSig(S.objs) : pendingObjs && pendingObjs.sig,
          // (until the objects are found again, the settings waiting for them)
          objects: (S.objs || !pendingObjs ? [...S.objSet].map(([id, o]) => ({ ...o, id })) : pendingObjs.list)
            .map((o) => ({ ...o, worldName: o.world != null && o.world >= 0 ? worldId(o.world) : null })),
      });
    } catch (e) { app.log(`save: ${e.message || e}`); }
    const write = () => {
      pendingSave = null;
      try {
        if (data == null) throw new Error('nothing to save');
        localStorage.setItem(key, data);
        if (key === storeKey()) saveState = 'saved';
      } catch (e) { app.log(`save: ${e.message || e}`); if (key === storeKey()) saveState = 'failed'; }
      renderStatus();
    };
    pendingSave = { key, write };
    saveTimer = setTimeout(write, 400);
  }
  function restore() {
    const k = storeKey(); if (!k) return false;
    let d = null;
    try { d = JSON.parse(localStorage.getItem(k) || 'null'); } catch { d = null; }
    if (!d || d.v !== 1 || !Array.isArray(d.regions)) return false;
    const byName = (n) => S.worlds.findIndex((w, i) => worldId(i) === n);
    if (Array.isArray(d.objects) && d.objects.length) {
      pendingObjs = { sig: d.objSig, list: d.objects.map(({ worldName, ...o }) => ({ ...o, world: worldName ? byName(worldName) : undefined }))
        .filter((o) => o.mode !== 'world' || o.world >= 0) };
    }
    const regions = d.regions.map((r) => ({ ...r, world: byName(r.worldName) })).filter((r) => r.world >= 0)
      .map(({ worldName, ...r }) => r);
    if (!regions.length) return false;
    nextId = d.next || regions.length + 1;
    S.regions = regions; S.region = null;
    syncPainting();
    try { painting.load((d.strokes || []).filter((s) => s.clear != null || app.regionOf(s.world) || s.erase)); }
    catch (e) { app.log(`restore: ${e.message || e}`); }
    return true;
  }

  // ---------------------------------------------------------------- the hooks app.js calls
  function sceneLoaded() {
    hist.length = 0; redos.length = 0; nextId = 1;
    app.ensurePainting();
    S.regions = []; S.region = null;
    S.objSet = new Map(); S.object = null; hoverObj = null; pendingObjs = null; objRenaming = null; renameText = null;
    restore();
    syncPainting();
    toolSet('select');
    saveState = storeKey() ? 'saved' : 'tab';
    const sc = S.scenes[S.scene];
    // the Worlds subtitle already says how to start, so the toast only reports masks that came back
    if (painting.worlds().length) app.toast('Masks restored', 3000);
    else app.toast('', 0);                          // clears the loading toast
    buildRuler();
    changed(false);
  }
  // a stroke is about to start: it needs a mask to paint into
  function ensureRegion() {
    if (region()) return;
    const before = snapshot(); newRegion(); syncPainting();
    hist.push({ kind: 'masks', before, after: snapshot(), strokes: 0 });
  }
  function stroked() { const r = region(); if (r) delete r.fresh; hist.push({ kind: 'paint' }); redos.length = 0; scheduleSave(); }
  // a style picked (the gallery, a number key, an image just added): the selected mask takes it, or a new mask starts
  function useWorld(i) { if (!region()) { startMask(i); return; } setRegion({ world: i }); app.setWorld(i, true); }
  function changed(save = true) { if (save) scheduleSave(); app.changed(); }

  // ---------------------------------------------------------------- tools
  function toolSet(id) {
    const t = TOOLS.find((x) => x.id === id);
    tool = id; S.brush.erase = !!t.erase;
    if (!t.select) { hovered = null; hoverObj = null; }
    app.canvas.style.cursor = t.select ? 'default' : 'crosshair';
    render(); outline();
  }
  // Select: a click on the picture selects the mask showing there (the strongest one under the pointer)
  function pick(x, y) {
    const o = objectAt(x, y);                     // an object is in front of the mask it stands in
    if (o) { if (o.id !== S.object) selectObject(o.id); return; }
    const { world: k } = painting.top(x, y);
    if (k !== -1 && app.regionOf(k)) { if (k !== S.region) selectMask(k); }
    else if (S.region || S.object != null) deselect();
    else if (!painting.worlds().length) app.toast('Nothing painted yet', 2000);
  }
  // Select: the mask under the pointer (or under a hovered row in the list) is outlined on the picture
  let hovered = null;
  function hover(x, y) {
    const o = objectAt(x, y);
    setHoverObj(o ? o.id : null);
    if (o) { setHover(null); return; }
    const { world: k } = painting.top(x, y);
    setHover(k !== -1 && app.regionOf(k) ? k : null);
  }
  function setHover(k) {
    if (k === hovered) return;
    hovered = k; outline();
    for (const row of document.querySelectorAll('#mask-list .row')) row.classList.toggle('hot', row.dataset.id === k);
  }
  // the selected (or hovered) mask's edge, dashed, over the picture while Select is on
  let edge = null, edgeFor = '';
  function outline() {
    const cv = app.canvas, stage = cv.parentElement;
    const k = hovered && app.regionOf(hovered) ? hovered : S.region, m = k && painting.masks.get(k);
    const show = tool === 'select' && m && !m.empty && !painting.hidden.has(k);
    if (!edge) { edge = el('canvas', { className: 'overlay' }); edge.style.zIndex = 1; stage.append(edge); }
    edge.hidden = !show;
    if (!show) return;
    const key = `${k}:${hist.length}:${redos.length}:${m.w}x${m.h}`;
    if (key !== edgeFor) {
      edgeFor = key;
      const W = m.w, H = m.h, d = m.ctx.getImageData(0, 0, W, H).data, inside = (x, y) => d[4 * (y * W + x)] > 96;
      edge.width = W; edge.height = H;
      const g = edge.getContext('2d'), img = g.createImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (!inside(x, y)) continue;
        if (x > 0 && y > 0 && x < W - 1 && y < H - 1 && inside(x - 1, y) && inside(x + 1, y) && inside(x, y - 1) && inside(x, y + 1)) continue;
        const i = 4 * (y * W + x), c = ((x + y) >> 2) & 1 ? 255 : 0;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = c; img.data[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
    }
    const st = stage.getBoundingClientRect(), r = cv.getBoundingClientRect();
    Object.assign(edge.style, { left: `${r.left - st.left}px`, top: `${r.top - st.top}px`, width: `${r.width}px`, height: `${r.height}px`,
      transform: S.mirror ? 'scaleX(-1)' : '' });
  }
  // ---------------------------------------------------------------- Paint's shapes
  const shaping = () => tool === 'brush' && shape !== 'brush';
  // the shape the press so far makes (frame fractions), or null while it is too small to be one
  function shapeOf(d) {
    const W = app.canvas.width, H = app.canvas.height, [x0, y0] = d.a, [x1, y1] = d.b, dx = (x1 - x0) * W, dy = (y1 - y0) * H;
    if (shape === 'fill') return { kind: 'fill' };
    if (shape === 'depth') return { kind: 'depth', at: [x1, y1], tau: depthTau({ at: [x1, y1] }, S.far) };
    if (shape === 'line') return Math.hypot(dx, dy) < 12 ? null : { kind: 'line', a: d.a, b: d.b, side: lineSide };
    const r = (shape === 'ring' ? Math.max(Math.abs(dx), Math.abs(dy) / 0.38) : Math.hypot(dx, dy)) / W;
    return r < 0.02 ? null : { kind: shape, c: d.a, r };
  }
  function shapeStart(x, y) { draft = { a: [x, y], b: [x, y] }; preview(); }
  function shapeMove(x, y) { if (draft) { draft.b = [x, y]; preview(); } }
  function shapeEnd(cancelled) {
    const d = draft; draft = null; preview();
    if (!d || cancelled) return;
    const sh = shapeOf(d);
    if (!sh) { app.toast('Drag farther', 1500); return; }
    app.paintShape(sh);
  }
  // the shape being drawn, over the picture: the world's side tinted, its edge dashed
  let ghost = null;
  function preview() {
    const cv = app.canvas, stage = cv.parentElement;
    if (!ghost) { ghost = el('canvas', { className: 'overlay' }); ghost.style.zIndex = 2; stage.append(ghost); }
    const sh = draft && shapeOf(draft);
    ghost.hidden = !sh;
    if (!sh) return;
    const W = cv.width, H = cv.height;
    if (ghost.width !== W || ghost.height !== H) { ghost.width = W; ghost.height = H; }
    const g = ghost.getContext('2d');
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,.32)'; g.strokeStyle = '#fff'; g.lineWidth = 2; g.setLineDash([7, 5]);
    if (sh.kind === 'depth') {
      g.drawImage(depthCanvas(sh.tau, W, H, S.far, 255), 0, 0);
      g.globalCompositeOperation = 'source-in'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over';
    } else {
      g.beginPath(); shapePath(g, sh, W, H); g.fill();
      if (sh.kind === 'line') { g.beginPath(); g.moveTo(sh.a[0] * W, sh.a[1] * H); g.lineTo(sh.b[0] * W, sh.b[1] * H); g.setLineDash([]); g.lineWidth = 3; }
      else if (sh.kind !== 'fill') { g.beginPath(); shapePath(g, sh, W, H); }
      if (sh.kind !== 'fill') g.stroke();
    }
    const st = stage.getBoundingClientRect(), r = cv.getBoundingClientRect();
    Object.assign(ghost.style, { left: `${r.left - st.left}px`, top: `${r.top - st.top}px`, width: `${r.width}px`, height: `${r.height}px`,
      transform: S.mirror ? 'scaleX(-1)' : '' });
  }
  function buildTools() {
    const nav = $('tool-buttons'); if (!nav) return;
    nav.replaceChildren(...TOOLS.map((t) => {
      const b = el('button', { type: 'button', className: 'tool' }, [svg(t.icon)]);
      b.setAttribute('aria-label', `${t.name} (${t.key})`); b.dataset.tool = t.id;
      b.dataset.tip = `${t.name} (${t.key})`;
      b.addEventListener('click', () => toolSet(t.id));
      return b;
    }));
  }

  // ---------------------------------------------------------------- the panel
  function field(label, control, value) {
    return el('div', { className: 'f' }, [el('label', { textContent: label }), control, value]);
  }
  function slider({ min, max, step = 1, value, oninput, onchange, label }) {
    const i = el('input', { type: 'range', min, max, step, value });
    i.setAttribute('aria-label', label);
    i.addEventListener('input', () => oninput(+i.value));
    if (onchange) i.addEventListener('change', () => onchange(+i.value));
    return i;
  }
  // the current tool's own section at the top of the panel: its settings, then its hint (none for Select)
  function renderTool() {
    const box = $('tool-props'); if (!box) return;
    const t = TOOLS.find((x) => x.id === tool), kids = [];
    $('tool-view').hidden = !t.settings.length;
    $('tool-name').textContent = t.name; $('tool-key').textContent = t.key;
    for (const st of t.settings) {
      if (st.shape && st.shape !== shape) continue;
      if (st.id === 'shape') {
        const bar = el('div', { className: 'shapes', role: 'group' });
        bar.setAttribute('aria-label', 'Shape');
        for (const sh of SHAPES) {
          const b = el('button', { type: 'button', className: 'tool', title: sh.name }, [svg(sh.icon)]);
          b.setAttribute('aria-label', sh.name); b.setAttribute('aria-pressed', String(sh.id === shape));
          b.addEventListener('click', () => { shape = sh.id; draft = null; preview(); render(); });
          bar.append(b);
        }
        const f = field(st.label, bar, null); f.classList.add('wide'); kids.push(f);
      }
      if (st.id === 'side') {
        const seg = el('div', { className: 'seg', role: 'group' });
        seg.setAttribute('aria-label', st.label);
        for (const [v, label, tip] of [['far', 'Far', 'Away from the camera'], ['near', 'Near', 'Toward the camera']]) {
          const b = el('button', { type: 'button', textContent: label, title: tip });
          b.setAttribute('aria-pressed', String(lineSide === v));
          b.addEventListener('click', () => { lineSide = v; render(); });
          seg.append(b);
        }
        kids.push(field(st.label, seg, null));
      }
      if (st.id === 'size') {
        const out = el('output', { className: 'num', textContent: `${Math.round(S.brush.r * 2)}px` });
        kids.push(field(st.label, slider({ min: st.min, max: st.max, value: Math.round(S.brush.r), label: `${t.name} size`,
          oninput: (v) => { S.brush.r = v; out.textContent = `${v * 2}px`; } }), out));
      }
    }
    let hint = tool === 'brush' ? SHAPES.find((x) => x.id === shape).hint : t.hint && t.hint[0].toUpperCase() + t.hint.slice(1) + '.';
    if (tool === 'brush' && shape === 'depth' && S.farPrep) hint = `Finding depth… ${Math.round(100 * S.farPrep.f)}%`;
    if (t.settings.length && hint) kids.push(el('p', { className: 'hint', textContent: hint }));
    box.replaceChildren(...kids);
  }
  // ---------------------------------------------------------------- the world gallery
  const thumbs = new Map();
  function styleThumb(i) {
    const w = S.worlds[i];
    if (!thumbs.has(w)) {
      const c = el('canvas', { width: 96, height: 72 });
      try { c.getContext('2d').drawImage(w.img, 0, 0, 96, 72); } catch { /* no image yet */ }
      thumbs.set(w, c);
    }
    const c = el('canvas', { width: 96, height: 72 }); c.getContext('2d').drawImage(thumbs.get(w), 0, 0);
    return c;
  }
  // sections of tiles, one per group; selected: the tile shown as chosen; pick(i): what a click does
  function gallery(selected, pick) {
    const groups = new Map();
    for (const i of app.visualOrder()) {
      const g = app.groupOf(i);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(i);
    }
    // one grid: the AI-generated worlds, then the filters (and your images, when they are on)
    const grid = el('div', { className: 'gal' });
    for (const g of ['generated', 'filter', 'yours']) {
      if (g === 'yours' && !YOUR_IMAGES) continue;
      for (const i of groups.get(g) || []) {
        const pic = !!S.worlds[i].img, name = S.worlds[i].name;
        const b = el('button', { type: 'button', className: 'sw' + (pic ? '' : ' txt') },
          [pic ? styleThumb(i) : null, el('span', { textContent: name }), g === 'filter' ? el('i', { className: 'tag', textContent: 'filter' }) : null]);
        b.setAttribute('aria-pressed', String(i === selected));
        b.title = `${app.displayName(i)} · ${GROUPS[g]}`;
        if (!pic) b.style.background = `linear-gradient(135deg, ${colourOf(i)}55, var(--field))`;
        b.addEventListener('click', () => pick(i));
        grid.append(b);
      }
    }
    if (YOUR_IMAGES) {
      const add = el('button', { type: 'button', className: 'sw txt add', title: 'Add your own image' }, [el('span', { textContent: '+ Add image' })]);
      add.addEventListener('click', () => $('image-file').click());
      grid.append(add);
    }
    const kids = [grid];
    return kids;
  }
  function renderWorlds() {
    const box = $('world-grid'); if (!box) return;
    box.replaceChildren(...gallery(-1, (i) => startMask(i)));
  }
  // which views the tool shows. Select: the list of masks, the selected one opened up in place with its
  // settings. Brush: the mask it paints into, or the worlds to paint with. Eraser: only its own settings.
  function renderMask() {
    const box = $('mask-props'); if (!box) return;
    const r = region();
    $('masks-view').hidden = tool !== 'select';
    if ($('objects-view')) $('objects-view').hidden = tool !== 'select';
    $('mask-view').hidden = !r || tool !== 'brush'; $('worlds-view').hidden = !!r || tool !== 'brush';
    $('mask-name').textContent = r ? r.name : '';
    box.replaceChildren(...(r && tool === 'brush' ? maskProps(r) : []));
  }
  // a mask's settings: its world, transition and (Morph) edge width
  function maskProps(r) {
    const pics = gallery(r.world, (i) => useWorld(i));
    const kids = [...pics];
    const seg = el('div', { className: 'seg', role: 'group' });
    seg.setAttribute('aria-label', 'Transition');
    for (const [v, label, tip] of [[false, 'Cut', 'Sharp edge'],
                                   [true, 'Morph', 'Soft edge that grows in']]) {
      const b = el('button', { type: 'button', textContent: label, title: tip });
      b.setAttribute('aria-pressed', String(r.grow === v));
      b.addEventListener('click', () => { if (r.grow !== v) setRegion({ grow: v }); });
      seg.append(b);
    }
    kids.push(field('Transition', seg, null));
    if (r.grow) {
      const pct = (v) => `${Math.round(100 * (v - EDGE.min) / (EDGE.max - EDGE.min))}%`;
      const out = el('output', { className: 'num', textContent: pct(r.soft) });
      let before = null;
      kids.push(field('Edge width', slider({ min: EDGE.min, max: EDGE.max, step: 0.01, value: r.soft, label: 'Edge width',
        oninput: (v) => { if (!before) before = snapshot(); r.soft = v; painting.setSoft(r.id, v); out.textContent = pct(v); S.pwStale = true; },
        onchange: () => {
          if (before) { hist.push({ kind: 'masks', before, after: snapshot(), strokes: 0 }); redos.length = 0; before = null; scheduleSave(); }
        } }), out));
    }
    return kids;
  }
  function thumb(r) {
    const c = el('canvas', { width: 40, height: 30, className: 't' });
    // the empty scene, dimmed, and the mask over it in its style's colour
    const x = c.getContext('2d'), m = painting.masks.get(r.id);
    if (S.plateData) {
      if (!plateThumb || plateThumb.src !== S.plateData) {
        const pc = el('canvas', { width: S.plateData.width, height: S.plateData.height });
        pc.getContext('2d').putImageData(S.plateData, 0, 0);
        plateThumb = { src: S.plateData, c: el('canvas', { width: 40, height: 30 }) };
        const t = plateThumb.c.getContext('2d');
        t.drawImage(pc, 0, 0, 40, 30); t.fillStyle = 'rgba(0,0,0,.6)'; t.fillRect(0, 0, 40, 30);
      }
      x.drawImage(plateThumb.c, 0, 0);
    }
    if (m && !m.empty) {
      const tc = el('canvas', { width: 40, height: 30 }), t = tc.getContext('2d');
      t.drawImage(m.canvas, 0, 0, 40, 30);
      t.globalCompositeOperation = 'multiply'; t.fillStyle = colourOf(r.world); t.fillRect(0, 0, 40, 30);
      x.globalCompositeOperation = 'lighter'; x.drawImage(tc, 0, 0);
    }
    return c;
  }
  function renderMasks() {
    const box = $('mask-list'); if (!box) return;
    if (!S.regions.length) {
      box.replaceChildren(el('div', { className: 'empty' }, [el('p', { className: 'hint', textContent: 'Nothing painted yet.' })])); return;
    }
    box.replaceChildren(...[...S.regions].reverse().map((r) => {
      const row = el('div', { className: 'row' + (r.id === S.region ? ' on' : '') + (r.hidden ? ' off' : '') + (r.id === hovered ? ' hot' : '') });
      row.dataset.id = r.id;
      row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(r.id === S.region));
      const eye = el('button', { type: 'button', className: 'eye', title: r.hidden ? 'Show' : 'Hide' },
        [svg(r.hidden ? 'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2'
                         : 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 15)]);
      eye.setAttribute('aria-label', `${r.hidden ? 'Show' : 'Hide'} ${r.name}`);
      eye.addEventListener('click', (e) => { e.stopPropagation(); edit(() => { r.hidden = !r.hidden; }); });
      let name;
      if (renaming === r.id) {
        name = el('input', { className: 'rename', value: r.name });
        name.setAttribute('aria-label', 'Mask name');
        const done = (keep) => {
          if (renaming !== r.id) return;
          renaming = null;
          const v = name.value.trim();
          if (keep && v && v !== r.name) edit(() => { r.name = v; }); else render();
        };
        name.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); e.stopPropagation(); });
        name.addEventListener('blur', () => done(true));
        setTimeout(() => { name.focus(); name.select(); });
      } else {
        name = el('span', { className: 'n', textContent: r.name, title: 'Double-click to rename' });
      }
      const style = el('span', { className: 's', textContent: app.displayName(r.world) });
      const open = r.id === S.region;
      row.append(eye, thumb(r), name, style, svg(open ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6', 14));
      // a click opens the mask's settings under its row; a click on the open one closes them
      row.addEventListener('click', () => { if (renaming !== r.id) { if (open) deselect(); else selectMask(r.id); } });
      row.addEventListener('mouseenter', () => { if (tool === 'select') setHover(r.id); });
      row.addEventListener('mouseleave', () => setHover(null));
      row.addEventListener('dblclick', () => { renaming = r.id; render(); });
      row.addEventListener('contextmenu', (e) => { e.preventDefault(); selectMask(r.id); openMenu(e.clientX, e.clientY, r); });
      if (!open) return [row];
      const del = el('button', { type: 'button', className: 'del', textContent: 'Delete mask' });
      del.addEventListener('click', () => deleteMask(r.id));
      const drop = el('div', { className: 'drop pb' }, [...maskProps(r), del]);
      return [row, drop];
    }).flat());
  }

  // ---------------------------------------------------------------- objects
  const BEHAVIOURS = [['cross', 'Default', 'Crosses into each world it enters.'], ['real', 'Real', 'Never changes.'],
                      ['world', 'Own world', 'Carries one world everywhere.']];
  const CROSS_AT = [['bottom', 'Bottom', 'Changes when its base enters a mask.'],
                    ['center', 'Center', 'Changes when its middle enters a mask.']];
  let hoverObj = null, pendingObjs = null, objRenaming = null, renameText = null;   // (the text typed so far)
  const objSig = (P) => `${P.objects.length}:${P.objects.slice(0, 8).map((o) => `${o.id}@${o.first.toFixed(2)}`).join(',')}`;
  const objOf = (id) => (S.objs && S.objs.byId.get(id)) || null;
  const objName = (o) => (S.objSet.get(o.id) || {}).name || o.name;
  // the objects as shown: once the pass has named them all (the preview uses them as soon as they are tracked)
  const shownObjs = () => (S.objs && !S.objPrep ? S.objs : null);
  const objectAt = (x, y) => (shownObjs() ? app.objectAt(x, y) : null);
  function objectsChanged() { renderObjects(); }
  // depth progress: only the Depth hint's text (rebuilding the panel would break a slider drag)
  function depthChanged() {
    const h = $('tool-props') && $('tool-props').querySelector('.hint');
    if (h && tool === 'brush' && shape === 'depth') {
      h.textContent = S.farPrep ? `Finding depth… ${Math.round(100 * S.farPrep.f)}%` : SHAPES.find((x) => x.id === 'depth').hint;
    }
  }
  // the pass is done: settings saved for these same objects come back
  function objectsReady() {
    if (pendingObjs && pendingObjs.sig === objSig(S.objs)) {
      S.objSet = new Map(pendingObjs.list.filter((o) => objOf(o.id)).map(({ id, ...o }) => [id, o]));
    }
    pendingObjs = null;
    changed(false);
  }
  function objEdit(fn) {
    const before = [...S.objSet].map(([k, v]) => [k, { ...v }]);
    fn();
    hist.push({ kind: 'objs', before, after: [...S.objSet].map(([k, v]) => [k, { ...v }]) }); redos.length = 0;
    changed();
  }
  function setObj(id, patch) {
    objEdit(() => {
      const o = { mode: 'cross', at: 'bottom', ...(S.objSet.get(id) || {}), ...patch };
      if (o.mode === 'world' && !(o.world >= 0)) o.world = defaultWorld();
      S.objSet.set(id, o);
    });
  }
  function selectObject(id) {
    dropFresh(); S.region = null; S.object = id;
    const o = objOf(id), v = S.video;
    // an object not on screen now: go to the middle of its time on screen
    if (o && v && (v.currentTime < o.first - 0.05 || v.currentTime > o.last + 0.05)) seek((o.first + o.last) / 2);
    changed(false);
  }
  function setHoverObj(id) {
    if (id === hoverObj) return;
    hoverObj = id;
    for (const row of document.querySelectorAll('#obj-list .row')) row.classList.toggle('hot', +row.dataset.id === id);
  }
  function objLabel(id) {
    const o = S.objSet.get(id) || {};
    if (o.mode === 'real') return el('span', { className: 's', textContent: 'Real' });
    if (o.mode === 'world' && S.worlds[o.world]) {
      const sw = el('i', { className: 'dot' }); sw.style.background = colourOf(o.world);
      return el('span', { className: 's' }, [sw, el('span', { textContent: app.displayName(o.world) })]);
    }
    return el('span', { className: 's', textContent: 'Default' });
  }
  function objProps(o) {
    const cur = { mode: 'cross', at: 'bottom', ...(S.objSet.get(o.id) || {}) }, kids = [];
    // a dropdown, and under it what the chosen option does
    const pick = (label, opts, on, set) => {
      const s = el('select', { className: 'dd' });
      s.setAttribute('aria-label', label);
      for (const [v, text] of opts) s.append(el('option', { value: v, textContent: text, selected: on === v }));
      s.addEventListener('change', () => { if (s.value !== on) set(s.value); });
      const desc = el('p', { className: 'desc', textContent: (opts.find(([v]) => v === on) || opts[0])[2] });
      return el('div', { className: 'f wide pick' }, [el('label', { textContent: label }), s, desc]);
    };
    kids.push(pick('Behaviour', BEHAVIOURS, cur.mode, (v) => setObj(o.id, { mode: v })));
    if (cur.mode === 'cross') kids.push(pick('Crosses at', CROSS_AT, cur.at, (v) => setObj(o.id, { at: v })));
    if (cur.mode === 'world') kids.push(...gallery(cur.world, (i) => setObj(o.id, { world: i })));
    return kids;
  }
  function renderObjects() {
    const box = $('obj-list'); if (!box) return;
    const count = $('obj-count'), P = shownObjs(), prep = S.objPrep;
    if (count) count.textContent = P ? String(P.objects.length) : '';
    const note = (text) => el('div', { className: 'empty' }, [el('p', { className: 'hint', textContent: text })]);
    if (!P) {
      box.replaceChildren(note(prep && prep.error ? 'Couldn’t find objects.'
        : prep && prep.step === 'scene' ? `Finding the empty scene… ${Math.round(100 * prep.f)}%`
        : prep && prep.step === 'names' ? `Naming objects… ${Math.round(100 * prep.f)}%`
        : prep ? `Finding objects… ${Math.round(100 * prep.f)}%` : ''));
      return;
    }
    if (!P.objects.length) { box.replaceChildren(note('Nothing moving found.')); return; }
    box.replaceChildren(...P.listed.map((o) => {
      const open = o.id === S.object;
      const row = el('div', { className: 'row obj' + (open ? ' on' : '') + (o.id === hoverObj ? ' hot' : '') });
      row.dataset.id = o.id;
      row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(open));
      const th = o.thumb ? el('img', { className: 't', alt: '', src: o.thumb }) : el('span', { className: 't' });
      let name;
      if (objRenaming === o.id) {
        const fresh = renameText == null;
        name = el('input', { className: 'rename', value: fresh ? objName(o) : renameText });
        name.addEventListener('input', () => { renameText = name.value; });
        name.setAttribute('aria-label', 'Object name');
        const done = (keep) => {
          if (objRenaming !== o.id) return;
          objRenaming = null; renameText = null;
          const v = name.value.trim();
          if (keep && v && v !== objName(o)) setObj(o.id, { name: v }); else render();
        };
        name.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); e.stopPropagation(); });
        name.addEventListener('blur', () => { if (name.isConnected) done(true); });   // (not when the list is redrawn)
        setTimeout(() => { name.focus(); if (fresh) name.select(); else name.setSelectionRange(name.value.length, name.value.length); });
      } else name = el('span', { className: 'n', textContent: objName(o), title: 'Double-click to rename' });
      row.append(th, name, objLabel(o.id), svg(open ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6', 14));
      row.addEventListener('click', () => { if (objRenaming !== o.id) { if (open) deselect(); else selectObject(o.id); } });
      row.addEventListener('mouseenter', () => setHoverObj(o.id));
      row.addEventListener('mouseleave', () => setHoverObj(null));
      row.addEventListener('dblclick', () => { objRenaming = o.id; renameText = null; render(); });
      if (!open) return [row];
      return [row, el('div', { className: 'drop pb' }, objProps(o))];
    }).flat());
  }
  // the hovered and selected objects, outlined on the picture while Select is on (their own pixels, this
  // frame), each with its name
  let objEdge = null, objEdgeFor = '', objEdgeAt = 0;
  const chips = new Map();
  function chip(kind) {
    if (!chips.has(kind)) { const c = el('div', { className: `obj-chip ${kind}` }); c.hidden = true; app.canvas.parentElement.append(c); chips.set(kind, c); }
    return chips.get(kind);
  }
  function objOutline() {
    const cv = app.canvas, stage = cv.parentElement, P = shownObjs(), m = S.mask;
    if (!objEdge) { objEdge = el('canvas', { className: 'overlay' }); objEdge.style.zIndex = 1; stage.append(objEdge); }
    const i = P && S.video ? P.frameAt(app.frameTime()) : -1;
    const want = tool === 'select' && P && m && i >= 0 && !S.exporting ? [[S.object, 'on'], [hoverObj !== S.object ? hoverObj : null, 'hot']] : [];
    const shown = want.filter(([id]) => id != null && P.blobs(i).some((b) => b.obj && b.obj.id === id));
    objEdge.hidden = !shown.length;
    for (const kind of ['on', 'hot']) chip(kind).hidden = !shown.some(([, k]) => k === kind);
    if (!shown.length) return;
    const st = stage.getBoundingClientRect(), r = cv.getBoundingClientRect();
    const place = { left: `${r.left - st.left}px`, top: `${r.top - st.top}px`, width: `${r.width}px`, height: `${r.height}px` };
    Object.assign(objEdge.style, place);
    for (const [id, kind] of shown) {
      const b = P.blobs(i).find((x) => x.obj && x.obj.id === id), c = chip(kind);
      c.textContent = objName(b.obj);
      c.style.left = `${r.left - st.left + b.box[0] * r.width}px`;
      c.style.top = `${r.top - st.top + b.box[1] * r.height - 20}px`;
    }
    const key = `${i}:${S.maskN || 0}:${shown.map(([id, k]) => `${id}${k}`).join()}`;
    if (key === objEdgeFor) return;
    // playing, the silhouette is redrawn ten times a second at most (the name chips follow every frame)
    const now = performance.now();
    if (!S.video.paused && key.split(':')[2] === objEdgeFor.split(':')[2] && now - objEdgeAt < 100) return;
    objEdgeFor = key; objEdgeAt = now;
    // the object's pixels: the live mask, within a cell of the object's cells (its own cells if the mask has
    // nothing there, e.g. just after a seek)
    const GH = P.GH, lab = P.labels(i), K = 3, W = m.w * K, H = m.h * K;
    if (objEdge.width !== W || objEdge.height !== H) { objEdge.width = W; objEdge.height = H; }
    const g = objEdge.getContext('2d');
    g.clearRect(0, 0, W, H);
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#4a9eff';
    for (const [id, kind] of shown) {
      const o = objOf(id), near = new Uint8Array(GW * GH), own = new Uint8Array(GW * GH);
      for (let j = 0; j < lab.length; j++) if (lab[j] === o.idx) {
        own[j] = 1;
        const x = j % GW, y = (j / GW) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < GW && yy < GH) near[yy * GW + xx] = 1;
        }
      }
      const sm = new OffscreenCanvas(m.w, m.h), sx = sm.getContext('2d'), img = sx.createImageData(m.w, m.h);
      let any = 0;
      for (let pass = 0; pass < 2 && !any; pass++) {
        for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
          const gj = Math.floor(y * GH / m.h) * GW + Math.floor(x * GW / m.w);
          const on = pass ? own[gj] : near[gj] && m.data[y * m.w + x] > 0.5;
          img.data[4 * (y * m.w + x) + 3] = on ? 255 : 0; any += on ? 1 : 0;
        }
      }
      sx.putImageData(img, 0, 0);
      // smooth the blocky mask: scale up softly, then threshold
      const big = new OffscreenCanvas(W, H), bx = big.getContext('2d', { willReadFrequently: true });
      bx.filter = 'blur(2px)'; bx.drawImage(sm, 0, 0, W, H); bx.filter = 'none';
      const d = bx.getImageData(0, 0, W, H);
      for (let k = 3; k < d.data.length; k += 4) d.data[k] = d.data[k] > 110 ? 255 : 0;
      bx.putImageData(d, 0, 0);
      const colour = kind === 'on' ? accent : '#ffffff';
      const ring = new OffscreenCanvas(W, H), rx = ring.getContext('2d');
      for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2], [1.5, 1.5], [-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5]]) rx.drawImage(big, dx, dy);
      rx.globalCompositeOperation = 'destination-out'; rx.drawImage(big, 0, 0);
      rx.globalCompositeOperation = 'source-in'; rx.fillStyle = colour; rx.fillRect(0, 0, W, H);
      bx.globalCompositeOperation = 'source-in'; bx.fillStyle = colour; bx.fillRect(0, 0, W, H);
      g.globalAlpha = kind === 'on' ? 0.18 : 0.12; g.drawImage(big, 0, 0); g.globalAlpha = 1; g.drawImage(ring, 0, 0);
    }
  }
  // the selected object's time on screen, as a bar on the timeline
  function objSpan() {
    const lane = $('playhead-box'), v = S.video; if (!lane) return;
    let bar = $('obj-span');
    const o = S.object != null ? objOf(S.object) : null, d = v && isFinite(v.duration) ? v.duration : 0;
    if (!o || !d) { if (bar) bar.hidden = true; return; }
    if (!bar) { bar = el('div', { id: 'obj-span' }); lane.prepend(bar); }
    bar.hidden = false;
    bar.style.left = `${100 * Math.max(0, o.first) / d}%`;
    bar.style.width = `${100 * Math.max(0, Math.min(d, o.last) - Math.max(0, o.first)) / d}%`;
    bar.title = `${objName(o)} · ${fmt(o.first)}–${fmt(o.last)}`;
  }

  // ---------------------------------------------------------------- the right-click menu on a mask
  function openMenu(x, y, r) {
    closeMenus();
    const m = el('div', { className: 'menu', role: 'menu' });
    const item = (label, fn) => {
      const b = el('button', { type: 'button', textContent: label, role: 'menuitem' });
      b.addEventListener('click', () => { closeMenus(); fn(); });
      m.append(b);
    };
    item('Rename', () => { renaming = r.id; render(); });
    item('Clear paint', () => clearMask(r.id));
    item('Delete', () => deleteMask(r.id));
    document.body.append(m);
    const b = m.getBoundingClientRect();
    m.style.left = `${Math.min(x, innerWidth - b.width - 8)}px`; m.style.top = `${Math.min(y, innerHeight - b.height - 8)}px`;
    m.querySelector('button').focus();
  }
  function closeMenus() { const ms = document.querySelectorAll('.menu'); for (const m of ms) m.remove(); return ms.length > 0; }
  addEventListener('pointerdown', (e) => { if (!e.target.closest('.menu') && !e.target.closest('#scene-btn')) closeMenus(); });

  // ---------------------------------------------------------------- top bar
  function sceneMenu() {
    const btn = $('scene-btn');
    if (document.querySelector('.menu')) { closeMenus(); return; }
    const m = el('div', { className: 'menu', role: 'menu' });
    S.scenes.forEach((sc, i) => {
      const b = el('button', { type: 'button', role: 'menuitemradio', textContent: sc.name });
      b.setAttribute('aria-checked', String(i === S.scene));
      b.addEventListener('click', () => { closeMenus(); if (i !== S.scene) app.loadScene(i); });
      m.append(b);
    });
    m.append(el('hr'));
    const up = el('button', { type: 'button', role: 'menuitem', textContent: 'Upload your video…' });
    up.addEventListener('click', () => { closeMenus(); S.expectUpload = null; app.toast('Use a fixed-camera clip.', 4000); $('video-file').click(); });
    m.append(up);
    // your videos: the file is not stored, so picking one asks for it again
    const rec = recent();
    if (rec.length) m.append(el('p', { className: 'menu-label', textContent: 'Recent videos' }));
    for (const e of rec) {
      const b = el('button', { type: 'button', role: 'menuitemradio', className: 'recent', title: `Choose ${e.name} again` }, [
        e.thumb ? el('img', { src: e.thumb, alt: '' }) : el('span', { className: 'thumb' }),
        el('span', { className: 'name', textContent: e.name }),
        el('span', { className: 'len', textContent: e.duration ? fmt(e.duration, false) : '' })]);
      b.setAttribute('aria-checked', String(!!S.upload && S.upload.id === e.id));
      b.addEventListener('click', () => {
        closeMenus(); S.expectUpload = e;
        app.toast(`Choose ${e.name}`, 4000); $('video-file').click();
      });
      m.append(b);
    }
    document.body.append(m);
    const r = btn.getBoundingClientRect();
    m.style.left = `${r.left}px`; m.style.top = `${r.bottom + 4}px`;
    m.querySelector('button').focus();
  }
  function renderStatus() {
    const s = $('save-state'); if (!s) return;
    s.textContent = { saved: 'Saved', saving: 'Saving…', failed: 'Not saved', tab: 'Kept in this tab' }[saveState];
    s.title = saveState === 'tab' ? 'Masks last until you close the tab.'
      : saveState === 'failed' ? 'This browser would not store the masks.'
      : S.upload ? 'Masks are kept in this browser. Open the same video to get them back.' : 'Masks are kept in this browser.';
  }
  function renderTop() {
    const sc = S.scenes[S.scene];
    const name = $('scene-name'), meta = $('scene-meta');
    if (name) name.textContent = sc ? sc.name : S.upload ? S.upload.name : S.video ? 'Your video' : 'Loading…';
    if (meta) meta.textContent = S.video && isFinite(S.video.duration) ? fmt(S.video.duration, false) : '';
    const u = $('b-undo'), r = $('b-redo');
    if (u) u.disabled = !hist.length;
    if (r) r.disabled = !redos.length;
    const x = $('b-export');
    if (x) {
      x.hidden = !app.canSave();
      x.textContent = S.exporting ? `Exporting ${Math.round(100 * (S.exportProgress || 0))}% · Stop` : S.unsaved ? 'Save video' : 'Export video';
      x.setAttribute('aria-pressed', String(!!S.exporting));
    }
    renderStatus();
  }

  // ---------------------------------------------------------------- timeline
  const fmt = (t, frac = true) => {
    if (!isFinite(t)) return '0:00';
    const m = Math.floor(t / 60), s = t - 60 * m;
    return frac ? `${m}:${s.toFixed(2).padStart(5, '0')}` : `${m}:${String(Math.floor(s)).padStart(2, '0')}`;
  };
  let rulerFor = -1;
  function buildRuler() {
    const ruler = $('ruler'), v = S.video; if (!ruler || !v || !isFinite(v.duration)) return;
    if (rulerFor === v.duration) return;
    rulerFor = v.duration;
    const d = v.duration, step = d > 60 ? 10 : d > 30 ? 5 : d > 12 ? 2 : 1, kids = [];
    for (let t = 0; t <= d + 1e-6; t += step) kids.push(el('span', { textContent: fmt(t, false), style: `left:${100 * t / d}%` }));
    ruler.replaceChildren(...kids);
  }
  function seek(t) { const v = S.video; if (v && isFinite(v.duration) && !S.exporting) v.currentTime = Math.min(v.duration, Math.max(0, t)); }
  function togglePlay() {
    const v = S.video; if (!v || S.exporting) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
  }
  function tick() {
    requestAnimationFrame(tick);
    outline(); objOutline(); objSpan();
    const v = S.video; if (!v) return;
    const d = isFinite(v.duration) ? v.duration : 0;
    if (d && rulerFor !== d) { buildRuler(); renderTop(); }
    const ph = $('playhead');
    if (ph && d) ph.style.left = `${100 * v.currentTime / d}%`;
    const t = $('time'); if (t) t.textContent = `${fmt(v.currentTime)} / ${fmt(d)}`;
    const p = $('b-play');
    if (p && p.dataset.paused !== String(v.paused)) {
      p.dataset.paused = String(v.paused);
      p.replaceChildren(svg(v.paused ? 'M7 4.5v15l12-7.5z' : 'M7 4v16M17 4v16', 14));
      p.setAttribute('aria-label', v.paused ? 'Play (Space)' : 'Pause (Space)'); p.title = p.getAttribute('aria-label');
    }
    const l = $('b-loop'); if (l) l.setAttribute('aria-pressed', String(v.loop));
  }
  function scrub(e) {
    const lane = $('playhead-box'), v = S.video; if (!lane || !v || !isFinite(v.duration)) return;
    const r = lane.getBoundingClientRect();
    seek((e.clientX - r.left) / r.width * v.duration);
  }

  // ---------------------------------------------------------------- render, bind, keys
  function render() {
    for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
    renderTool(); renderMask(); if (!$('worlds-view').hidden) renderWorlds(); renderMasks(); renderObjects(); renderTop();
  }
  function bind() {
    const on = (id, ev, fn) => { if ($(id)) $(id).addEventListener(ev, fn); };
    on('b-undo', 'click', undo); on('b-redo', 'click', redo);
    on('b-export', 'click', () => app.exportClip());
    on('scene-btn', 'click', sceneMenu);
    on('b-play', 'click', togglePlay);
    on('b-loop', 'click', () => { if (S.video) S.video.loop = !S.video.loop; });
    on('video-file', 'change', (e) => { app.takeFile(e.target.files[0]); e.target.value = ''; });
    on('video-file', 'cancel', () => { S.expectUpload = null; });
    on('image-file', 'change', (e) => { app.takeFile(e.target.files[0]); e.target.value = ''; });
    let scrubbing = false;
    on('track', 'pointerdown', (e) => { scrubbing = true; e.currentTarget.setPointerCapture(e.pointerId); scrub(e); });
    on('track', 'pointermove', (e) => { if (scrubbing) scrub(e); });
    on('track', 'pointerup', () => { scrubbing = false; });
    buildTools();
    app.canvas.style.cursor = 'default';
    app.canvas.addEventListener('pointerleave', () => { setHover(null); setHoverObj(null); });
    requestAnimationFrame(tick);
  }
  function key(e) {
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (e.target instanceof HTMLButtonElement && (k === ' ' || k === 'enter')) return;
    if (mod && k === 'z') { (e.shiftKey ? redo : undo)(); e.preventDefault(); return; }
    if (mod && k === 'y') { redo(); e.preventDefault(); return; }
    if (mod) return;
    if (k === 'escape') { if (!closeMenus()) { toolSet('select'); if (S.region) deselect(); } return; }
    const t = TOOLS.find((x) => x.key.toLowerCase() === k);
    if (t) { toolSet(t.id); return; }
    if (k === ' ') { togglePlay(); e.preventDefault(); }
    else if (e.key === '[') app.setBrush(S.brush.r / 1.2);
    else if (e.key === ']') app.setBrush(S.brush.r * 1.2);
    else if (k === 'n') addMask();
    else if ((e.key === 'Delete' || e.key === 'Backspace') && S.region) deleteMask(S.region);
    else if (k >= '1' && k <= '9') { const o = app.visualOrder(); if (o[+k - 1] != null) useWorld(o[+k - 1]); }
  }

  bind();
  render();
  return { render, renderTop, key, sceneLoaded, ensureRegion, stroked, useWorld, undo, redo, addMask, deleteMask, hover,
    objectsReady, objectsChanged, depthChanged, selectObject, setObj,
    shaping, shapeStart, shapeMove, shapeEnd,
           selectMask, deselect, pick, yourImages: YOUR_IMAGES, setTool: toolSet, get tool() { return tool; } };
}
