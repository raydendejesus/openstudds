// Draws the map to a PNG so the AI can see what it built. Small software renderer, no libraries.
import zlib from 'node:zlib';
import { isA } from './project.js';
import { rotationMatrix } from './rbxlx.js';

const PANEL = 512;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Unit shapes as lists of triangles, matching how the app and Roblox shape them.
function solid(v, f) { return f.map((t) => t.map((i) => v[i])); }
const CUBE = [[-.5, -.5, -.5], [.5, -.5, -.5], [.5, -.5, .5], [-.5, -.5, .5], [-.5, .5, -.5], [.5, .5, -.5], [.5, .5, .5], [-.5, .5, .5]];
const SHAPES = {
  Block: solid(CUBE, [[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6], [0, 4, 5], [0, 5, 1], [1, 5, 6], [1, 6, 2], [2, 6, 7], [2, 7, 3], [3, 7, 4], [3, 4, 0]]),
  Wedge: solid([[-.5, -.5, -.5], [.5, -.5, -.5], [.5, -.5, .5], [-.5, -.5, .5], [-.5, .5, .5], [.5, .5, .5]], [[0, 1, 2], [0, 2, 3], [3, 2, 5], [3, 5, 4], [0, 4, 5], [0, 5, 1], [0, 3, 4], [1, 5, 2]]),
  CornerWedge: solid([[-.5, -.5, -.5], [.5, -.5, -.5], [.5, -.5, .5], [-.5, -.5, .5], [.5, .5, -.5]], [[0, 1, 2], [0, 2, 3], [0, 4, 1], [1, 4, 2], [2, 4, 3], [3, 4, 0]]),
  Cylinder: [], Ball: [],
};
for (let i = 0; i < 16; i++) {
  const [a, b] = [i, i + 1].map((n) => (n / 16) * Math.PI * 2);
  const p = (x, t) => [x, Math.cos(t) * .5, Math.sin(t) * .5];
  SHAPES.Cylinder.push([p(-.5, a), p(.5, a), p(.5, b)], [p(-.5, a), p(.5, b), p(-.5, b)], [[-.5, 0, 0], p(-.5, a), p(-.5, b)], [[.5, 0, 0], p(.5, b), p(.5, a)]);
}
for (let i = 0; i < 12; i++) for (let j = 0; j < 8; j++) {
  const p = (u, v) => { const th = (u / 12) * Math.PI * 2, ph = (v / 8) * Math.PI; return [Math.sin(ph) * Math.cos(th) * .5, Math.cos(ph) * .5, Math.sin(ph) * Math.sin(th) * .5]; };
  SHAPES.Ball.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)], [p(i, j), p(i + 1, j + 1), p(i, j + 1)]);
}

function partsOf(tree, under) {
  const out = [];
  for (const [path, t] of Object.entries(tree)) {
    if (!(under ? path === under || path.startsWith(under + '/') : path.startsWith('Workspace/')) || !isA(t.class, 'BasePart')) continue;
    const pr = t.props, alpha = 1 - (pr.Transparency || 0); if (alpha <= 0.02) continue;
    const kind = t.class === 'WedgePart' ? 'Wedge' : t.class === 'CornerWedgePart' ? 'CornerWedge' : pr.Shape === 'Ball' || pr.Shape === 'Cylinder' ? pr.Shape : 'Block';
    let size = pr.Size || [4, 1, 2];
    if (kind === 'Ball') size = Array(3).fill(Math.min(...size));
    if (kind === 'Cylinder') size = [size[0], Math.min(size[1], size[2]), Math.min(size[1], size[2])];
    const m = rotationMatrix(pr.Orientation || [0, 0, 0]), pos = pr.Position || [0, 0, 0];
    const place = (v) => { const s = [v[0] * size[0], v[1] * size[1], v[2] * size[2]]; return add(pos, [dot(m.slice(0, 3), s), dot(m.slice(3, 6), s), dot(m.slice(6, 9), s)]); };
    const hex = pr.Color || '#A3A2A5';
    out.push({ tris: SHAPES[kind].map((tri) => tri.map(place)), pos, size, alpha, neon: pr.Material === 'Neon', rgb: [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) });
  }
  return out;
}

