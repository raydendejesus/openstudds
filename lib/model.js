// Modelling: real shapes from outlines, cross-sections, turned profiles and pipes.
// Roblox cannot take a custom mesh without uploading it, but any flat triangle can be made from two
// wedges, so every surface here is cut into triangles. It needs no uploads and works in any place.
import { ToolError, cleanPath, color, normalize, ensureParents, nameOf, isA, LIMITS } from './project.js';
import { rotationMatrix } from './rbxlx.js';

const bad = (m) => { throw new ToolError(m); };
const DEG = 180 / Math.PI, MIN = 0.05, SHELL = 0.15;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => mul(a, 1 / (len(a) || 1));
const round = (n) => Math.round(n * 10000) / 10000 || 0;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

const num = (v, what, fallback) => { if (v == null && fallback !== undefined) return fallback; const n = Number(v); if (!Number.isFinite(n) || Math.abs(n) > 100000) bad(`${what} must be a number`); return n; };
const vec = (v, what, fallback) => { if (v == null && fallback) return fallback; if (!Array.isArray(v) || v.length !== 3) bad(`${what} must be a list of 3 numbers`); return v.map((x) => num(x, what)); };
const list2 = (v, what, min, max) => {
  if (!Array.isArray(v) || v.length < min || v.length > max) bad(`${what} must be a list of ${min} to ${max} [a,b] pairs`);
  return v.map((p) => { if (!Array.isArray(p) || p.length !== 2) bad(`${what} must be a list of [a,b] pairs`); return [num(p[0], what), num(p[1], what)]; });
};

/** Roblox Orientation in degrees for a rotation whose local axes are x, y and z. */
export function orientationOf(x, y, z) {
  const m = [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]], rx = Math.asin(clamp(-m[5], -1, 1));
  const gimbal = Math.abs(m[5]) > 0.999999;
  return [rx, gimbal ? Math.atan2(-m[6], m[0]) : Math.atan2(m[2], m[8]), gimbal ? 0 : Math.atan2(m[3], m[4])].map((a) => round(a * DEG));
}

/** The two wedges that fill triangle abc, `thick` studs deep and centred on it. */
export function triangle(a, b, c, thick) {
  // Stand the triangle on its longest side, so the height line from the far corner lands inside it.
  const sides = [[a, b, c], [b, c, a], [c, a, b]].sort((p, q) => len(sub(q[1], q[0])) - len(sub(p[1], p[0])));
  const [p, q, top] = sides[0], base = sub(q, p); if (len(base) < 1e-6) return [];
  const along = unit(base), foot = add(p, mul(along, dot(sub(top, p), along))), up = sub(top, foot), h = len(up);
  if (h < 0.02) return [];
  const y = unit(up), out = [];
  for (const end of [p, q]) {
    const leg = sub(end, foot), d = len(leg); if (d < 0.02) continue;
    const z = mul(leg, -1 / d), x = cross(y, z);
    out.push({ cls: 'WedgePart', size: [thick, Math.max(MIN, h), Math.max(MIN, d)], pos: add(foot, mul(add(up, leg), 0.5)), rot: orientationOf(x, y, z) });
  }
  return out;
}

