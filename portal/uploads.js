// Your own videos, remembered in this browser without the video itself: an id from the file's bytes, so
// the same video opened again (renamed or copied too) finds its masks, object settings, empty scene, pass
// and depth; and the Recent videos list (name, length, a thumbnail of the empty scene).

const RECENT = 'cross-the-line:recent', MAX = 8, MB = 1 << 20;
export const masksKey = (id) => `cross-the-line:masks:upload:${id}`;

// 16 hex digits of SHA-256 over the size and the first and last megabyte.
export async function fileId(file) {
  const head = await file.slice(0, MB).arrayBuffer();
  const tail = file.size > MB ? await file.slice(Math.max(MB, file.size - MB)).arrayBuffer() : new ArrayBuffer(0);
  const size = new TextEncoder().encode(`${file.size}:`);
  const all = new Uint8Array(size.length + head.byteLength + tail.byteLength);
  all.set(size); all.set(new Uint8Array(head), size.length); all.set(new Uint8Array(tail), size.length + head.byteLength);
  try {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
    return [...h.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {                                    // no crypto.subtle (not https): FNV-1a, two lanes
    let a = 0x811c9dc5, b = 0x01000193 ^ all.length;
    for (let i = 0; i < all.length; i++) { a = Math.imul(a ^ all[i], 0x01000193); b = Math.imul(b ^ all[i], 0x01000193) ^ (b >>> 15); }
    return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
  }
}

// The list, newest first: [{id, name, duration, thumb}].
export function recent() {
  try {
    const l = JSON.parse(localStorage.getItem(RECENT) || '[]');
    return Array.isArray(l) ? l.filter((e) => e && typeof e.id === 'string') : [];
  } catch { return []; }
}
// Put a video at the top (fields merged into what was kept); one that falls off forgets its masks.
export function remember(entry) {
  const l = recent(), old = l.find((e) => e.id === entry.id);
  const next = [{ ...old, ...entry }, ...l.filter((e) => e.id !== entry.id)];
  try {
    for (const e of next.slice(MAX)) localStorage.removeItem(masksKey(e.id));
    localStorage.setItem(RECENT, JSON.stringify(next.slice(0, MAX)));
  } catch { /* storage full or off: not remembered */ }
}

// A small JPEG of the empty scene (ImageData), for the list.
export function thumbOf(img, w = 96) {
  const src = document.createElement('canvas');
  src.width = img.width; src.height = img.height;
  src.getContext('2d').putImageData(img, 0, 0);
  const c = document.createElement('canvas');
  c.width = w; c.height = Math.max(1, Math.round(w * img.height / img.width));
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.7);
}