function panel(img, width, offset, parts, corners, center, dir, upHint, closest) {
  const fwd = unit(dir.map((n) => -n)), right = unit(cross(fwd, upHint)), up = cross(right, fwd), light = unit([.45, 1, .3]);
  let reach = closest;
  for (const c of corners) { const d = sub(c, center); reach = Math.max(reach, Math.abs(dot(d, right)), Math.abs(dot(d, up))); }
  const scale = (PANEL * .47) / reach, depth = new Float64Array(PANEL * PANEL).fill(Infinity);
  const project = (p) => { const d = sub(p, center); return [PANEL / 2 + dot(d, right) * scale, PANEL / 2 - dot(d, up) * scale, dot(d, fwd)]; };
  for (const part of [...parts].sort((a, b) => (b.alpha === 1) - (a.alpha === 1))) for (const tri of part.tris) {
    let n = unit(cross(sub(tri[1], tri[0]), sub(tri[2], tri[0]))); if (dot(n, fwd) > 0) n = n.map((x) => -x);
    const shade = part.neon ? 1.1 : .55 + .5 * Math.max(0, dot(n, light));
    const col = part.rgb.map((c) => Math.min(255, c * shade));
    const [a, b, c] = tri.map(project), area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]); if (Math.abs(area) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(PANEL - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(PANEL - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + .5, py = y + .5;
      const w0 = ((b[0] - px) * (c[1] - py) - (c[0] - px) * (b[1] - py)) / area, w1 = ((c[0] - px) * (a[1] - py) - (a[0] - px) * (c[1] - py)) / area, w2 = 1 - w0 - w1;
      if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
      const z = w0 * a[2] + w1 * b[2] + w2 * c[2], i = y * PANEL + x; if (z >= depth[i]) continue;
      if (part.alpha === 1) depth[i] = z;
      const o = (y * width + x + offset) * 3;
      for (let k = 0; k < 3; k++) img[o + k] = img[o + k] * (1 - part.alpha) + col[k] * part.alpha;
    }
  }
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), sum = Buffer.alloc(4);
  let c = 0xffffffff; for (const b of body) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  len.writeUInt32BE(data.length); sum.writeUInt32BE((c ^ 0xffffffff) >>> 0);
  return Buffer.concat([len, body, sum]);
}
function png(img, w, h) {
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) img.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Returns { image (base64 PNG), note } showing two views: of the whole map, or close up on one path. */
export function renderMap(tree, under = null) {
  const parts = partsOf(tree, under), width = PANEL * 2 + 4, img = Buffer.alloc(width * PANEL * 3);
  for (let i = 0; i < img.length; i += 3) { img[i] = 191; img[i + 1] = 226; img[i + 2] = 245; }
  // Very large pieces such as seas and baseplates would shrink everything else to dots, so frame without them.
  const near = parts.filter((p) => Math.max(...p.size) < 300), framed = near.length ? near : parts;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of framed) for (const t of p.tris) for (const v of t) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
  if (!framed.length) return { image: png(img, width, PANEL).toString('base64'), note: 'The map is empty.' };
  const center = lo.map((n, k) => (n + hi[k]) / 2);
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]);
  panel(img, width, 0, parts, corners, center, [.85, .72, 1.1], [0, 1, 0], under ? 1 : 8);
  // Close up, the second view is from the side, where an outline shows best.
  if (under) panel(img, width, PANEL + 4, parts, corners, center, hi[0] - lo[0] > hi[2] - lo[2] ? [0, 0, 1] : [1, 0, 0], [0, 1, 0], 1);
  else panel(img, width, PANEL + 4, parts, corners, center, [0, 1, 0], [0, 0, -1], 8);
  for (let y = 0; y < PANEL; y++) img.fill(40, (y * width + PANEL) * 3, (y * width + PANEL + 4) * 3);
  const span = (k) => `${Math.round(lo[k])} to ${Math.round(hi[k])}`;
  return { image: png(img, width, PANEL).toString('base64'), note: `${under ? `Close-up of ${under}: left is an angled view, right is from the side.` : 'Picture of the map: left is an angled view, right is from straight above (+X is right, +Z is down).'} ${parts.length} visible parts, X ${span(0)}, Y ${span(1)}, Z ${span(2)}.` };
}

const SHOT = { w: 768, h: 512, near: .5 };
const numbers = (v) => (Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(Number(n))) ? v.map(Number) : null);
function boxOf(parts) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (const t of p.tris) for (const v of t) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
  return { lo, hi, center: lo.map((n, k) => (n + hi[k]) / 2), size: hi.map((n, k) => n - lo[k]) };
}
// Cuts off whatever is behind the camera. Points are [right, up, forward].
function clip(tri) {
  const out = [];
  for (let i = 0; i < 3; i++) {
    const a = tri[i], b = tri[(i + 1) % 3], ina = a[2] >= SHOT.near, inb = b[2] >= SHOT.near;
    if (ina) out.push(a);
    if (ina !== inb) { const k = (SHOT.near - a[2]) / (b[2] - a[2]); out.push(a.map((n, j) => n + (b[j] - n) * k)); }
  }
  return out;
}

