// The game being built: a flat map of "Service/Folder/Name" -> { class, props, source }.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkLuau } from './luau.js';
import { scanScript } from './safety.js';

const schema = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./schema.json', import.meta.url)), 'utf8'));
export const CLASSES = schema.classes;
export const ENUMS = schema.enums;

export const SERVICES = ['Workspace', 'Players', 'Lighting', 'MaterialService', 'ReplicatedFirst', 'ReplicatedStorage',
  'ServerScriptService', 'ServerStorage', 'StarterGui', 'StarterPack', 'StarterPlayer', 'Teams', 'SoundService', 'TextChatService'];
const STARTER = { StarterPlayerScripts: 1, StarterCharacterScripts: 1 };
const SHAPES = {
  Block: ['Part', 'Block'], Ball: ['Part', 'Ball'], Cylinder: ['Part', 'Cylinder'], Wedge: ['WedgePart'],
  CornerWedge: ['CornerWedgePart'], Truss: ['TrussPart'], Spawn: ['SpawnLocation'], Seat: ['Seat'], VehicleSeat: ['VehicleSeat'],
};
const SCRIPT_CLASSES = ['Script', 'LocalScript', 'ModuleScript'];
// partSize is Roblox's own limit: no single part can be longer than this on any side.
export const LIMITS = { instances: 100000, partsPerCall: 5000, partSize: 2048, scriptChars: 190000 };

export class ToolError extends Error {}
const bad = (m) => { throw new ToolError(m); };

export function newProject(name = 'Untitled game') {
  return {
    id: 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name, summary: '', created: Date.now(), updated: Date.now(),
    tree: starterTree(), chat: [], undo: [], placeId: null, usage: { input: 0, output: 0 },
  };
}
function starterTree() {
  return {
    'Workspace/Lot': { class: 'Part', props: { Size: [128, 1, 128], Position: [0, -0.5, 0], Color: '#7CB871', Material: 'Grass', Anchored: true, TopSurface: 'Smooth', BottomSurface: 'Smooth' } },
    'Workspace/Spawn': { class: 'SpawnLocation', props: { Size: [8, 1, 8], Position: [0, 0.5, 0], Color: '#FFC93C', Material: 'SmoothPlastic', Anchored: true, TopSurface: 'Smooth', BottomSurface: 'Smooth' } },
  };
}

// ---------- class and property lookups ----------
export function findProp(cls, name) {
  for (let c = cls; c; c = CLASSES[c]?.s) if (CLASSES[c]?.p && Object.hasOwn(CLASSES[c].p, name)) return CLASSES[c].p[name];
  return null;
}
export function isA(cls, base) { for (let c = cls; c; c = CLASSES[c]?.s) if (c === base) return true; return false; }
function propNames(cls) { const out = []; for (let c = cls; c; c = CLASSES[c]?.s) out.push(...Object.keys(CLASSES[c]?.p || {})); return out; }
function closest(word, list) {
  const w = String(word).toLowerCase();
  return list.filter((x) => { const l = x.toLowerCase(); return l.includes(w) || w.includes(l); }).slice(0, 6);
}

const num = (v, what) => { const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v; if (typeof n !== 'number' || !Number.isFinite(n)) bad(`${what} must be a number`); return n; };
const nums = (v, n, what) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) v = n === 3 ? [v.x ?? v.X, v.y ?? v.Y, v.z ?? v.Z] : [v.x ?? v.X, v.y ?? v.Y];
  if (!Array.isArray(v) || v.length !== n) bad(`${what} must be a list of ${n} numbers`);
  return v.map((x) => num(x, what));
};
export function color(v, what = 'Color') {
  if (typeof v === 'string') {
    const m = /^#?([0-9a-f]{6})$/i.exec(v.trim()); if (m) return '#' + m[1].toUpperCase();
    const s = /^#?([0-9a-f]{3})$/i.exec(v.trim()); if (s) return '#' + [...s[1]].map((c) => c + c).join('').toUpperCase();
  }
  if (Array.isArray(v) && v.length === 3) {
    const a = v.map((x) => num(x, what)); const k = a.some((x) => x > 1) ? 1 : 255;
    return '#' + a.map((x) => Math.max(0, Math.min(255, Math.round(x * k))).toString(16).padStart(2, '0')).join('').toUpperCase();
  }
  bad(`${what} must be a hex color such as "#FF8800"`);
}