/** Cuts a simple 2D outline into triangles (ear clipping). */
export function earClip(points) {
  const pts = points.filter((p, i) => { const q = points[(i + 1) % points.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
  if (pts.length < 3) return [];
  const side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const crosses = (a, b, c, d) => side(a, b, c) * side(a, b, d) < -1e-12 && side(c, d, a) * side(c, d, b) < -1e-12;
  pts.forEach((a, i) => { for (let j = i + 2; j < pts.length; j++) if (crosses(a, pts[i + 1], pts[j], pts[(j + 1) % pts.length])) bad('the outline crosses itself. List its corners in order around the edge'); });
  let area = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; });
  const ring = area < 0 ? [...pts].reverse() : [...pts], out = [];
  while (ring.length > 3) {
    let cut = -1;
    for (let i = 0; i < ring.length && cut < 0; i++) {
      const a = ring.at(i - 1), b = ring[i], c = ring[(i + 1) % ring.length], turn = side(a, b, c);
      if (Math.abs(turn) < 1e-9) { ring.splice(i, 1); cut = -2; break; }
      if (turn > 0 && !ring.some((p) => p !== a && p !== b && p !== c && side(a, b, p) >= -1e-9 && side(b, c, p) >= -1e-9 && side(c, a, p) >= -1e-9)) { out.push([a, b, c]); cut = i; }
    }
    if (cut === -1) bad('the outline crosses itself. List its corners in order around the edge');
    if (cut >= 0) ring.splice(cut, 1);
  }
  if (ring.length === 3 && Math.abs(side(...ring)) > 1e-9) out.push(ring);
  return out;
}

// A four-cornered face: one block when it is a true rectangle, otherwise two triangles.
function face(a, b, c, d, thick) {
  const u = sub(b, a), v = sub(d, a), lu = len(u), lv = len(v);
  if (lu > 0.02 && lv > 0.02 && Math.abs(dot(unit(u), unit(v))) < 1e-4 && len(sub(c, add(b, v))) < 1e-3) {
    const x = unit(u), y = unit(v), z = cross(x, y);
    return [{ cls: 'Part', size: [lu, lv, thick], pos: add(a, mul(add(u, v), 0.5)), rot: orientationOf(x, y, z) }];
  }
  return [...triangle(a, b, c, thick), ...triangle(a, c, d, thick)];
}

// Outline planes: which model axes the two outline numbers are, and which axis the thickness runs along.
const PLANES = { side: (a, b, t) => [t, b, a], top: (a, b, t) => [a, t, b], front: (a, b, t) => [a, b, t] };
const AXES = { x: [0, 0, 0], y: [0, 0, 90], z: [0, 90, 0] };
const cylinder = (from, to, radius) => {
  const along = sub(to, from), d = len(along); if (d < 0.02) return [];
  const x = unit(along), z = unit(cross(x, Math.abs(x[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0])), y = cross(z, x);
  return [{ cls: 'Part', shape: 'Cylinder', size: [d, radius * 2, radius * 2], pos: mul(add(from, to), 0.5), rot: orientationOf(x, y, z) }];
};

const KINDS = {
  extrude(p) {
    const plane = PLANES[p.plane || 'side']; if (!plane) bad('plane must be side, top or front');
    const width = clamp(num(p.width, 'width', 1), MIN, 2048), at = vec(p.at, 'at', [0, 0, 0]), pts = list2(p.outline, 'outline', 3, 80);
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    // A plain rectangle is just one block.
    if (pts.length === 4 && new Set(xs).size === 2 && new Set(ys).size === 2) {
      const mid = plane((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, 0);
      return [{ cls: 'Part', size: plane(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), width), pos: add(at, mid), rot: [0, 0, 0] }];
    }
    return earClip(pts).flatMap((t) => triangle(...t.map(([a, b]) => add(at, plane(a, b, 0))), width));
  },
  loft(p) {
    if (!Array.isArray(p.sections) || p.sections.length < 2 || p.sections.length > 30) bad('sections must list 2 to 30 cross-sections');
    const at = vec(p.at, 'at', [0, 0, 0]);
    const rings = p.sections.map((s) => {
      let pts = list2(s?.points, 'section points', p.mirror_points ? 2 : 3, 32);
      // With mirror_points the points are the right half, bottom to top; the left half is its reflection.
      if (p.mirror_points) pts = [...pts, ...[...pts].reverse().filter((q) => Math.abs(q[0]) > 1e-6).map(([x, y]) => [-x, y])];
      const z = num(s.z, 'section z');
      return pts.map(([x, y]) => add(at, [x, y, z]));
    });
    const n = rings[0].length; if (rings.some((r) => r.length !== n)) bad('every section needs the same number of points');
    const out = [];
    for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j < n; j++) out.push(...face(rings[i][j], rings[i][(j + 1) % n], rings[i + 1][(j + 1) % n], rings[i + 1][j], SHELL));
    if (p.open_ends !== true) for (const ring of [rings[0], rings.at(-1)]) {
      const z = ring[0][2];
      for (const t of earClip(ring.map((v) => [v[0], v[1]]))) out.push(...triangle(...t.map(([x, y]) => [x, y, z]), SHELL));
    }
    return out;
  },
  lathe(p) {
    const at = vec(p.at, 'at', [0, 0, 0]), pts = list2(p.profile, 'profile', 2, 30), sides = Math.round(clamp(num(p.sides, 'sides', 12), 4, 24)), out = [];
    if (pts.some(([r]) => r < 0)) bad('a profile radius cannot be negative');
    const point = (r, y, i) => { const a = (i / sides) * Math.PI * 2; return add(at, [Math.cos(a) * r, y, Math.sin(a) * r]); };
    const disc = (r, y, h) => { if (r > 0.02) out.push({ cls: 'Part', shape: 'Cylinder', size: [Math.max(MIN, h), r * 2, r * 2], pos: add(at, [0, y, 0]), rot: AXES.y }); };
    pts.slice(1).forEach(([r1, y1], k) => {
      const [r0, y0] = pts[k];
      if (Math.abs(r0 - r1) < 0.01) disc(r0, (y0 + y1) / 2, Math.abs(y1 - y0));       // straight: one solid cylinder
      else if (Math.abs(y0 - y1) < 0.01) disc(Math.max(r0, r1), y0, SHELL);             // flat: a lid
      else for (let i = 0; i < sides; i++) {
        const a = point(r0, y0, i), b = point(r0, y0, i + 1), c = point(r1, y1, i + 1), d = point(r1, y1, i);
        if (r0 < 0.02) out.push(...triangle(a, c, d, SHELL)); else if (r1 < 0.02) out.push(...triangle(a, b, c, SHELL)); else out.push(...face(a, b, c, d, SHELL));
      }
    });
    // Close the two ends of the shape.
    for (const [r, y] of [pts[0], pts.at(-1)]) disc(r, y, SHELL);
    return out;
  },
  tube(p) {
    const at = vec(p.at, 'at', [0, 0, 0]), radius = clamp(num(p.radius, 'radius', 0.3), 0.03, 100);
    if (!Array.isArray(p.path) || p.path.length < 2 || p.path.length > 60) bad('path must list 2 to 60 [x,y,z] points');
    const pts = p.path.map((q) => add(at, vec(q, 'path point'))), out = [];
    for (let i = 0; i + 1 < pts.length; i++) out.push(...cylinder(pts[i], pts[i + 1], radius));
    for (const q of pts.slice(1, -1)) out.push({ cls: 'Part', shape: 'Ball', size: [radius * 2, radius * 2, radius * 2], pos: q, rot: [0, 0, 0] });
    return out;
  },
};
const simple = (cls, shape) => (p) => {
  const size = vec(p.size, 'size').map((n) => clamp(Math.abs(n), MIN, 2048));
  // A cylinder's length is its first number; axis says which way it points.
  const turn = shape === 'Cylinder' && !p.rotation ? AXES[p.axis || 'x'] : vec(p.rotation, 'rotation', [0, 0, 0]);
  if (!turn) bad('axis must be x, y or z');
  return [{ cls, shape, size, pos: vec(p.at, 'at', [0, 0, 0]), rot: turn }];
};
Object.assign(KINDS, { box: simple('Part'), ball: simple('Part', 'Ball'), cylinder: simple('Part', 'Cylinder'), wedge: simple('WedgePart'), seat: simple('Seat'), vehicleseat: simple('VehicleSeat') });

const under = (tree, path) => Object.keys(tree).filter((p) => p === path || p.startsWith(path + '/'));
const turned = (pos, degrees) => { const m = rotationMatrix([0, degrees, 0]); return [dot(m.slice(0, 3), pos), dot(m.slice(3, 6), pos), dot(m.slice(6, 9), pos)]; };
const wrap = (d) => round(((d + 180) % 360 + 360) % 360 - 180);
const full = (tree, extra) => { if (Object.keys(tree).length + extra > LIMITS.instances) bad(`That would go over the ${LIMITS.instances} object limit. Use simpler shapes or fewer copies`); };

export function addModel(project, a) {
  const tree = project.tree, path = cleanPath(a.path);
  if (!path.includes('/')) bad('path must include a name for the model');
  if (tree[path] && tree[path].class !== 'Model') bad(`${path} is already a ${tree[path].class}. Give the model a new name`);
  if (!Array.isArray(a.pieces) || !a.pieces.length || a.pieces.length > 80) bad('pieces must be a list of 1 to 80 pieces');
  const origin = vec(a.position, 'position', [0, 0, 0]), heading = num(a.turn, 'turn', 0), scale = clamp(num(a.scale, 'scale', 1), 0.05, 50);
  const made = [], errors = [];
  a.pieces.forEach((p, i) => {
    const name = String(p?.name || p?.kind || 'Piece').replaceAll('/', '-').slice(0, 50);
    try {
      if (!p || !Object.hasOwn(KINDS, p.kind)) bad(`kind must be one of ${Object.keys(KINDS).join(', ')}`);
      const cls0 = p.kind === 'seat' || p.kind === 'vehicleseat' ? 'Seat' : 'Part';
      const look = { Color: color(p.color ?? '#A3A2A5', 'color'), Material: normalize(cls0, 'Material', p.material || 'SmoothPlastic') };
      if (p.transparency != null) look.Transparency = clamp(num(p.transparency, 'transparency'), 0, 1);
      if (p.can_collide === false) look.CanCollide = false;
      let parts = KINDS[p.kind](p);
      if (p.mirror_x) parts = [...parts, ...parts.map((q) => ({ ...q, pos: [-q.pos[0], q.pos[1], q.pos[2]], rot: [q.rot[0], -q.rot[1], -q.rot[2]] }))];
      for (const q of parts) made.push({ name, ...q, look });
      if (made.length > LIMITS.partsPerCall) bad('this model needs too many parts. Use fewer points, sides or sections');
    } catch (e) { if (!(e instanceof ToolError)) throw e; errors.push(`piece ${i + 1} (${name}): ${e.message}`); }
  });
  if (!made.length) bad(`Nothing was built. ${errors.slice(0, 8).join('; ')}`);
  // Rebuilding a model swaps its parts and keeps anything else inside it, such as scripts and prompts.
  const old = under(tree, path).filter((p) => p !== path && isA(tree[p].class, 'BasePart'));
  full(tree, made.length - old.length + 1);
  for (const p of old) delete tree[p];
  ensureParents(tree, path); tree[path] = { class: 'Model', props: tree[path]?.props || {}, folded: true };
  const counts = new Map();
  for (const q of made) {
    const local = mul(q.pos, scale), pos = add(origin, turned(local, heading)).map(round);
    const props = { Anchored: true, TopSurface: 'Smooth', BottomSurface: 'Smooth', Size: q.size.map((n) => round(clamp(n * scale, MIN, 2048))), Position: pos, ...q.look };
    const rot = [q.rot[0], wrap(q.rot[1] + heading), q.rot[2]]; if (rot.some(Boolean)) props.Orientation = rot;
    if (q.shape) props.Shape = q.shape;
    let n = counts.get(q.name) || 0, at;
    do { n++; at = `${path}/${q.name}${n > 1 ? n : ''}`; } while (tree[at]);
    counts.set(q.name, n); tree[at] = { class: q.cls, props };
  }
  const size = bounds(tree, path);
  return `${old.length ? 'Rebuilt' : 'Modelled'} ${path} with ${made.length} parts. It spans ${[0, 1, 2].map((k) => round(Math.round((size.hi[k] - size.lo[k]) * 10) / 10)).join(' x ')} studs, its lowest point at Y=${Math.round(size.lo[1] * 10) / 10}.` +
    (errors.length ? ` Problems: ${errors.slice(0, 8).join('; ')}` : '') + ' Look at it with look_at_map and this path.';
}

/** The box around every part under a path. */
export function bounds(tree, path) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of under(tree, path)) {
    const t = tree[p]; if (!isA(t.class, 'BasePart')) continue;
    const pr = t.props, size = pr.Size || [4, 1, 2], pos = pr.Position || [0, 0, 0], m = rotationMatrix(pr.Orientation || [0, 0, 0]);
    for (let k = 0; k < 3; k++) {
      const half = (Math.abs(m[k * 3]) * size[0] + Math.abs(m[k * 3 + 1]) * size[1] + Math.abs(m[k * 3 + 2]) * size[2]) / 2;
      lo[k] = Math.min(lo[k], pos[k] - half); hi[k] = Math.max(hi[k], pos[k] + half);
    }
  }
  return Number.isFinite(lo[0]) ? { lo, hi } : null;
}

