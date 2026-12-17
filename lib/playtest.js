// A practice run of the map: starting at the spawn, where can a player walk and jump to?
// This moves a pretend player over the shapes. It does not run scripts, so moving platforms and doors are not tried.
import { isA, LIMITS } from './project.js';
import { rotationMatrix } from './rbxlx.js';

const JUMP = 7.2, TALL = 5;
const reach = (rise) => (rise > 0 ? 12 - rise * 0.6 : Math.min(24, 12 - rise * 0.25));
const GOALS = /checkpoint|finish|goal|coin|gem|pearl|prize|lamp|shop|button|win|crown|chest|flag|trophy|step|platform|pad|star|key|egg|pet/i;

function boxes(tree) {
  const out = [];
  for (const [path, t] of Object.entries(tree)) {
    if (!path.startsWith('Workspace/') || !isA(t.class, 'BasePart')) continue;
    const pr = t.props, size = pr.Size || [4, 1, 2], pos = pr.Position || [0, 0, 0], m = rotationMatrix(pr.Orientation || [0, 0, 0]);
    const half = [0, 1, 2].map((r) => (Math.abs(m[r * 3]) * size[0] + Math.abs(m[r * 3 + 1]) * size[1] + Math.abs(m[r * 3 + 2]) * size[2]) / 2);
    out.push({ path, lo: pos.map((n, i) => n - half[i]), hi: pos.map((n, i) => n + half[i]), solid: pr.CanCollide !== false, truss: t.class === 'TrussPart', spawn: t.class === 'SpawnLocation', tagged: Boolean(pr.Tags?.length) });
  }
  return out;
}
/** True when there is room to stand somewhere on top of this box. */
function standable(b, all) {
  const top = b.hi[1];
  const near = all(b, 0).filter((o) => o !== b && o.solid && o.lo[1] < top + TALL && o.hi[1] > top + 0.3 && o.lo[0] < b.hi[0] && o.hi[0] > b.lo[0] && o.lo[2] < b.hi[2] && o.hi[2] > b.lo[2]);
  if (!near.length) return true;
  const n = (axis) => Math.max(1, Math.min(14, Math.ceil((b.hi[axis] - b.lo[axis]) / 3)));
  const nx = n(0), nz = n(2);
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x = b.lo[0] + ((i + 0.5) / nx) * (b.hi[0] - b.lo[0]), z = b.lo[2] + ((j + 0.5) / nz) * (b.hi[2] - b.lo[2]);
    if (!near.some((o) => x > o.lo[0] - 0.4 && x < o.hi[0] + 0.4 && z > o.lo[2] - 0.4 && z < o.hi[2] + 0.4)) return true;
  }
  return false;
}
// Sorts boxes into squares of the map, so each one is only checked against its neighbours.
function grid(boxes, size = 32) {
  const cells = new Map(), wide = []; // things covering very many squares are simply checked every time
  const squares = (b, margin) => ((b.hi[0] - b.lo[0] + margin * 2) / size + 1) * ((b.hi[2] - b.lo[2] + margin * 2) / size + 1);
  const each = (b, margin, fn) => {
    for (let x = Math.floor((b.lo[0] - margin) / size); x <= Math.floor((b.hi[0] + margin) / size); x++)
      for (let z = Math.floor((b.lo[2] - margin) / size); z <= Math.floor((b.hi[2] + margin) / size); z++) fn(x * 100003 + z);
  };
  for (const b of boxes) { if (squares(b, 0) > 256) wide.push(b); else each(b, 0, (k) => { let c = cells.get(k); if (!c) cells.set(k, c = []); c.push(b); }); }
  return (b, margin) => { if (squares(b, margin) > 4096) return boxes; const found = new Set(wide); each(b, margin, (k) => { for (const o of cells.get(k) || []) found.add(o); }); return [...found]; };
}
const gap = (a, b) => Math.hypot(Math.max(0, b.lo[0] - a.hi[0], a.lo[0] - b.hi[0]), Math.max(0, b.lo[2] - a.hi[2], a.lo[2] - b.hi[2]));
const canMove = (a, b) => {
  if (b.truss) return gap(a, b) <= 4 && b.lo[1] <= a.hi[1] + 4;
  const rise = b.hi[1] - a.hi[1];
  return rise <= JUMP && gap(a, b) <= reach(rise);
};