/** Checks one property value and returns it in the form the project stores. */
export function normalize(cls, name, v) {
  const p = findProp(cls, name);
  if (!p) { const c = closest(name, propNames(cls)); bad(`${cls} has no property "${name}"${c.length ? `. Did you mean ${c.join(', ')}?` : ''}`); }
  const t = p[0], what = `${cls}.${name}`;
  if (t.startsWith('E:')) {
    const items = ENUMS[t.slice(2)] || {};
    const key = String(v?.Name ?? v).split('.').at(-1);
    if (Object.hasOwn(items, key)) return key;
    const byNum = Object.entries(items).find(([, n]) => String(n) === key); if (byNum) return byNum[0];
    bad(`${what} cannot be "${v}". Options: ${Object.keys(items).slice(0, 60).join(', ')}`);
  }
  switch (t) {
    case 'String': return String(v);
    case 'Bool': if (typeof v === 'boolean') return v; if (v === 'true' || v === 'false') return v === 'true'; bad(`${what} must be true or false`); break;
    case 'Int32': case 'Int64': return Math.round(num(v, what));
    case 'Float32': case 'Float64': return num(v, what);
    case 'Vector3': return nums(v, 3, what);
    case 'Vector2': case 'NumberRange': return typeof v === 'number' ? [v, v] : nums(v, 2, what);
    case 'UDim': return nums(v, 2, what);
    case 'UDim2': if (Array.isArray(v) && v.length === 2 && Array.isArray(v[0])) v = [...v[0], ...v[1]]; return nums4(v, what);
    case 'Rect': return nums4(v, what);
    case 'Color3': case 'Color3uint8': return color(v, what);
    case 'CFrame': {
      if (v && !Array.isArray(v) && typeof v === 'object') return { position: nums(v.position ?? [0, 0, 0], 3, what), rotation: nums(v.rotation ?? [0, 0, 0], 3, what) };
      return { position: nums(Array.isArray(v) ? v.slice(0, 3) : v, 3, what), rotation: Array.isArray(v) && v.length === 6 ? nums(v.slice(3), 3, what) : [0, 0, 0] };
    }
    case 'ContentId': {
      const s = String(v); if (s === '') return '';
      if (/^\d+$/.test(s)) return 'rbxassetid://' + s;
      if (/^(rbxassetid|rbxasset|rbxthumb):\/\//.test(s)) return s;
      bad(`${what} must be a Roblox asset such as "rbxassetid://123"`); break;
    }
    case 'Font': return typeof v === 'object' && v ? { family: String(v.family || 'BuilderSans'), weight: num(v.weight ?? 400, what) } : { family: String(v), weight: 400 };
    case 'NumberSequence':
      if (typeof v === 'number') return [[0, v], [1, v]];
      if (Array.isArray(v) && v.length > 1) return v.map((k, i) => (Array.isArray(k) ? [num(k[0], what), num(k[1], what)] : [i / (v.length - 1), num(k, what)]));
      bad(`${what} must be a number or a list of [time, value] pairs`); break;
    case 'ColorSequence':
      if (Array.isArray(v) && v.length > 1 && (Array.isArray(v[0]) || typeof v[0] === 'string') && !(v.length === 3 && typeof v[0] === 'number'))
        return v.map((k, i) => (Array.isArray(k) ? [num(k[0], what), color(k[1], what)] : [i / (v.length - 1), color(k, what)]));
      { const c = color(v, what); return [[0, c], [1, c]]; }
    case 'Ref': return String(v);
    case 'Tags': if (Array.isArray(v)) return v.map(String); return String(v).split(',').map((s) => s.trim()).filter(Boolean);
    case 'Attributes': {
      if (!v || typeof v !== 'object' || Array.isArray(v)) bad(`${what} must be an object`);
      for (const [k, x] of Object.entries(v)) if (!['string', 'number', 'boolean'].includes(typeof x)) bad(`Attribute ${k} must be text, a number, or true/false`);
      return { ...v };
    }
  }
  bad(`${what} cannot be set here. Set it from a script instead`);
}
const nums4 = (v, what) => { if (!Array.isArray(v) || v.length !== 4) bad(`${what} must be a list of 4 numbers`); return v.map((x) => num(x, what)); };

// ---------- paths ----------
export function cleanPath(path) {
  if (typeof path !== 'string') bad('path must be text such as "Workspace/Map/Tower"');
  let parts = path.replace(/^game[./]/, '').split('/').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 1 && path.includes('.') && SERVICES.includes(path.split('.')[0])) parts = path.split('.');
  if (parts[0] && STARTER[parts[0]]) parts.unshift('StarterPlayer');
  if (!SERVICES.includes(parts[0])) bad(`Paths must start with one of: ${SERVICES.join(', ')}. Got "${path}"`);
  return parts.join('/');
}
const isRoot = (p) => SERVICES.includes(p) || (p.startsWith('StarterPlayer/') && STARTER[p.slice(14)]);
const parentOf = (p) => p.slice(0, p.lastIndexOf('/'));
export const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1);
export function classOf(tree, p) { return SERVICES.includes(p) ? p : isRoot(p) ? nameOf(p) : tree[p]?.class; }