export function copyModel(project, a) {
  const tree = project.tree, from = cleanPath(a.from), inside = under(tree, from);
  if (!tree[from] || !inside.length) bad(`Nothing exists at ${from}`);
  const box = bounds(tree, from); if (!box) bad(`${from} has no parts to copy`);
  if (!Array.isArray(a.copies) || !a.copies.length || a.copies.length > 60) bad('copies must be a list of 1 to 60 copies');
  const pivot = [(box.lo[0] + box.hi[0]) / 2, box.lo[1], (box.lo[2] + box.hi[2]) / 2];
  const parent = from.slice(0, from.lastIndexOf('/')), made = [];
  for (const c of a.copies) {
    const position = vec(c?.position, 'position'), heading = num(c.turn, 'turn', 0), scale = clamp(num(c.scale, 'scale', 1), 0.05, 20);
    const swap = new Map((Array.isArray(c.colors) ? c.colors : []).map((pair) => { if (!Array.isArray(pair) || pair.length !== 2) bad('colors must be a list of [old, new] pairs'); return [color(pair[0]), color(pair[1])]; }));
    const name = String(c.name || nameOf(from)).replaceAll('/', '-').slice(0, 50);
    let to = `${parent}/${name}`, n = 1; while (tree[to]) to = `${parent}/${name.replace(/\d+$/, '')}${++n}`;
    full(tree, inside.length);
    const moved = (p) => to + p.slice(from.length);
    for (const p of inside) {
      const t = structuredClone(tree[p]), pr = t.props;
      if (isA(t.class, 'BasePart')) {
        pr.Position = add(position, turned(mul(sub(pr.Position || [0, 0, 0], pivot), scale), heading)).map(round);
        const r = pr.Orientation || [0, 0, 0]; if (heading) pr.Orientation = [r[0], wrap(r[1] + heading), r[2]];
        if (pr.Size) pr.Size = pr.Size.map((s) => round(clamp(s * scale, MIN, 2048)));
        if (swap.has(pr.Color)) pr.Color = swap.get(pr.Color);
      }
      for (const [k, v] of Object.entries(pr)) if (typeof v === 'string' && (v === from || v.startsWith(from + '/'))) pr[k] = moved(v);
      tree[moved(p)] = t;
    }
    made.push(to);
  }
  return `Copied ${from} ${made.length} time${made.length === 1 ? '' : 's'}: ${made.slice(0, 20).join(', ')}${made.length > 20 ? ' and more' : ''}.`;
}