export function playTest(tree) {
  const all = boxes(tree);
  if (all.length > LIMITS.instances) return { ok: true, summary: 'The map is too big for a practice run.' };
  const near = grid(all);
  // Slivers from shaped models are obstacles, but nobody stands on them.
  const floors = all.filter((b) => b.solid && (b.truss || b.spawn || (Math.min(b.hi[0] - b.lo[0], b.hi[2] - b.lo[2]) >= 0.5 && standable(b, near))));
  const starts = floors.filter((b) => b.spawn);
  if (!starts.length) return { ok: false, summary: 'Practice run failed: there is no spawn with room to stand on it.' };
  const seen = new Set(starts), queue = [...starts];
  const nearFloor = grid(floors);
  while (queue.length) { const a = queue.pop(); for (const b of nearFloor(a, 26)) if (!seen.has(b) && canMove(a, b)) { seen.add(b); queue.push(b); } }
  const got = [...seen];
  const touchable = (p) => seen.has(p) || got.some((f) => gap(f, p) <= 4 && p.lo[1] <= f.hi[1] + JUMP + TALL && p.hi[1] >= f.hi[1] - 2);
  const missed = new Map();
  for (const b of all) {
    if (!(b.tagged || GOALS.test(b.path.split('/').at(-1))) || touchable(b)) continue;
    const key = b.path.replace(/\d+$/, ''); missed.set(key, (missed.get(key) || 0) + 1);
  }
  const list = [...missed].slice(0, 12).map(([k, n]) => (n > 1 ? `${k} (${n} of them)` : k));
  const top = (set) => Math.round(set.reduce((n, b) => Math.max(n, b.hi[1]), -Infinity));
  return {
    ok: !missed.size,
    summary: `Practice run from the spawn: the player can reach ${seen.size} of ${floors.length} places to stand, up to height ${top(got)} (the highest is ${top(floors)}). ` +
      (list.length ? `Could NOT reach these, which look like they matter: ${list.join(', ')}.` : 'Everything that looks like a goal or a pickup can be reached.') + ' Scripts were not run.',
  };
}

/** A plain checklist of what well-made games usually have. */
export function review(tree) {
  const scripts = Object.values(tree).filter((t) => t.source !== undefined), code = scripts.map((t) => t.source).join('\n');
  const parts = Object.entries(tree).filter(([p, t]) => p.startsWith('Workspace/') && isA(t.class, 'BasePart')).map(([, t]) => t.props);
  const classes = new Set(Object.values(tree).map((t) => t.class)), kinds = (key) => new Set(parts.map((p) => p[key]).filter(Boolean)).size;
  const heights = parts.map((p) => p.Position?.[1] || 0);
  const checks = [
    ['Something happens when you play (scripts)', scripts.length > 0],
    ['A score or progress the player can see', /leaderstats/.test(code) || classes.has('TextLabel')],
    ['Progress is saved', /DataStoreService/.test(code)],
    ['On-screen interface', classes.has('TextLabel') || classes.has('TextButton') || /Instance\.new\("(ScreenGui|TextLabel|TextButton)/.test(code)],
    ['Effects when you do well (particles, sound or animation)', classes.has('ParticleEmitter') || /TweenService|ParticleEmitter|Sound/.test(code)],
    ['A detailed map (40 or more parts)', parts.length >= 40],
    ['A colour palette (5 or more colours)', kinds('Color') >= 5],
    ['Varied materials', kinds('Material') >= 3],
    ['Height differences to explore', parts.length > 0 && heights.reduce((n, y) => Math.max(n, y), -Infinity) - heights.reduce((n, y) => Math.min(n, y), Infinity) >= 15],
    ['Mood lighting', Boolean(tree.Lighting && Object.keys(tree.Lighting.props).length) || classes.has('PointLight')],
    ['Settings in one place (ReplicatedStorage/Config)', Boolean(tree['ReplicatedStorage/Config'])],
  ];
  return { score: checks.filter(([, ok]) => ok).length, of: checks.length, checks: checks.map(([label, ok]) => ({ label, ok })) };
}
export const reviewText = (r) => `Checklist ${r.score} of ${r.of}. Missing: ${r.checks.filter((c) => !c.ok).map((c) => c.label).join('; ') || 'nothing'}. Only add what suits this game.`;