export function ensureParents(tree, path) {
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) {
    const p = parts.slice(0, i).join('/');
    if (!isRoot(p) && !tree[p]) tree[p] = i === 2 && parts[0] === 'StarterGui' ? { class: 'ScreenGui', props: { ResetOnSpawn: false } } : { class: 'Folder', props: {} };
  }
}
function uniquePath(tree, parent, name) {
  let p = `${parent}/${name}`; if (!tree[p]) return p;
  const base = name.replace(/\d+$/, ''); let n = 2; while (tree[`${parent}/${base}${n}`]) n++;
  return `${parent}/${base}${n}`;
}
const room = (tree, n = 1) => { if (Object.keys(tree).length + n > LIMITS.instances) bad(`That would go over the ${LIMITS.instances} object limit. Use bigger pieces or less repeated detail`); };
const fit = (size) => size.map((n) => Math.max(0.05, Math.min(LIMITS.partSize, Math.abs(n))));
// A flat, unturned block that is too big for one part, such as the ground of a huge map, is laid as tiles.
const tiles = (size, position) => {
  const count = size.map((n) => Math.max(1, Math.ceil(Math.abs(n) / LIMITS.partSize))), each = size.map((n, k) => Math.abs(n) / count[k]);
  if (count[0] * count[1] * count[2] > LIMITS.partsPerCall) bad('is far too big to lay as tiles');
  const out = [];
  for (let x = 0; x < count[0]; x++) for (let y = 0; y < count[1]; y++) for (let z = 0; z < count[2]; z++)
    out.push({ Size: each, Position: [x, y, z].map((i, k) => position[k] + (i - (count[k] - 1) / 2) * each[k]) });
  return out;
};

// ---------- what the AI can do ----------
const parseProps = (v) => {
  if (v == null || v === '') return {};
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { bad('properties must be valid JSON'); } }
  if (typeof v !== 'object' || Array.isArray(v)) bad('properties must be a JSON object');
  return v;
};
function applyProps(cls, target, props) {
  const errors = [];
  for (const [k, v] of Object.entries(props)) {
    if (k === 'Name' || k === 'Parent' || k === 'ClassName') continue;
    if (v === null) { delete target[k]; continue; }
    const key = k === 'Rotation' && isA(cls, 'BasePart') ? 'Orientation' : k;
    try {
      if (isA(cls, 'BasePart') && (key === 'Position' || key === 'Orientation')) target[key] = nums(v, 3, `${cls}.${key}`);
      else if (isA(cls, 'BasePart') && key === 'CFrame') { const c = normalize(cls, key, v); target.Position = c.position; target.Orientation = c.rotation; }
      else target[key] = normalize(cls, key, v);
      if (key === 'Size' && isA(cls, 'BasePart') && target[key].some((n) => Math.abs(n) > LIMITS.partSize)) {
        target[key] = fit(target[key]); errors.push(`one part cannot be longer than ${LIMITS.partSize} studs, so it was cut to that. For something bigger, delete it and place it with add_parts, which lays it as tiles`);
      }
    } catch (e) { if (e instanceof ToolError) errors.push(e.message); else throw e; }
  }
  return errors;
}

