// The canvas editor: the hosted page's interface (artifact/page.html), around app.js's engine.
//
// The picture is a fixed canvas. Tools are icons in the top bar after the scene picker (Select, Paint,
// Eraser; name and key on hover); the panel on the right follows the tool. Select is about what is already
// there: the masks, then the objects (a click on a row, or on the thing in the picture, opens its settings
// under its row: its world, edge and who steps in); a double-click on the picture gives what is under it
// the next world. Paint is about what to paint: its shapes, the active shape's settings, then the worlds to
// paint with. Eraser shows only its own settings. The timeline plays and scrubs the clip. A mask is a region
// with its own world and edge (Sharp is a cut; softer, the world grows in); app.js paints each mask under
// its own key (paint.js). The top bar's right side: undo and redo, Compare and Surprise me, How it works
// (?) and Share (Copy link, Export video).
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
  { id: 'select', name: 'Select', key: 'V', select: true, hint: 'Click to select; double-click for another world.', settings: [],
    icon: 'M5 3l6 17 2.5-7.5L21 10z' },
  { id: 'brush', name: 'Paint', key: 'B', erase: false, hint: 'a brush or a shape',
    settings: [{ id: 'shape', label: 'Shape' }, { id: 'size', label: 'Size', min: 4, max: 120, shape: 'brush' },
               { id: 'side', label: 'World side', shape: 'line' }],
    icon: 'M18.4 2.6a2 2 0 0 1 2.9 2.9L12 14.8l-2.9-2.9zM9.1 11.9c-2.4 0-4.1 1.7-4.1 4.1 0 1.6-.8 2.9-2 3.5 1 .9 2.5 1.5 4 1.5 3 0 6-2 6-5.2' },
  { id: 'eraser', name: 'Eraser', key: 'E', erase: true, hint: 'drag to erase',
    settings: [{ id: 'size', label: 'Size', min: 4, max: 120 }],
    icon: 'M20 20H9l-5-5a2 2 0 0 1 0-2.8L13.2 3a2 2 0 0 1 2.8 0l4.9 4.9a2 2 0 0 1 0 2.8L11 20.5M7.5 10.5l6 6' },
];
// Paint's shapes: the brush, an object of the scene (or the people), or a shape the kiosk's rules made,
// painted into the mask in one go (paint.js)
const SHAPES = [
  { id: 'brush', name: 'Brush', hint: 'Drag to paint.',
    icon: 'M18.4 2.6a2 2 0 0 1 2.9 2.9L12 14.8l-2.9-2.9zM9.1 11.9c-2.4 0-4.1 1.7-4.1 4.1 0 1.6-.8 2.9-2 3.5 1 .9 2.5 1.5 4 1.5 3 0 6-2 6-5.2' },
  { id: 'object', name: 'Object', hint: 'Click a thing in the picture.',
    icon: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9' },
  { id: 'line', name: 'Line', hint: 'Drag across the picture.',
    icon: 'M4 20L20 4' },
  { id: 'ring', name: 'Portal', hint: 'Drag out a ring on the ground.',
    icon: 'M3 15a9 4 0 1 0 18 0a9 4 0 1 0-18 0' },
  { id: 'lens', name: 'Circle', hint: 'Drag out a circle.',
    icon: 'M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0' },
  { id: 'depth', name: 'Depth', hint: 'Click where the world should start.',
    icon: 'M3 20h18M6 16h12M9 12h6M11 8h2' },
  { id: 'fill', name: 'Everything', hint: 'Click to fill the frame.', icon: 'M4 4h16v16H4z' },
];
const GROUPS = { generated: 'AI-generated', yours: 'Your images', filter: 'Filter (no AI)' };
// Your own pictures as worlds (app.js takeFile): off for now; true brings back the gallery tile and image drops.
const YOUR_IMAGES = false;
const SWATCH = ['#dce5ee', '#3b5bdb', '#c2255c', '#1f2a44', '#a8814a', '#d9480f', '#0b7285', '#f59f00', '#2b8a3e', '#7048e8'];
const EDGE = { min: 0.1, max: 0.9 };                 // a mask's softness (paint.js): the fraction of the brush that fades
const PHONE = '(max-width: 900px), (max-height: 520px)';   // the page's phone layout (artifact/page.html)

import { shapePath, depthCanvas, depthTau } from './paint.js';
import { GW } from './objects.js';
import { masksKey, recent } from './uploads.js';
import { styleAt, withKey } from './timed.js';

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

  let styleMode = 'presets', previewSelection = null;
  const morphThumbs = new Map();
  const reducePreviewMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let tool = 'select', nextId = 1, renaming = null, plateThumb = null, openObj = null;   // (openObj: an object row without a world, open)
  let shape = 'brush', lineSide = 'far', draft = null;   // Paint's shape, the side a line fills, a shape being drawn
  const hist = [], redos = [];
  let rev = 0;                                       // (bumps on every change: the outline's cache key)                       // {kind: 'paint'} | {kind: 'masks', before, after, strokes}

  // ---------------------------------------------------------------- masks
  const region = () => app.regionOf(S.region);
  const snapshot = () => S.regions.map((r) => ({ ...r }));

  // ---------------------------------------------------------------- timed styles (timed.js)
  // With Timed on (the button by Loop, or T), a style picked for an object starts at the playhead, spreading
  // from where you clicked, instead of covering the whole clip; Back to filmed does the same. The selected
  // object's changes show on the timeline and in its settings.
  const isObjMask = (r) => !!(r && r.obj && /^o\d+$/.test(r.obj));
  const validMorph = (morph) => morph && /^[a-z0-9-]+$/.test(morph.style)
    && S.morphStyles?.[morph.style] && Number.isFinite(morph.start) && morph.start >= 0
    && Number.isFinite(morph.duration) && morph.duration > 0;
  const timeNow = () => app.frameTime();
  let lastAt = null;                                 // (where the picture was last clicked: a change starts there)
  const pointNow = () => (lastAt && performance.now() - lastAt.at < 2500 ? [lastAt.x, lastAt.y] : [null, null]);
  const styleNow = (r) => (r.keys ? styleAt(r, timeNow()) : r.world);
  function animate(keys, t) {                        // (paused: the change just made still spreads, app.js keyAnim)
    const key = keys && keys.find((k) => Math.abs(k.t - t) < 1e-6);
    if (key && S.video && S.video.paused) S.keyAnim = { key, t0: performance.now() };
  }
  // the object mask r turns w (-1: as filmed) at the playhead
  function timedKey(r, w) {
    if (busy()) return;
    const t = timeNow(), [x, y] = pointNow(), keys = withKey(r.keys, r.world, t, w, x, y);
    if (keys.length === 1 && keys[0].w < 0) { deleteMask(r.id); return; }   // (as filmed all along)
    dropFresh(r.id); S.region = r.id; S.object = null;
    edit(() => { delete r.adain; r.keys = keys.length > 1 ? keys : null; if (keys.length === 1) r.world = keys[0].w; else if (w >= 0) r.world = w; });
    animate(r.keys, t);
    if (w >= 0) app.setWorld(w, true);
    app.toast(`${r.name} → ${w < 0 ? 'as filmed' : app.displayName(w)} at ${fmt(t)}`, 1600);
  }
  function removeKey(r, i) {
    const ks = r.keys.filter((_, j) => j !== i), keys = ks.filter((k, j) => j === 0 || k.w !== ks[j - 1].w);
    if (keys.length === 1 && keys[0].w < 0) { deleteMask(r.id); return; }
    edit(() => { r.keys = keys.length > 1 ? keys : null; if (keys.length === 1) r.world = keys[0].w; });
  }
  function setTimed(on = !S.timed) {
    S.timed = on;
    app.toast(on ? 'Timed: a style you pick starts at the playhead' : 'A style you pick covers the whole clip', 2200);
    render();
  }
  // a world's colour for swatches: the mean of its image (a filter: a fixed one)
  const colours = new WeakMap();                     // (by world object: a scene's old worlds go with it)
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
    made = null;
    const before = snapshot();
    fn();
    syncPainting();
    const e = { kind: 'masks', before, after: snapshot(), strokes };
    hist.push(e); redos.length = 0;
    changed();
    return e;
  }
  // a mask made for the stroke about to be painted: that stroke joins its undo step (one Ctrl+Z takes both)
  let made = null;
  function newRegion(world = defaultWorld()) {
    const n = nextId++;
    const r = { id: `m${n}`, name: 'Brush', world, grow: S.seam !== 'cut', soft: 0.5, hidden: false, fresh: true };
    S.regions.push(r); S.region = r.id; S.object = null;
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
  // a mask a click made: its world, and its shape (an object, the opening line) painted in the same undo step
  function makeMask({ world, name, obj = null, people = false, shape = null, adain = null }) {
    dropFresh();
    let r;
    // (Cut: people change world crisply as they step across; Morph stays a choice in the mask's settings)
    const e = edit(() => {
      r = newRegion(world); delete r.fresh; r.name = name; r.grow = false; if (obj) r.obj = obj; if (people) r.people = true;
      const t = timeNow();
      if (adain) r.adain = adain;
      if (!adain && S.timed && !starting && isObjMask(r) && t > 0.2) { const [x, y] = pointNow(); r.keys = [{ t: 0, w: -1, x: null, y: null }, { t, w: world, x, y }]; }
      if (shape) { painting.setSoft(r.id, r.soft); painting.shape(r.id, shape); }
    }, shape ? 1 : 0);
    if (!shape && !obj && !people) made = e;          // (a Select drag's Brush: its stroke comes next)
    if (r.keys) animate(r.keys, r.keys[1].t);
    app.setWorld(world, true);
    return r;
  }
  const busy = () => { const b = !!(S.exporting || S.exportWait); if (b) app.toast('Exporting: Stop it first to change the picture', 2000); return b; };
  function setMaskWorld(id, w) {
    if (busy()) return; const r = app.regionOf(id); if (!r) return;
    if (S.timed && isObjMask(r)) { timedKey(r, w); return; }
    dropFresh(id); S.region = id; S.object = null; edit(() => { delete r.adain; r.world = w; r.keys = null; }); app.setWorld(w, true);
  }
  function clearMasks() { if (!S.regions.length) return; edit(() => { app.clearPaint(); S.regions = []; S.region = null; }, 1); }
  function deselect() { dropFresh(); S.region = null; S.object = null; openObj = null; changed(false); }
  function deleteMask(id) {
    const r = app.regionOf(id); if (!r) return;
    // (as if never painted: what it covered in the other masks comes back)
    edit(() => { app.dropPaint(id); S.regions = S.regions.filter((x) => x.id !== id); if (S.region === id) S.region = null; }, 1);
    app.toast(`Deleted ${r.name}`);
  }
  function clearMask(id) { edit(() => app.clearPaint(id), 1); }
  function setRegion(patch) { const r = region(); if (r) edit(() => Object.assign(r, patch)); }
  function selectMask(id) {
    dropFresh(id);
    S.object = null; openObj = null; S.region = id;
    const r = region();
    if (r?.adain) styleMode = 'adain';
    if (r) app.setWorld(r.world, true);
    changed(false);
  }

  // ---------------------------------------------------------------- history
  function undoEntry(e) {
    if (e.kind === 'group') for (const x of [...e.items].reverse()) undoEntry(x);
    else if (e.kind === 'objs') S.objSet = new Map(e.before);   // (an object's behaviour, objects.js)
    else if (e.kind === 'paint') app.undoPaint();
    else { for (let k = 0; k < e.strokes; k++) app.undoPaint(); applyRegions(e.before); }
  }
  function redoEntry(e) {
    if (e.kind === 'group') for (const x of e.items) redoEntry(x);
    else if (e.kind === 'objs') S.objSet = new Map(e.after);
    else if (e.kind === 'paint') app.redoPaint();
    else { for (let k = 0; k < e.strokes; k++) app.redoPaint(); applyRegions(e.after); }
  }
  function undo() {
    const e = hist.pop();
    if (!e) { app.toast('Nothing to undo', 1000); return; }
    undoEntry(e); redos.push(e); changed();
  }
  function redo() {
    const e = redos.pop();
    if (!e) { app.toast('Nothing to redo', 1000); return; }
    redoEntry(e); hist.push(e); changed();
  }
  // several changes as one undo step (Surprise me: clear, then a mask per thing)
  function group(fn) {
    const h0 = hist.length;
    try { return fn(); } finally {
      const items = hist.splice(h0);
      if (items.length > 1) hist.push({ kind: 'group', items }); else hist.push(...items);
    }
  }

  // ---------------------------------------------------------------- saving (per scene, in this browser)
  // a world by name and kind: a generated Winter and the Winter filter share a name
  const worldId = (i) => S.worlds[i] && `${S.worlds[i].kind}:${S.worlds[i].name}`;
  let saveTimer = null, saveState = 'saved', pendingSave = null;
  const storeKey = () => {
    if (S.upload) return masksKey(S.upload.id);
    const sc = S.scenes[S.scene]; return sc ? `cross-the-line:masks:${sc.id || sc.name}` : null;
  };
  let starting = false;                              // (the starter composition: shown, not saved)
  function scheduleSave() {
    if (starting) return;
    if (!storeKey()) { saveState = 'tab'; return; }
    saveState = 'saving';
    clearTimeout(saveTimer);
    // the key and the masks as they are now: a scene or video opened before the write keeps its own
    const key = storeKey();
    if (pendingSave && pendingSave.key !== key) pendingSave.write();     // another scene's save still waiting
    let data = null;
    try {
      data = JSON.stringify({
          v: 1, next: nextId, sel: S.region, strokes: painting.save(), map: objectMap(),
          regions: S.regions.filter((r) => !r.fresh).map((r) => ({ ...r, worldName: worldId(r.world),
            keys: r.keys ? r.keys.map((k) => ({ ...k, w: k.w < 0 ? null : worldId(k.w) })) : undefined })),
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
  // the scene is about to change (app.js): a save still pending goes under this scene's name now
  function flushSave() { if (pendingSave) { clearTimeout(saveTimer); pendingSave.write(); } }
  // the scene's object map: masks made by clicking its objects are saved and restored only on the same one
  function objectMap() { const sc = S.scenes[S.scene]; return (sc && sc.objects && sc.objects.src) || null; }
  function restore() {
    const k = storeKey(); if (!k) return false;
    let d = null;
    try { d = JSON.parse(localStorage.getItem(k) || 'null'); } catch { d = null; }
    if (!d || d.v !== 1 || !Array.isArray(d.regions)) return false;
    if (objectMap() && d.map !== objectMap()) return false;   // (made on an older object map: its ids mean other things now)
    const byName = (n) => S.worlds.findIndex((w, i) => worldId(i) === n);
    if (Array.isArray(d.objects) && d.objects.length) {
      pendingObjs = { sig: d.objSig, list: d.objects.map(({ worldName, ...o }) => ({ ...o, world: worldName ? byName(worldName) : undefined }))
        .filter((o) => o.mode !== 'world' || o.world >= 0) };
    }
    const keysOf = (ks) => {                         // (a key whose world is gone is dropped)
      if (!Array.isArray(ks)) return null;
      const out = ks.map((k) => ({ ...k, w: k.w == null ? -1 : byName(k.w), gone: k.w != null && byName(k.w) < 0 })).filter((k) => !k.gone)
        .map(({ gone, ...k }) => k);
      return out.length > 1 ? out : null;
    };
    const regions = d.regions.map((r) => ({ ...r, world: byName(r.worldName), keys: keysOf(r.keys),
      adain: isObjMask(r) && validMorph(r.adain) ? r.adain : undefined })).filter((r) => r.world >= 0 || r.adain)
      .map(({ worldName, ...r }) => (r.keys ? r : (delete r.keys, r)));
    // a scene you edited and left with no masks (cleared, say) stays that way: no opening line again
    if (!regions.length) { S.regions = []; S.region = null; return true; }
    nextId = d.next || regions.length + 1;
    S.regions = regions; S.region = null;
    syncPainting();
    try { painting.load((d.strokes || []).filter((s) => s.clear != null || s.drop != null || app.regionOf(s.world) || s.erase)); }
    catch (e) { app.log(`restore: ${e.message || e}`); }
    return true;
  }

  // ---------------------------------------------------------------- sharing: a link that opens these worlds
  // The link names the scene and, for each mask made by a click (an object, the people, the opening line),
  // its world: #scene=plaza&w=o3:van-gogh,people:pixel. Masks painted by hand are not in it.
  const slug = (i) => S.worlds[i].name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  function sharedHere() {
    const q = new URLSearchParams(location.hash.slice(1)), sc = S.scenes[S.scene];
    if (!sc || q.get('scene') !== (sc.id || sc.name) || !q.get('w')) return null;
    const bySlug = (n) => (n === 'real' ? -1 : S.worlds.findIndex((w, i) => slug(i) === n));
    const items = q.get('w').split(',').map((it) => it.split(':')).map(([k, n = '']) => {
      if (n.startsWith('adain~')) {
        const [, style, start, duration] = n.split('~');
        const morph = { style, start: Number(start), duration: Number(duration) };
        return [k, -1, null, /^o\d+$/.test(k) && validMorph(morph) ? morph : null];
      }
      if (!n.includes('~')) return [k, bySlug(n), null];
      const p = n.split('~'), keys = [];                // (timed: time~style~time~style...)
      for (let i = 0; i + 1 < p.length; i += 2) { const w = bySlug(p[i + 1]); if (isFinite(+p[i]) && (w >= 0 || p[i + 1] === 'real')) keys.push({ t: +p[i], w, x: null, y: null }); }
      if (keys.length && keys[0].t > 0) keys.unshift({ t: 0, w: -1, x: null, y: null });
      const first = keys.find((x) => x.w >= 0);
      return [k, first ? first.w : -1, keys.length > 1 ? keys : null];
    }).filter(([k, w, , morph]) => k && (w >= 0 || morph));
    return items.length ? items : null;
  }
  function share() {
    const sc = S.scenes[S.scene]; if (!sc) return;
    // a clicked mask is in the link as it was clicked: one stroke (the object, the line), none for the people.
    // Anything painted, erased or cleared on it since, and masks painted by hand, are not.
    const n = new Map();
    for (const st of painting.save()) { const k = st.clear != null ? st.clear : st.drop != null ? st.drop : st.world; n.set(k, (n.get(k) || 0) + 1); }
    const shown = S.regions.filter((r) => !r.hidden);
    const clicked = (r) => r.obj && r.obj !== 'people' && (n.get(r.id) || 0) === 1;
    const look = (r) => (r.adain ? `adain~${r.adain.style}~${+r.adain.start.toFixed(2)}~${+r.adain.duration.toFixed(2)}`
      : r.keys ? r.keys.map((k) => `${+k.t.toFixed(2)}~${k.w < 0 ? 'real' : slug(k.w)}`).join('~') : slug(r.world));
    const items = [...shown.filter(clicked).map((r) => `${r.obj}:${look(r)}`),
                   ...shown.filter((r) => r.people && r.world >= 0).slice(0, 1).map((r) => `people:${slug(r.world)}`)];
    const left = shown.filter((r) => !clicked(r) && !(r.people && (n.get(r.id) || 0) === 0)).length;
    if (!items.length) { app.toast(`${phone.matches ? 'Tap' : 'Double-click'} things in the picture first.`, 3000); return; }
    const url = `${location.origin}${location.pathname}${location.search}#scene=${encodeURIComponent(sc.id || sc.name)}`
      + `&w=${items.join(',')}`;
    const note = left ? ' (without hand-painted masks)' : '';
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      navigator.share({ title: 'Worlds', text: 'Walk into another world', url }).catch(() => {});
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(() => app.toast(`Link copied${note}`, 2500),
        () => window.prompt('Copy this link:', url));
    } else window.prompt('Copy this link:', url);
  }

  // ---------------------------------------------------------------- the hooks app.js calls
  function sceneLoaded() {
    clearTimeout(saveTimer); saveTimer = null;
    hist.length = 0; redos.length = 0; nextId = 1;
    morphThumbs.clear(); previewSelection = null;
    app.ensurePainting();
    S.regions = []; S.region = null;
    S.objSet = new Map(); S.object = null; openObj = null; hoverObj = null; pendingObjs = null; objRenaming = null; renameText = null;
    const shared = sharedHere();
    const restored = !shared && restore();
    syncPainting();
    toolSet('select');
    if (shared) {                                   // a shared link: its worlds (saved over yours only once you edit)
      starting = true;
      try { for (const [k, w, keys, morph] of shared) { const r = app.sharedMask(k, w, morph); if (r && r.id && keys) r.keys = keys; } } finally { starting = false; }
      hist.length = 0; redos.length = 0; S.region = null;
      try { history.replaceState(null, '', location.pathname + location.search); } catch { /* sandboxed */ }
    } else if (!restored && S.scene >= 0 && !S.flux) {      // legacy scenes have a starter composition
      // (your own video opens as filmed: what to paint is yours to say)
      starting = true;
      try { app.starter(); } finally { starting = false; }
      hist.length = 0; redos.length = 0; S.region = null;
    }
    saveState = storeKey() ? 'saved' : 'tab';
    const sc = S.scenes[S.scene];
    // the Worlds subtitle already says how to start, so the toast only reports masks that came back
    if (shared) app.toast(`Shared with you: ${S.regions.map((r) => `${r.name} in ${r.adain ? S.morphStyles[r.adain.style].label : app.displayName(r.world)}`).join(', ')}.`, 7000);
    else if (restored) app.toast('Masks restored', 3000);
    else app.toast('', 0);                          // clears the loading toast
    buildRuler();
    changed(false);
  }
  // a stroke is about to start: it needs a mask to paint into
  function ensureRegion(name = 'Brush') {
    if (region()) return;
    const before = snapshot(); newRegion().name = name; syncPainting();
    made = { kind: 'masks', before, after: snapshot(), strokes: 0 };
    hist.push(made);
  }
  // (tests) select the first mask in world i, or start one, without changing the tool
  function maskFor(i) {
    const r = S.regions.find((x) => x.world === i);
    if (r) { if (S.region !== r.id) selectMask(r.id); return r.id; }
    dropFresh(); edit(() => newRegion(i)); app.setWorld(i, true);
    return S.region;
  }
  // the people (everyone walking) go with one mask: its world and transition, wherever they walk
  function setPeople(id, on) {
    edit(() => {
      for (const x of S.regions) delete x.people;
      const r = app.regionOf(id); if (!r || !on) return;
      r.people = true;
      if (r.fresh) { delete r.fresh; r.name = 'People'; }   // a mask made for them alone
    });
  }
  function stroked() {
    rev++;
    const r = region(); if (r) delete r.fresh;
    const top = hist[hist.length - 1];
    if (made && top === made) { made.strokes = 1; made.after = snapshot(); } else hist.push({ kind: 'paint' });
    made = null; redos.length = 0; scheduleSave();
  }
  // a style picked (the gallery, a number key, an image just added): the selected mask takes it, or a new mask starts
  function useWorld(i) {
    if (busy()) return;
    if (!region() && S.object != null && objOf(S.object)) { setObj(S.object, { mode: 'world', world: i }); return; }   // (an object: its own world)
    if (!region()) { startMask(i); return; }
    if (isObjMask(region())) { setMaskWorld(S.region, i); return; }
    setRegion({ world: i }); app.setWorld(i, true); }
  function changed(save = true) { rev++; if (save) scheduleSave(); app.changed(); }

  // ---------------------------------------------------------------- tools
  function toolSet(id) {
    const t = TOOLS.find((x) => x.id === id);
    tool = id; S.brush.erase = !!t.erase;
    if (!t.select) { hovered = null; hoverObj = null; }
    app.canvas.style.cursor = t.select ? 'default' : 'crosshair';
    render(); outline();
  }
  // Select: a click selects what is under it (a moving object the Prepare pass found, else the top mask),
  // and its settings open in the panel; a click on nothing selects nothing. A phone has no panel: a tap
  // gives what it touches another world (app.js magicAt).
  function pick(x, y) {
    lastAt = { x, y, at: performance.now() };
    if (phone.matches && !S.flux) { app.magicAt(x, y); return; }
    const top = painting.top(x, y), r = top.v > 0.5 && app.regionOf(top.world);
    if (r && !r.hidden) { if (r.id !== S.region) selectMask(r.id); return; }
    const hit = app.pickAt(x, y);
    if (hit?.kind === 'object' && S.morphStyles) {
      const mask = S.regions.find((item) => item.obj === `o${hit.id}`);
      if (mask) selectMask(mask.id);
      else { dropFresh(); S.region = null; S.object = null; openObj = hit.id; changed(false); }
      return;
    }
    if (S.region || S.object != null || openObj != null) deselect();
  }
  // Select: a double-click gives what is under it the next world. A mask painted by hand takes it; an object
  // of the still scene (the sky, the road) gets or changes its mask. What moves stays as filmed.
  function roll(x, y) {
    lastAt = { x, y, at: performance.now() };
    if (phone.matches || tool !== 'select' || S.layers || busy()) return;
    const ord = app.visualOrder(), next = (w) => ord[(ord.indexOf(w) + 1) % ord.length];
    const top = painting.top(x, y), r = top.v > 0.5 && app.regionOf(top.world);
    if (r && !r.hidden && !r.obj && !r.people) { const w = next(r.world); setMaskWorld(r.id, w); app.toast(`${r.name} → ${app.displayName(w)}`, 1500); return; }
    app.magicAt(x, y);
  }
  // Select: the mask under the pointer (or under a hovered row in the list) is outlined on the picture; where
  // there is none, the still object a double-click would give a world (its row is `o<id>`)
  let hovered = null;
  function hover(x, y) {
    const { world: k } = painting.top(x, y);
    if (k !== -1 && app.regionOf(k)) { setHover(k); return; }
    const hit = app.pickAt(x, y);
    setHover(hit ? `o${hit.id}` : null);
  }
  function setHover(k) {
    if (k === hovered) return;
    hovered = k; outline();
    for (const row of document.querySelectorAll('#mask-list .row')) row.classList.toggle('hot', row.dataset.id === k);
  }
  // the still object behind a row key `o<id>`: its mask if it has one
  const maskOfObj = (k) => S.regions.find((r) => r.obj === k);
  // the selected (or hovered) mask's edge, dashed, over the picture while Select is on
  let edge = null, edgeFor = '';
  function outline() {
    const cv = app.canvas, stage = cv.parentElement;
    const hm = hovered && /^o\d+$/.test(hovered) && maskOfObj(hovered);
    const k = hm ? hm.id : hovered && app.regionOf(hovered) ? hovered : null, m = k && painting.masks.get(k);
    const o = !k && hovered && /^o\d+$/.test(hovered) ? S.objects : null, id = o ? +hovered.slice(1) : 0;   // (no mask yet)
    const show = tool === 'select' && ((m && !m.empty && !painting.hidden.has(k)) || (o && o.names[id]));
    if (!edge) { edge = el('canvas', { className: 'overlay' }); edge.style.zIndex = 1; stage.append(edge); }
    edge.hidden = !show;
    if (!show) return;
    const key = m ? `${k}:${rev}:${m.w}x${m.h}` : `obj${id}:${o.w}x${o.h}`;
    if (key !== edgeFor) {
      edgeFor = key;
      let W, H, inside;
      if (m) { W = m.w; H = m.h; const d = m.ctx.getImageData(0, 0, W, H).data; inside = (x, y) => d[4 * (y * W + x)] > 96; }
      else { W = o.w; H = o.h; inside = (x, y) => o.ids[y * W + x] === id; }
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
  // Paint's Object: a click puts what is under it into the mask (app.js selectObject); the pointer outlines it
  const objecting = () => tool === 'select' || (tool === 'brush' && shape === 'object');
  // the shape the press so far makes (frame fractions), or null while it is too small to be one
  function shapeOf(d) {
    const W = app.canvas.width, H = app.canvas.height, [x0, y0] = d.a, [x1, y1] = d.b, dx = (x1 - x0) * W, dy = (y1 - y0) * H;
    if (shape === 'object') return null;           // (a click, not a drawn shape)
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
    if (shape === 'object') { app.selectObject(...d.b); return; }
    const sh = shapeOf(d);
    if (!sh) { app.toast('Drag farther', 1500); return; }
    const r = region(), nm = SHAPES.find((x) => x.id === shape).name;   // a mask this shape starts is named after it
    if (!r) ensureRegion(nm); else if (r.fresh && r.name === 'Brush') r.name = nm;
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
          const b = el('button', { type: 'button', className: 'tool', title: sh.hint }, [svg(sh.icon, 14), el('span', { textContent: sh.name })]);
          b.setAttribute('aria-label', sh.name); b.setAttribute('aria-pressed', String(sh.id === shape));
          b.addEventListener('click', () => { shape = sh.id; draft = null; preview(); render(); });
          bar.append(b);
        }
        kids.push(bar);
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
  const thumbs = new WeakMap(), worldThumbs = new WeakMap();   // filters by the empty scene they show; image worlds by the world
  function styleThumb(i) {
    const w = S.worlds[i];
    let cache = worldThumbs, key = w;
    if (!w.img) {                                   // (a filter's picture is of this empty scene: a new video makes new tiles)
      if (!S.plateData) return null;
      if (!thumbs.has(S.plateData)) thumbs.set(S.plateData, new Map());
      cache = thumbs.get(S.plateData); key = w.name;
    }
    if (!cache.has(key)) {
      let c = null;
      if (w.img) { c = el('canvas', { width: 96, height: 72 }); try { c.getContext('2d').drawImage(w.img, 0, 0, 96, 72); } catch { /* not yet */ } }
      else c = app.filterThumb(i);
      if (!c) return null;
      cache.set(key, c);
    }
    const c = el('canvas', { width: 96, height: 72 }); c.getContext('2d').drawImage(cache.get(key), 0, 0);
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
    const grid = el('div', { className: 'gal', role: 'group', ariaLabel: 'Preset styles' });
    for (const g of ['generated', 'filter', 'yours']) {
      if (g === 'yours' && !YOUR_IMAGES) continue;
      for (const i of groups.get(g) || []) {
        const name = S.worlds[i].name, thumb = styleThumb(i), pic = !!thumb;
        const b = el('button', { type: 'button', className: 'sw' + (pic ? '' : ' txt') },
          [thumb, el('span', { textContent: name }), g === 'filter' ? el('i', { className: 'tag', textContent: 'filter' }) : null]);
        b.setAttribute('aria-pressed', String(i === selected));
        b.title = `${app.displayName(i)} · ${GROUPS[g]}`;
        if (!pic) b.style.background = `linear-gradient(135deg, ${colourOf(i)}55, var(--field))`;
        b.addEventListener('click', () => { app.preview(null); pick(i); });
        b.addEventListener('mouseenter', () => app.preview(i));         // try it on the selected thing
        b.addEventListener('mouseleave', () => app.preview(null));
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
  // The gallery previews always use the scene atlas, independently of the selected object's mask.
  function previewImage(style) {
    const src = style.preview || style.src;
    if (!morphThumbs.has(src)) {
      const image = new Image();
      image.decoding = 'async';
      image.src = src;
      morphThumbs.set(src, image.decode().then(() => image, () => null));
    }
    return morphThumbs.get(src);
  }
  function morphTile(id, r, key, style) {
    const picture = el('canvas', { width: 128, height: 96 });
    const context = picture.getContext('2d');
    const button = el('button', { type: 'button', className: 'sw adain-swatch', ariaLabel: style.label,
                                  title: `${style.label} · full-scene preview` },
                      [picture, el('span', { textContent: style.label })]);
    button.setAttribute('aria-pressed', String(r?.adain?.style === key));
    const last = style.samples - 1;
    let image = null, tick = 0, hover = false, focused = false, playOnLoad = false;
    function draw(frame) {
      const { width, height } = picture;
      const tile = (index) => context.drawImage(image, index % style.columns * width,
        Math.floor(index / style.columns) * height, width, height, 0, 0, width, height);
      tile(Math.floor(frame));
      if (frame % 1) { context.globalAlpha = frame % 1; tile(Math.ceil(frame)); context.globalAlpha = 1; }
    }
    function animate() {
      if (reducePreviewMotion.matches) return;
      if (!image) { playOnLoad = true; return; }
      cancelAnimationFrame(tick);
      const start = performance.now();
      draw(0);
      function step(now) {
        if (!button.isConnected) return;
        const t = Math.min(1, (now - start) / 1300);
        draw(last * t * t * (3 - 2 * t));
        if (t < 1) tick = requestAnimationFrame(step);
      }
      tick = requestAnimationFrame(step);
    }
    function rest() {
      if (hover || focused) return;
      playOnLoad = false;
      cancelAnimationFrame(tick);
      if (image) draw(last);
    }
    previewImage(style).then((asset) => {
      if (!asset || !button.isConnected) return;
      image = asset;
      picture.width = asset.naturalWidth / style.columns;
      picture.height = asset.naturalHeight / style.rows;
      draw(last);
      if (playOnLoad) animate();
    });
    button.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      hover = true; animate();
    });
    button.addEventListener('pointerleave', () => { hover = false; rest(); });
    button.addEventListener('focus', () => { if (!hover) { focused = true; animate(); } });
    button.addEventListener('blur', () => { focused = false; rest(); });
    button.addEventListener('click', () => {
      if (r?.adain?.style === key) animate();
      else chooseMorph(id, r, key);
    });
    const pending = previewSelection;
    if (pending?.id === id && pending.key === key) queueMicrotask(() => {
      if (pending !== previewSelection || !button.getClientRects().length) return;
      previewSelection = null;
      animate();
    });
    return button;
  }
  function morphGallery(id, r) {
    return el('div', { className: 'gal', role: 'group', ariaLabel: S.flux ? 'FLUX styles' : 'AdaIN styles' },
      Object.entries(S.morphStyles).map(([key, style]) => morphTile(id, r, key, style)));
  }
  function styleTabs() {
    const tabs = el('div', { className: 'seg style-mode', role: 'group', ariaLabel: 'Style type' });
    for (const [mode, name] of [['presets', 'Presets'], ['adain', 'AdaIN Morph']]) {
      const button = el('button', { type: 'button', textContent: name });
      button.setAttribute('aria-pressed', String(mode === styleMode));
      button.addEventListener('click', (event) => {
        if (styleMode === mode) return;
        styleMode = mode;
        app.preview(null);
        renderMasks();
        renderStrip();
        if (event.detail === 0) {
          const view = $(phone.matches ? 'strip-for' : 'mask-list');
          view.querySelector('.style-mode [aria-pressed=true]')?.focus();
        }
      });
      tabs.append(button);
    }
    return tabs;
  }
  // Paint's worlds: what the next stroke paints with. The selected mask's world is shown chosen; another
  // world starts a new mask in it (a mask not yet painted just changes world). A mask's world is changed in
  // its settings, under Select.
  function renderWorlds() {
    const box = $('world-grid'); if (!box) return;
    const r = region();
    $('worlds-for').textContent = r ? r.name : '';
    box.replaceChildren(...gallery(r ? r.world : -1, paintWorld));
  }
  function paintWorld(i) {
    if (busy()) return;
    const r = region();
    if (r && r.world === i) return;
    if (r && r.fresh) { setRegion({ world: i }); app.setWorld(i, true); return; }
    startMask(i);
  }
  // a phone has no panel: a strip of small tiles under the picture gives the selected thing a world (with
  // nothing selected the tiles wait for a tap on the picture). Drawn only when what it shows changes.
  const phone = matchMedia(PHONE);
  let stripFor = '';
  function renderStrip() {
    const box = $('strip-tiles'); if (!box || !phone.matches) return;
    const r = region(), canMorph = isObjMask(r) && S.morphStyles;
    const key = `${S.scene}:${S.worlds.length}:${!!S.plate}:${!!S.exporting}:${styleMode}:${openObj}:${r ? `${r.id}:${r.world}:${r.name}:${r.adain?.style || ''}` : ''}`;
    if (key === stripFor) return;
    stripFor = key;
    const label = $('strip-for');
    const title = el('span', { textContent: r?.name || (S.flux && S.objects?.names[openObj]) || 'Tap something in the picture first' });
    label.replaceChildren(title);
    if (S.flux && (canMorph || !r)) {
      const id = canMorph ? +r.obj.slice(1) : openObj;
      label.classList.toggle('idle', id == null);
      box.replaceChildren(...(id == null ? [] : [morphGallery(id, r)]));
      if (S.exporting) box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      return;
    }
    if (canMorph) label.append(styleTabs());
    label.classList.toggle('idle', !r);
    const grid = canMorph && styleMode === 'adain' ? morphGallery(+r.obj.slice(1), r) : gallery(r ? r.world : -1, (i) => {
      const q = region(); if (!q || S.exporting) return;
      setMaskWorld(q.id, i); app.toast(`${q.name} → ${app.displayName(i)}`, 1500);
    })[0];
    for (const b of grid.children) b.disabled = !r || !!S.exporting;   // (nothing changes while exporting)
    box.replaceChildren(grid);
    const on = grid.querySelector('[aria-pressed=true]');   // (its world in view)
    if (on && (on.offsetLeft < box.scrollLeft || on.offsetLeft + on.offsetWidth > box.scrollLeft + box.clientWidth)) {
      box.scrollLeft = on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
    }
  }
  phone.addEventListener('change', renderStrip);   // (a window narrowed to a phone's width)
  // a mask's settings: its world, and its edge (sharp: a cut; softer: the world grows out of the scene)
  function keyList(r) {
    const rows = r.keys.map((k, i) => {
      const go = el('button', { type: 'button', className: 'kt', textContent: fmt(k.t), title: 'Go there' });
      go.addEventListener('click', () => seek(k.t + 0.01));
      const dot = el('i', { className: 'dot' }); dot.style.background = k.w < 0 ? 'transparent' : colourOf(k.w);
      const row = el('div', { className: 'key' }, [go, dot, el('span', { className: 'kn', textContent: k.w < 0 ? 'As filmed' : app.displayName(k.w) })]);
      if (i > 0) {
        const x = el('button', { type: 'button', className: 'kx', textContent: '✕', title: 'Remove this change' });
        x.addEventListener('click', () => removeKey(r, i)); row.append(x);
      }
      return row;
    });
    return el('div', { className: 'keys' }, [el('label', { textContent: 'Over time' }), ...rows]);
  }
  function chooseMorph(id, r, key) {
    if (busy()) return;
    const current = r?.adain;
    if (current?.style === key) return;
    previewSelection = { id, key };
    const duration = 1.6;
    const start = S.flux && Number.isFinite(S.video?.duration)
      ? Math.min(timeNow(), Math.max(0, S.video.duration - duration))
      : timeNow();
    // Keep the saved 'adain' field readable by older scene links. It stores timing for either renderer.
    const morph = { start, duration, ...current, style: key };
    if (r) edit(() => { r.adain = morph; r.keys = null; r.world = -1; delete r.people; });
    else {
      const name = S.objects.names[id];
      const mask = makeMask({ world: -1, name: name.charAt(0).toUpperCase() + name.slice(1), obj: `o${id}`,
                              shape: { kind: 'object', id }, adain: morph });
      selectMask(mask.id);
    }
  }
  function morphProps(r) {
    const current = r?.adain;
    const settings = [];
    if (current) {
      const credit = S.morphStyles[current.style]?.credit;
      if (credit) {
        const source = el('a', { href: credit.source, target: '_blank', rel: 'noopener noreferrer',
                                 textContent: `${credit.title} by ${credit.creator}` });
        const license = el('a', { href: credit.license_url, target: '_blank', rel: 'noopener noreferrer',
                                  textContent: credit.license });
        const institution = credit.institution ? ` (${credit.institution})` : '';
        settings.push(el('p', { className: 'adain-credit', title: credit.changes || '' },
                         ['Reference ', source, institution, ' · ', license]));
      }
      const seconds = (key, label, min, max) => {
        const input = el('input', { type: 'number', className: 'dd', min, max, step: 0.01,
                                    value: current[key].toFixed(2), ariaLabel: label });
        input.addEventListener('change', () => {
          if (busy()) return;
          const value = input.valueAsNumber;
          if (Number.isFinite(value)) edit(() => { r.adain = { ...r.adain, [key]: Math.min(max, Math.max(min, value)) }; });
          else input.value = r.adain[key].toFixed(2);
        });
        return field(label, input);
      };
      const setStart = el('button', { type: 'button', className: 'kt', textContent: 'Start at playhead' });
      setStart.addEventListener('click', () => { if (!busy()) edit(() => { r.adain = { ...r.adain, start: timeNow() }; }); });
      const duration = S.video?.duration;
      const end = Number.isFinite(duration) ? duration : 60;
      settings.push(seconds('start', 'Start (s)', 0, end), seconds('duration', 'Duration (s)', 0.05, end), setStart);
    }
    return settings;
  }
  function maskProps(r) {
    const kids = [];
    if (isObjMask(r) && S.morphStyles) {
      if (S.flux) return [...morphProps(r), morphGallery(+r.obj.slice(1), r)];
      kids.push(styleTabs());
      if (styleMode === 'adain') return [...kids, ...morphProps(r), morphGallery(+r.obj.slice(1), r)];
    }
    kids.push(...(r.keys ? [keyList(r)] : []), ...gallery(styleNow(r), (i) => setMaskWorld(r.id, i)));
    if (r.adain) return kids;
    // one slider: at Sharp the mask is a cut; past it, a soft edge (Morph) that widens toward Soft
    const word = (v) => (v <= 0 ? 'Sharp' : v < 0.5 ? 'Soft' : 'Softer');
    const v0 = r.grow ? (r.soft - EDGE.min) / (EDGE.max - EDGE.min) * 0.95 + 0.05 : 0;
    const out = el('output', { className: 'num', textContent: word(v0) });
    let before = null;
    const edge = slider({ min: 0, max: 1, step: 0.01, value: v0, label: 'Edge',
      oninput: (v) => {
        if (!before) before = snapshot();
        const grow = v >= 0.05;
        if (grow) { r.soft = EDGE.min + (EDGE.max - EDGE.min) * (v - 0.05) / 0.95; painting.setSoft(r.id, r.soft); }
        r.grow = grow;                                 // (the engine reads it every frame; no re-render mid-drag)
        out.textContent = word(grow ? v : 0); S.pwStale = true;
      },
      onchange: () => {
        if (before) { hist.push({ kind: 'masks', before, after: snapshot(), strokes: 0 }); redos.length = 0; before = null; scheduleSave(); }
      } });
    edge.title = 'Sharp: a clean cut. Soft: the world grows out of the filmed scene.';
    kids.push(field('Edge', edge, out));
    return kids;
  }
  function thumb(r, id = null) {
    const c = el('canvas', { width: 40, height: 30, className: 't' });
    // the empty scene, dimmed, and the mask over it in its style's colour (an object with no world: in white)
    const x = c.getContext('2d'), m = r && painting.masks.get(r.id);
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
    } else if (id != null && S.objects) {
      const o = S.objects, img = x.getImageData(0, 0, 40, 30);
      for (let j = 0; j < 30; j++) for (let i = 0; i < 40; i++) {
        if (o.ids[Math.floor((j + 0.5) * o.h / 30) * o.w + Math.floor((i + 0.5) * o.w / 40)] !== id) continue;
        const q = 4 * (j * 40 + i); img.data[q] = img.data[q + 1] = img.data[q + 2] = 235; img.data[q + 3] = 255;
      }
      x.putImageData(img, 0, 0);
    }
    return c;
  }
  // The one list: every object of the still scene (the scene's parts), each Real until given a world, then
  // the masks painted by hand. What moves is not listed: it always stays as filmed.
  let presentFor = null, presentIds = [];               // the objects in the frame, for this parts map
  function stillObjects() {
    const o = S.objects; if (!o) return [];
    if (presentFor !== o) {
      const n = new Uint32Array(256); for (let i = 0; i < o.ids.length; i++) n[o.ids[i]]++;
      presentIds = Object.keys(o.names).map(Number).filter((k) => n[k] > 0 && app.stillObject(k)); presentFor = o;
    }
    return presentIds;
  }
  function objRow(id) {
    const o = S.objects, key = `o${id}`, open = openObj === id;
    const row = el('div', { className: 'row' + (open ? ' on' : '') + (key === hovered ? ' hot' : '') });
    row.dataset.id = key;
    row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(open));
    const name = o.names[id].charAt(0).toUpperCase() + o.names[id].slice(1);
    row.append(el('span', { className: 'eye' }), thumb(null, id), el('span', { className: 'n', textContent: name }),
      el('span', { className: 's', textContent: 'Real' }), svg(open ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6', 14));
    row.addEventListener('click', () => { if (open) deselect(); else { dropFresh(); S.region = null; S.object = null; openObj = id; changed(false); } });
    row.addEventListener('mouseenter', () => { if (tool === 'select') setHover(key); });
    row.addEventListener('mouseleave', () => setHover(null));
    if (!open) return [row];
    const settings = S.morphStyles && !S.flux ? [styleTabs()] : [];
    if (S.flux || (S.morphStyles && styleMode === 'adain')) settings.push(morphGallery(id, null));
    else settings.push(...gallery(-1, (i) => {
      if (busy()) return;
      const r = app.giveObject(id, i); if (!r) return;
      selectMask(r.id); app.toast(`${r.name} → ${app.displayName(i)}`, 1500);
    }));
    const drop = el('div', { className: 'drop pb' }, settings);
    return [row, drop];
  }
  function renderMasks() {
    const box = $('mask-list'); if (!box) return;
    const ids = stillObjects(), byObj = new Map(S.regions.filter((r) => r.obj).map((r) => [r.obj, r]));
    const others = S.regions.filter((r) => !(r.obj && /^o\d+$/.test(r.obj) && ids.includes(+r.obj.slice(1)))).reverse();
    if ($('list-count')) $('list-count').textContent = ids.length ? String(ids.length) : '';
    if (!ids.length && !others.length) {
      box.replaceChildren(el('div', { className: 'empty' }, [el('p', { className: 'hint', textContent: 'Paint anything to give it a world.' })])); return;
    }
    box.replaceChildren(...ids.flatMap((id) => (byObj.get(`o${id}`) ? maskRow(byObj.get(`o${id}`)) : objRow(id))),
      ...others.flatMap(maskRow));
  }
  function maskRow(r) {
    {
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
      const n = r.keys ? r.keys.length - 1 : 0;
      const style = el('span', { className: 's', textContent: r.adain ? S.morphStyles?.[r.adain.style]?.label : n ? `Timed · ${n} change${n > 1 ? 's' : ''}` : app.displayName(r.world) + (r.people ? ' · people' : '') });
      const open = r.id === S.region;
      row.append(eye, thumb(r), name, style, svg(open ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6', 14));
      // a click opens the mask's settings under its row; a click on the open one closes them
      row.addEventListener('click', () => { if (renaming !== r.id) { if (open) deselect(); else selectMask(r.id); } });
      row.addEventListener('mouseenter', () => { if (tool === 'select') setHover(r.id); });
      row.addEventListener('mouseleave', () => setHover(null));
      row.addEventListener('dblclick', () => { renaming = r.id; render(); });
      row.addEventListener('contextmenu', (e) => { e.preventDefault(); selectMask(r.id); openMenu(e.clientX, e.clientY, r); });
      if (!open) return [row];
      const timedOff = S.timed && isObjMask(r) && !r.adain;
      const del = el('button', { type: 'button', className: 'del', textContent: timedOff ? 'Back to filmed from here' : isObjMask(r) ? 'Back to filmed' : 'Delete' });
      del.addEventListener('click', () => (timedOff ? timedKey(r, -1) : deleteMask(r.id)));
      const drop = el('div', { className: 'drop pb' }, [...maskProps(r), del]);
      return [row, drop];
    }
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
      const o = { ...S.objDefault, ...(S.objSet.get(id) || {}), ...patch };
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
    const o = S.objSet.get(id) || S.objDefault;
    if (o.mode === 'real') return el('span', { className: 's', textContent: 'Real' });
    if (o.mode === 'world' && S.worlds[o.world]) {
      const sw = el('i', { className: 'dot' }); sw.style.background = colourOf(o.world);
      return el('span', { className: 's' }, [sw, el('span', { textContent: app.displayName(o.world) })]);
    }
    return el('span', { className: 's', textContent: 'Default' });
  }
  function objProps(o) {
    const cur = { ...S.objDefault, ...(S.objSet.get(o.id) || {}) }, kids = [];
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
  addEventListener('pointerdown', (e) => { if (!e.target.closest('.menu') && !e.target.closest('#scene-btn, #b-share')) closeMenus(); });

  // ---------------------------------------------------------------- top bar
  // Share: Copy link (the worlds clicks made), or Export video (the video, or before & after stacked for
  // phones). While an export runs (or waits to be saved), the button stops (or saves) it.
  function shareMenu() {
    if (S.exporting || S.unsaved || S.exportWait) { app.exportClip(); return; }   // (Stop, Save, or stop waiting for the objects)
    const wasOpen = !!document.querySelector('.menu.share');
    closeMenus(); if (wasOpen) return;
    const m = el('div', { className: 'menu share', role: 'menu' });
    const item = (label, fn, tip) => {
      const b = el('button', { type: 'button', role: 'menuitem', textContent: label });
      if (fn) b.addEventListener('click', fn); else { b.disabled = true; b.title = tip; }
      m.append(b); return b;
    };
    const place = () => {
      const r = $('b-share').getBoundingClientRect();
      m.style.left = `${Math.max(8, r.right - m.getBoundingClientRect().width)}px`; m.style.top = `${r.bottom + 4}px`;
      m.querySelector('button:not(:disabled)').focus();
    };
    item('Copy link', () => { closeMenus(); share(); });
    if (app.canSave()) {
      // Export video: a flyout beside the menu (hover or click) with what to export; picking one starts it
      const ex = item('Export video', () => fly(true));
      ex.classList.add('sub'); ex.setAttribute('aria-haspopup', 'menu');
      let f = null;
      const fly = (on) => {
        if (!on) { if (f) { f.remove(); f = null; ex.removeAttribute('aria-expanded'); } return; }
        if (f) return;
        f = el('div', { className: 'menu', role: 'menu' });
        for (const [label, opts, len] of [['Video', {}, ''], ['Before & after', { stack: true }, '']]) {
          const b = el('button', { type: 'button', role: 'menuitem' }, [el('span', { textContent: label }), len ? el('span', { className: 'len', textContent: len }) : null]);
          b.addEventListener('click', () => { closeMenus(); app.exportClip(opts); });
          f.append(b);
        }
        document.body.append(f); ex.setAttribute('aria-expanded', 'true');
        // to the left of the menu (Share is at the right edge), level with the item; below it when there is no room
        const mr = m.getBoundingClientRect(), ir = ex.getBoundingClientRect(), fw = f.getBoundingClientRect().width;
        if (mr.left - fw - 4 >= 8) { f.style.left = `${mr.left - fw - 4}px`; f.style.top = `${ir.top - 5}px`; }
        else { f.style.left = `${Math.max(8, mr.right - fw)}px`; f.style.top = `${mr.bottom + 4}px`; }
      };
      ex.addEventListener('mouseenter', () => fly(true));
      ex.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { fly(true); f.querySelector('button:not(:disabled)').focus(); e.preventDefault(); } });
      for (const b of m.querySelectorAll('button')) if (b !== ex) b.addEventListener('mouseenter', () => fly(false));
    }
    document.body.append(m);
    place();
  }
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
    // only what needs saying: a failure (saving is quiet; the clip always loops)
    s.textContent = saveState === 'failed' ? 'Not saved' : '';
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
    const x = $('b-share'), lbl = $('share-label');
    if (x && lbl) {
      const small = phone.matches;                    // (a phone's header is narrow)
      lbl.textContent = S.exporting ? `${small ? '' : 'Exporting '}${Math.round(100 * (S.exportProgress || 0))}% · Stop`
        : S.unsaved ? (small ? 'Save' : 'Save video') : 'Share';
      x.setAttribute('aria-pressed', String(!!S.exporting));
      x.setAttribute('aria-haspopup', S.exporting || S.unsaved ? 'false' : 'menu');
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
    renderKeys();
  }
  // the selected mask's timed changes on the timeline: a span in each style's colour, a mark where it changes
  let keysFor = '';
  function renderKeys() {
    const track = $('track'), v = S.video; if (!track) return;
    const r = region(), d = v && isFinite(v.duration) ? v.duration : 0;
    const key = r && (r.keys || r.adain) && d ? `${d}:${JSON.stringify(r.adain || r.keys)}` : '';
    if (key === keysFor) return;
    keysFor = key;
    let lane = $('keylane');
    if (!lane) { lane = el('div', { id: 'keylane' }); track.append(lane); }
    lane.replaceChildren();
    if (!key) return;
    if (r.adain) {
      const { start, duration, style } = r.adain;
      const seg = el('div', { className: 'seg', title: `${S.morphStyles?.[style]?.label || 'Style'} · ${fmt(start)}–${fmt(start + duration)}` });
      Object.assign(seg.style, { left: `${100 * start / d}%`, width: `${100 * Math.max(0, Math.min(d - start, duration)) / d}%`,
                                 background: 'var(--accent)' });
      const mark = el('button', { type: 'button', className: 'mk', title: 'Go to the start of the style morph' });
      mark.style.left = `${100 * start / d}%`;
      mark.addEventListener('pointerdown', (e) => e.stopPropagation());
      mark.addEventListener('click', () => seek(start));
      lane.append(seg, mark);
      return;
    }
    r.keys.forEach((k, i) => {
      const t1 = i + 1 < r.keys.length ? r.keys[i + 1].t : d;
      if (k.w >= 0) {
        const seg = el('div', { className: 'seg', title: `${app.displayName(k.w)} ${fmt(k.t, false)}–${fmt(t1, false)}` });
        Object.assign(seg.style, { left: `${100 * k.t / d}%`, width: `${100 * (t1 - k.t) / d}%`, background: colourOf(k.w) });
        lane.append(seg);
      }
      if (i > 0) {
        const mk = el('button', { type: 'button', className: 'mk', title: `${k.w < 0 ? 'As filmed' : app.displayName(k.w)} at ${fmt(k.t)}` });
        mk.style.left = `${100 * k.t / d}%`;
        mk.addEventListener('pointerdown', (e) => e.stopPropagation());
        mk.addEventListener('click', () => seek(k.t + 0.01));
        lane.append(mk);
      }
    });
  }
  // a dot on the timeline wherever someone crossed into a world (in its colour); a click jumps just before it
  function renderCrossings() {
    const lane = $('playhead-box'), v = S.video; if (!lane || !v || !isFinite(v.duration)) return;
    for (const d of lane.querySelectorAll('.cross')) d.remove();
    for (const c of S.crossLog || []) {
      const b = el('button', { type: 'button', className: 'cross', title: `Someone crosses into ${app.displayName(c.world)} (${fmt(c.t, false)})` });
      b.style.left = `${100 * c.t / v.duration}%`; b.style.background = colourOf(c.world);
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      b.addEventListener('click', (e) => { e.stopPropagation(); seek(c.t - 1.2); if (S.video.paused) S.video.play().catch(() => {}); });
      lane.append(b);
    }
  }
  function seek(t) { const v = S.video; if (v && isFinite(v.duration) && !S.exporting) v.currentTime = Math.min(v.duration, Math.max(0, t)); }
  function togglePlay() {
    const v = S.video; if (!v || S.exporting) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
  }
  // Compare: the filmed clip left of a handle, the painted result right of it (the shader draws it, so
  // Export keeps it); the handle drags
  // (turned on, the handle sweeps in from the right edge, so the filmed clip is seen taking over)
  let sweep = 0;
  function compare() {
    const on = S.split == null;
    if (on && S.layers) how(false);
    $('b-compare').setAttribute('aria-pressed', String(on));
    if (!on) { S.split = null; return; }
    const t0 = performance.now(), to = 0.35, id = ++sweep;
    const step = () => {
      if (S.split == null || id !== sweep) return;     // (off, or the handle grabbed)
      const u = Math.min(1, (performance.now() - t0) / 700);
      S.split = 0.98 + (to - 0.98) * (1 - (1 - u) ** 3);
      if (u < 1) requestAnimationFrame(step);
    };
    S.split = 0.98; requestAnimationFrame(step);
  }
  // How it works: the filmed frame, the empty scene, one world, the people and the result, side by side
  function how(on) {
    app.toggleLayers(on);
    if (S.layers && S.split != null) compare();       // (one view at a time)
    $('b-how').setAttribute('aria-pressed', String(!!S.layers));
  }
  // Present (P): the picture alone, full screen, for a projector (page.html's body.present); leaving full
  // screen (the browser's own Esc) leaves it too. Returns whether it changed.
  function present(on = !document.body.classList.contains('present')) {
    if (on === document.body.classList.contains('present')) return false;
    if (on && busy()) return false;                   // (it would hide the export's progress and Stop)
    document.body.classList.toggle('present', on);
    if (on) { document.documentElement.requestFullscreen?.().catch(() => {}); app.toast('Present: P or Esc to leave', 1600); }
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    return true;
  }
  addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) present(false); });
  function placeSplit() {
    const sp = $('split'); if (!sp) return;
    sp.hidden = S.split == null; if (sp.hidden) return;
    const c = app.canvas;
    Object.assign(sp.style, { left: `${c.offsetLeft}px`, top: `${c.offsetTop}px`, width: `${c.offsetWidth}px`, height: `${c.offsetHeight}px` });
    sp.querySelector('i').style.left = `${100 * S.split}%`;
  }
  function tick() {
    requestAnimationFrame(tick);
    outline(); placeSplit(); objOutline(); objSpan();
    const v = S.video; if (!v) return;
    const d = isFinite(v.duration) ? v.duration : 0;
    if (d && rulerFor !== d) { buildRuler(); renderTop(); renderCrossings(); }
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
    // the panel follows the tool: Select, the objects; Paint, its shapes and the worlds; Eraser,
    // only its own settings
    for (const [id, on] of [['masks-view', tool === 'select'], ['worlds-view', tool === 'brush']]) {
      if ($(id)) $(id).hidden = !on;
    }
    renderTool(); if (tool === 'brush') renderWorlds(); renderMasks(); renderObjects(); renderTop(); renderStrip(); renderKeys();
    if ($('b-timed')) $('b-timed').setAttribute('aria-pressed', String(!!S.timed));
  }
  function bind() {
    const on = (id, ev, fn) => { if ($(id)) $(id).addEventListener(ev, fn); };
    on('b-undo', 'click', undo); on('b-redo', 'click', redo);
    on('b-surprise', 'click', () => { const n = app.surprise(); if (n) app.toast('Surprise!', 1200); });
    on('b-share', 'click', shareMenu);
    on('b-loop', 'click', () => { if (S.video) S.video.loop = !S.video.loop; });
    on('b-timed', 'click', () => setTimed());
    // a button clicked with the mouse lets go of the focus, so Space plays and pauses again (the keyboard keeps it)
    addEventListener('pointerup', (e) => {
      const b = e.pointerType === 'mouse' && e.target.closest && e.target.closest('header button, #timeline button, .cross');
      if (b) setTimeout(() => b.blur());
    });
    on('b-compare', 'click', compare);
    on('b-how', 'click', () => how());
    const knob = $('split') && $('split').querySelector('i');
    if (knob) {
      let drag = false;
      knob.addEventListener('pointerdown', (e) => { drag = true; sweep++; knob.setPointerCapture(e.pointerId); e.preventDefault(); });
      knob.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const c = app.canvas.getBoundingClientRect();
        S.split = Math.min(0.98, Math.max(0.02, (e.clientX - c.left) / c.width));
      });
      knob.addEventListener('pointerup', () => { drag = false; });
    }
    on('scene-btn', 'click', sceneMenu);
    on('b-play', 'click', togglePlay);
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
    app.canvas.addEventListener('dblclick', (e) => { if (!document.querySelector('.menu')) roll(...app.toFrame(e)); });
    // scroll over the thing just clicked (the selected mask): its worlds one by one (down the next, up the one
    // before). A trackpad's stream of small steps adds up, at most ~6 a second.
    let wheel = 0, wheelT = 0;
    app.canvas.addEventListener('wheel', (e) => {
      if (tool !== 'select' || S.exporting || S.layers) return;
      const [x, y] = app.toFrame(e), top = painting.top(x, y), r = top.v > 0.5 && app.regionOf(top.world);
      if (!r || r.hidden || r.id !== S.region) return;   // (only what was clicked: a stray scroll changes nothing)
      e.preventDefault();
      wheel += e.deltaY;
      if (Math.abs(wheel) < 60 || performance.now() - wheelT < 160) return;
      const d = Math.sign(wheel); wheel = 0; wheelT = performance.now();
      const o = app.visualOrder(), w = o[(o.indexOf(r.world) + d + o.length) % o.length];
      setMaskWorld(r.id, w); app.toast(`${r.name} → ${app.displayName(w)}`, 1200);
    }, { passive: false });
    requestAnimationFrame(tick);
  }
  function key(e) {
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (e.target instanceof HTMLButtonElement && (k === ' ' || k === 'enter')) return;
    if (mod && k === 'z') { (e.shiftKey ? redo : undo)(); e.preventDefault(); return; }
    if (mod && k === 'y') { redo(); e.preventDefault(); return; }
    if (mod) return;
    if (k === 'escape' && S.layers) { how(false); return; }
    if (k === 'escape' && S.split != null) { compare(); return; }
    if (k === 'escape') { if (!closeMenus() && !present(false)) { toolSet('select'); if (S.region) deselect(); } return; }
    // How it works, one layer at a time (-1 the grid); a clicker sends PageDown and PageUp
    const step = { arrowright: 1, pagedown: 1, arrowleft: -1, pageup: -1 }[k], n = S.layers && app.layerCount() + 1;
    if (step && n) { S.layer = (S.layer + 1 + step + n) % n - 1; e.preventDefault(); return; }
    const t = TOOLS.find((x) => x.key.toLowerCase() === k);
    if (t) { toolSet(t.id); return; }
    if (k === ' ') { togglePlay(); e.preventDefault(); }
    else if (e.key === '[') app.setBrush(S.brush.r / 1.2);
    else if (e.key === ']') app.setBrush(S.brush.r * 1.2);
    else if (k === 'n') addMask();
    else if (k === 't') setTimed();
    else if (k === 'c') compare();
    else if (k === 'h') how();
    else if (k === 'p') present();
    else if (k === 'pagedown' && document.body.classList.contains('present')) togglePlay();
    else if ((e.key === 'Delete' || e.key === 'Backspace') && S.region) deleteMask(S.region);
    else if (k >= '1' && k <= '9') { const o = app.visualOrder(); if (o[+k - 1] != null) useWorld(o[+k - 1]); }
  }

  bind();
  render();
  return { render, renderTool, renderTop, key, sceneLoaded, ensureRegion, stroked, useWorld, undo, redo, addMask, deleteMask, hover,
    objectsReady, objectsChanged, depthChanged, selectObject, setObj,
    renderCrossings, shaping, shapeStart, shapeMove, shapeEnd, objecting, setPeople, maskFor, makeMask, setMaskWorld, clearMasks, flushSave, group,
           selectMask, deselect, pick, present, phone: () => phone.matches, yourImages: YOUR_IMAGES, setTool: toolSet, get tool() { return tool; } };
}