/**
 * A photo in true perspective, as a player would see it. `from` is where the camera stands (default: a
 * player's eyes at the spawn), `lookAt` what it points at, `path` one thing to photograph.
 * Returns { image (base64 PNG), note }.
 */
export function renderPhoto(tree, { from, lookAt, path } = {}) {
  const all = partsOf(tree), img = Buffer.alloc(SHOT.w * SHOT.h * 3);
  for (let i = 0; i < img.length; i += 3) { img[i] = 191; img[i + 1] = 226; img[i + 2] = 245; }
  const done = (note) => ({ image: png(img, SHOT.w, SHOT.h).toString('base64'), note });
  if (!all.length) return done('The map is empty, so the photo shows only sky.');
  const near = all.filter((p) => Math.max(...p.size) < 300), map = boxOf(near.length ? near : all);
  const subject = path ? partsOf(tree, path) : [];
  if (path && !subject.length) return done(`There is nothing visible at ${path} to photograph.`);
  const spawn = Object.values(tree).find((t) => t.class === 'SpawnLocation')?.props.Position;
  let eye = numbers(from), target = numbers(lookAt);
  if (subject.length) {
    const b = boxOf(subject), reach = Math.max(6, Math.hypot(...b.size) * .9);
    target ??= b.center;
    eye ??= [b.center[0] + reach * .62, Math.max(5, b.center[1] + reach * .25), b.center[2] + reach * .78];
  }
  eye ??= spawn ? [spawn[0], spawn[1] + 4.5, spawn[2]] : [map.center[0], 6, map.hi[2]];
  if (!target) {
    target = [map.center[0], eye[1] - 1, map.center[2]];
    if (Math.hypot(target[0] - eye[0], target[2] - eye[2]) < 4) target = [eye[0], eye[1] - 1, eye[2] - 10]; // standing in the middle
  }
  const fwd = unit(sub(target, eye)), right = unit(cross(fwd, Math.abs(fwd[1]) > .99 ? [0, 0, -1] : [0, 1, 0])), up = cross(right, fwd), light = unit([.45, 1, .3]);
  const focal = SHOT.h / 2 / Math.tan((70 / 2) * Math.PI / 180), depth = new Float64Array(SHOT.w * SHOT.h);
  for (const part of [...all].sort((a, b) => (b.alpha === 1) - (a.alpha === 1))) for (const tri of part.tris) {
    let n = unit(cross(sub(tri[1], tri[0]), sub(tri[2], tri[0]))); if (dot(n, sub(tri[0], eye)) > 0) n = n.map((x) => -x);
    const shade = part.neon ? 1.1 : .55 + .5 * Math.max(0, dot(n, light)), col = part.rgb.map((c) => Math.min(255, c * shade));
    const shape = clip(tri.map((p) => { const d = sub(p, eye); return [dot(d, right), dot(d, up), dot(d, fwd)]; }));
    // Screen position, and 1 / distance, which (unlike distance) varies evenly across the screen.
    const flat = shape.map((p) => [SHOT.w / 2 + (p[0] / p[2]) * focal, SHOT.h / 2 - (p[1] / p[2]) * focal, 1 / p[2]]);
    for (let f = 2; f < flat.length; f++) {
      const a = flat[0], b = flat[f - 1], c = flat[f], area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]); if (Math.abs(area) < 1e-9) continue;
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(SHOT.w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(SHOT.h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + .5, py = y + .5;
        const w0 = ((b[0] - px) * (c[1] - py) - (c[0] - px) * (b[1] - py)) / area, w1 = ((c[0] - px) * (a[1] - py) - (a[0] - px) * (c[1] - py)) / area, w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const z = w0 * a[2] + w1 * b[2] + w2 * c[2], i = y * SHOT.w + x; if (z <= depth[i]) continue;
        if (part.alpha === 1) depth[i] = z;
        const o = i * 3;
        for (let k = 0; k < 3; k++) img[o + k] = img[o + k] * (1 - part.alpha) + col[k] * part.alpha;
      }
    }
  }
  const at = (p) => `[${p.map((v) => Math.round(v))}]`;
  return done(`Photo${path ? ` of ${path}` : ''} taken from ${at(eye)} looking toward ${at(target)}, as a player would see it. Writing on signs and things scripts create do not show.`);
}