const actions = {
  set_game_info(project, a) {
    if (a.name) project.name = String(a.name).slice(0, 50);
    if (a.summary) project.summary = String(a.summary).slice(0, 400);
    if (a.kind) project.kind = String(a.kind).slice(0, 60);
    return 'Saved.';
  },
  add_parts(project, a) {
    const tree = project.tree, parent = cleanPath(a.parent || 'Workspace');
    if (!Array.isArray(a.parts) || !a.parts.length) bad('parts must be a list with at least one part');
    const made = {}, errors = []; let count = 0;
    const names = new Set(Object.keys(tree));
    const unique = (name) => {
      let p = `${parent}/${name}`; if (!names.has(p)) return p;
      const base = name.replace(/\d+$/, ''); let n = (unique.n ??= {})[base] || 2; while (names.has(`${parent}/${base}${n}`)) n++;
      unique.n[base] = n + 1; return `${parent}/${base}${n}`;
    };
    a.parts.forEach((q, i) => {
      try {
        if (!q || typeof q !== 'object') bad('must be an object');
        const name = String(q.name || 'Part').replaceAll('/', '-').slice(0, 60);
        const def = SHAPES[q.shape || 'Block']; if (!def) bad(`shape must be one of ${Object.keys(SHAPES).join(', ')}`);
        const [cls, shape] = def;
        const props = { Anchored: q.anchored !== false, TopSurface: 'Smooth', BottomSurface: 'Smooth' };
        if (!findProp(cls, 'TopSurface')) { delete props.TopSurface; delete props.BottomSurface; }
        if (shape && shape !== 'Block') props.Shape = shape;
        const wanted = nums(q.size ?? [4, 1, 4], 3, 'size');
        props.Size = fit(wanted);
        const pos = nums(q.position ?? [0, 0, 0], 3, 'position');
        if (q.rotation) props.Orientation = nums(q.rotation, 3, 'rotation');
        props.Color = color(q.color ?? '#A3A2A5', 'color');
        props.Material = normalize(cls, 'Material', q.material || 'SmoothPlastic');
        if (q.transparency != null) props.Transparency = Math.max(0, Math.min(1, num(q.transparency, 'transparency')));
        if (q.can_collide === false) props.CanCollide = false;
        if (q.tags) props.Tags = normalize(cls, 'Tags', q.tags);
        const extra = parseProps(q.properties); const errs = applyProps(cls, props, extra);
        errs.forEach((e) => errors.push(`${name}: ${e}`));
        const r = q.repeat;
        const times = r ? nums(r.count ?? [1, 1, 1], 3, 'repeat.count').map((n) => Math.max(1, Math.round(n))) : [1, 1, 1];
        const step = r ? nums(r.step ?? [0, 0, 0], 3, 'repeat.step') : [0, 0, 0];
        let pieces = [{ Size: props.Size, Position: pos }];
        if (wanted.some((n) => Math.abs(n) > LIMITS.partSize)) {
          if (cls === 'Part' && (!props.Shape) && !props.Orientation) pieces = tiles(wanted, pos);
          else errors.push(`${name}: cut to ${LIMITS.partSize} studs, the longest a part can be. Only unturned blocks are laid as tiles`);
        }
        const total = times[0] * times[1] * times[2] * pieces.length;
        if (count + total > LIMITS.partsPerCall) bad(`more than ${LIMITS.partsPerCall} parts in one call`);
        room(tree, count + total);
        for (let x = 0; x < times[0]; x++) for (let y = 0; y < times[1]; y++) for (let z = 0; z < times[2]; z++) {
          for (const piece of pieces) {
            const p = unique(name); names.add(p);
            made[p] = { class: cls, props: { ...structuredClone(props), Size: [...piece.Size], Position: [piece.Position[0] + x * step[0], piece.Position[1] + y * step[1], piece.Position[2] + z * step[2]] } };
            count++;
          }
        }
      } catch (e) { if (e instanceof ToolError) errors.push(`part ${i + 1} (${q?.name || 'unnamed'}): ${e.message}`); else throw e; }
    });
    if (count) { ensureParents(tree, parent + '/x'); Object.assign(tree, made); }
    return `Added ${count} part${count === 1 ? '' : 's'} to ${parent}.` + (errors.length ? ` Problems: ${errors.slice(0, 12).join('; ')}` : '');
  },
  add_instance(project, a) {
    const tree = project.tree, cls = String(a.class || '');
    if (!Object.hasOwn(CLASSES, cls) || CLASSES[cls].nc) bad(`"${cls}" is not a class that can be created. ${closest(cls, Object.keys(CLASSES).filter((c) => !CLASSES[c].nc)).join(', ')}`);
    if (SCRIPT_CLASSES.includes(cls)) bad('Use write_script for scripts');
    let path = cleanPath(a.path); if (isRoot(path)) bad('Use set_properties to change a service');
    const props = {}; if (isA(cls, 'BasePart')) props.Anchored = true;
    const errors = applyProps(cls, props, parseProps(a.properties));
    if (tree[path] && tree[path].class !== cls) path = uniquePath(tree, parentOf(path), nameOf(path));
    room(tree); ensureParents(tree, path);
    tree[path] = { class: cls, props: tree[path] ? { ...tree[path].props, ...props } : props };
    return `Added ${cls} at ${path}.` + (errors.length ? ` Problems: ${errors.join('; ')}` : '');
  },
  set_properties(project, a) {
    const tree = project.tree, path = cleanPath(a.path), cls = classOf(tree, path);
    if (!cls) bad(`Nothing exists at ${path}`);
    if (isRoot(path) && !tree[path]) tree[path] = { class: cls, props: {}, service: true };
    const errors = applyProps(cls, tree[path].props, parseProps(a.properties));
    return `Updated ${path}.` + (errors.length ? ` Problems: ${errors.join('; ')}` : '');
  },
  write_script(project, a) {
    const tree = project.tree, path = cleanPath(a.path), cls = a.type || 'Script';
    if (!SCRIPT_CLASSES.includes(cls)) bad(`type must be one of ${SCRIPT_CLASSES.join(', ')}`);
    if (isRoot(path)) bad('path must include a name for the script');
    const src = String(a.source ?? ''); if (!src.trim()) bad('source is empty');
    if (src.length > LIMITS.scriptChars) bad(`Scripts must be under ${LIMITS.scriptChars} characters. Split it into ModuleScripts`);
    ensureParents(tree, path);
    if (tree[path] && !SCRIPT_CLASSES.includes(tree[path].class)) bad(`${path} is already a ${tree[path].class}. Pick another name`);
    tree[path] = { class: cls, props: tree[path]?.props || {}, source: src };
    return `Saved ${cls} at ${path}. ` + scriptReport(path, tree[path]);
  },
  edit_script(project, a) {
    const path = cleanPath(a.path), s = project.tree[path];
    if (!s || s.source === undefined) bad(`There is no script at ${path}`);
    const find = String(a.find ?? ''); if (!find) bad('find is empty');
    const n = s.source.split(find).length - 1;
    if (n === 0) bad('The text in "find" is not in the script. Use read_script to see the exact text');
    if (n > 1) bad(`The text in "find" appears ${n} times. Include more of the surrounding lines`);
    s.source = s.source.replace(find, () => String(a.replace ?? ''));
    return `Edited ${path}. ` + scriptReport(path, s);
  },
  read_script(project, a) {
    const path = cleanPath(a.path), s = project.tree[path];
    if (!s || s.source === undefined) bad(`There is no script at ${path}`);
    return s.source;
  },
  view_game(project, a) { return outline(project.tree, a.path ? cleanPath(a.path) : null, 400); },
  delete(project, a) {
    const path = cleanPath(a.path), tree = project.tree; if (isRoot(path)) bad('Services cannot be deleted');
    const gone = Object.keys(tree).filter((p) => p === path || p.startsWith(path + '/'));
    if (!gone.length) bad(`Nothing exists at ${path}`);
    for (const p of gone) delete tree[p];
    return `Deleted ${gone.length} object${gone.length === 1 ? '' : 's'}.`;
  },
  check_game(project) { const r = checkGame(project); return r.length ? r.map((x) => `${x.level}: ${x.path ? x.path + (x.line ? ` line ${x.line}` : '') + ': ' : ''}${x.message}`).join('\n') : 'No problems found.'; },
};
export const ACTION_NAMES = Object.keys(actions);
export function runAction(project, name, args) {
  if (!Object.hasOwn(actions, name)) throw new ToolError(`There is no tool called ${name}`);
  return actions[name](project, args && typeof args === 'object' ? args : {});
}

const scriptReport = (path, s) => {
  const e = checkLuau(s.source); if (e) return `Syntax error on line ${e.line}: ${e.message}. Fix this.`;
  const risky = scanScript(s.source).find((x) => x.level === 'error');
  return risky ? `Unsafe code on line ${risky.line}: ${risky.message}. Remove it.` : 'Syntax is fine.';
};

/** A short text outline. Runs of similar parts are folded so big maps stay readable. */
export function outline(tree, under = null, max = 250) {
  // The many parts of a shaped model are summed up in one line, unless that model is what is being looked at.
  const models = new Map();
  const modelOf = (p) => {
    for (let at = parentOf(p); at.includes('/'); at = parentOf(at)) if (tree[at]?.folded && (!under || at.startsWith(under + '/'))) return at;
    return null;
  };
  const rest = [];
  for (const p of Object.keys(tree)) {
    if (under && p !== under && !p.startsWith(under + '/')) continue;
    const model = isA(tree[p].class, 'BasePart') ? modelOf(p) : null;
    if (!model) { rest.push(p); continue; }
    const m = models.get(model) || models.set(model, { n: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }).get(model);
    const { Position: at = [0, 0, 0], Size: size = [1, 1, 1] } = tree[p].props; m.n++;
    for (let k = 0; k < 3; k++) { m.lo[k] = Math.min(m.lo[k], at[k] - size[k] / 2); m.hi[k] = Math.max(m.hi[k], at[k] + size[k] / 2); }
  }
  const groups = new Map();
  for (const p of rest) {
    const t = tree[p], alike = `${parentOf(p)}/${nameOf(p).replace(/\d+$/, '')}`;
    const key = isA(t.class, 'BasePart') ? `${alike}|${t.class}` : models.has(p) ? `${alike}|${models.get(p).n}` : p;
    if (!groups.has(key)) groups.set(key, []); groups.get(key).push(p);
  }
  const lines = [];
  for (const ps of groups.values()) {
    const m = models.get(ps[0]);
    if (m) {
      const span = (k) => Math.round((m.hi[k] - m.lo[k]) * 10) / 10, mid = (k) => Math.round((m.hi[k] + m.lo[k]) * 5) / 10;
      lines.push(`${ps[0]} (Model${ps.length > 1 ? ` x${ps.length}` : ''}, ${m.n} parts) at ${mid(0)},${mid(1)},${mid(2)} size about ${span(0)},${span(1)},${span(2)}`);
      continue;
    }
    const t = tree[ps[0]], at = t.props.Position ? ` at ${t.props.Position.map((n) => +n.toFixed(1)).join(',')}` : '', sz = t.props.Size && isA(t.class, 'BasePart') ? ` size ${t.props.Size.join(',')}` : '';
    lines.push(`${ps[0]} (${t.class}${ps.length > 1 ? ` x${ps.length}` : ''}${t.source !== undefined ? `, ${t.source.split('\n').length} lines` : ''})${at}${sz}`);
  }
  return lines.length > max ? lines.slice(0, max).join('\n') + `\n...and ${lines.length - max} more. Use view_game with a path.` : lines.join('\n') || 'Nothing here.';
}

/** Problems that can be seen without running the game. */
export function checkGame(project) {
  const out = [], tree = project.tree;
  let spawn = false, base = 0, scripts = 0;
  for (const [path, t] of Object.entries(tree)) {
    if (t.class === 'SpawnLocation' && path.startsWith('Workspace/')) spawn = true;
    if (isA(t.class, 'BasePart') && path.startsWith('Workspace/') && t.props.Anchored !== false) base++;
    if (t.source !== undefined) {
      scripts++;
      const e = checkLuau(t.source); if (e) out.push({ level: 'error', path, line: e.line, message: e.message });
      for (const x of scanScript(t.source)) out.push({ ...x, path });
      const root = path.split('/')[0];
      const ctx = t.props.RunContext;
      if (t.class === 'LocalScript' && !['StarterPlayer', 'StarterGui', 'StarterPack', 'ReplicatedFirst'].includes(root)) out.push({ level: 'warning', path, message: 'A LocalScript does not run here. Move it to StarterPlayer/StarterPlayerScripts or StarterGui' });
      if (t.class === 'Script' && (!ctx || ctx === 'Legacy') && !['ServerScriptService', 'Workspace', 'StarterPack'].includes(root) && !path.startsWith('StarterPlayer/StarterCharacterScripts')) out.push({ level: 'warning', path, message: 'A Script does not run here. Move it to ServerScriptService' });
    }
    for (const [k, v] of Object.entries(t.props)) if (findProp(t.class, k)?.[0] === 'Ref' && v && !tree[v]) out.push({ level: 'warning', path, message: `${k} points at ${v}, which does not exist` });
  }
  if (!spawn) out.push({ level: 'warning', message: 'There is no spawn point, so players may appear in mid-air' });
  if (!base) out.push({ level: 'warning', message: 'There is nothing anchored to stand on' });
  if (!scripts) out.push({ level: 'note', message: 'There are no scripts yet, so nothing happens when you play' });
  return out;
}

// ---------- history, copies and backups ----------
export const HISTORY = 15;
const snap = (g) => ({ name: g.name, summary: g.summary, tree: structuredClone(g.tree) });
// Big maps keep fewer steps, so the saved game stays quick to write.
const HISTORY_OBJECTS = 60000;
/** Call before any change, so it can be undone. */
export function snapshot(g) {
  g.undo.push(snap(g)); g.redo = [];
  let held = g.undo.reduce((n, s) => n + Object.keys(s.tree).length, 0);
  const least = Object.keys(g.tree).length > 40000 ? 2 : 3;
  while (g.undo.length > HISTORY || (g.undo.length > least && held > HISTORY_OBJECTS)) held -= Object.keys(g.undo.shift().tree).length;
}
/** Steps back ('undo') or forward ('redo'). Returns false when there is nothing to step to. */
export function travel(g, way) {
  const from = way === 'undo' ? (g.undo ||= []) : (g.redo ||= []), to = way === 'undo' ? (g.redo ||= []) : (g.undo ||= []);
  const next = from.pop(); if (!next) return false;
  to.push(snap(g)); Object.assign(g, next); return true;
}
export function duplicate(g) {
  const copy = newProject(`${g.name.slice(0, 44)} copy`);
  copy.summary = g.summary; copy.tree = structuredClone(g.tree); copy.removed = structuredClone(g.removed);
  return copy;
}
export const backupOf = (g) => ({ openstudds: 1, name: g.name, summary: g.summary, tree: g.tree });
/** Rebuilds a game from a backup file. Everything is checked again, as the file could be from anyone. */
export function fromBackup(data) {
  if (!data || data.openstudds !== 1 || !data.tree || typeof data.tree !== 'object' || Array.isArray(data.tree)) bad('That is not an OpenStudds backup file');
  const entries = Object.entries(data.tree); if (entries.length > LIMITS.instances) bad('That backup has too many objects');
  const g = newProject(String(data.name || 'Imported game').slice(0, 50)); g.summary = String(data.summary || '').slice(0, 400); g.tree = {};
  for (const [raw, t] of entries) {
    const path = cleanPath(raw); if (!t || typeof t !== 'object') bad(`${path} is damaged`);
    const service = isRoot(path), cls = service ? nameOf(path) : String(t.class);
    if (!service && (!Object.hasOwn(CLASSES, cls) || CLASSES[cls].nc)) bad(`${path} has an unknown class`);
    const props = {}; applyProps(cls, props, t.props && typeof t.props === 'object' ? t.props : {});
    const item = { class: cls, props }; if (service) item.service = true;
    if (SCRIPT_CLASSES.includes(cls)) { if (typeof t.source !== 'string' || t.source.length > LIMITS.scriptChars) bad(`${path} has a script that cannot be read`); item.source = t.source; }
    if (!service) ensureParents(g.tree, path);
    g.tree[path] = item;
  }
  return g;
}
