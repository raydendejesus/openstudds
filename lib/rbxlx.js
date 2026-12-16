// Writes the project as a Roblox XML place file (.rbxlx).
import { SERVICES, findProp, isA, nameOf, ENUMS } from './project.js';

const esc = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cdata = (s) => `<![CDATA[${String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '').replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
const f = (n) => String(+(+n).toFixed(6));
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Roblox Orientation (degrees, applied Y then X then Z) to a rotation matrix, row by row. */
export function rotationMatrix([x, y, z]) {
  const r = Math.PI / 180, [cx, sx, cy, sy, cz, sz] = [Math.cos(x * r), Math.sin(x * r), Math.cos(y * r), Math.sin(y * r), Math.cos(z * r), Math.sin(z * r)];
  return [cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx, cx * sz, cx * cz, -sx, -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx];
}
const cframe = (pos, rot = [0, 0, 0]) => {
  const m = rotationMatrix(rot), k = ['R00', 'R01', 'R02', 'R10', 'R11', 'R12', 'R20', 'R21', 'R22'];
  return ['X', 'Y', 'Z'].map((a, i) => `<${a}>${f(pos[i])}</${a}>`).join('') + k.map((a, i) => `<${a}>${f(m[i])}</${a}>`).join('');
};

export function attributesToBase64(attrs) {
  const entries = Object.entries(attrs), chunks = [];
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); chunks.push(b); };
  const str = (s) => { const b = Buffer.from(s, 'utf8'); u32(b.length); chunks.push(b); };
  u32(entries.length);
  for (const [k, v] of entries) {
    str(k);
    if (typeof v === 'string') { chunks.push(Buffer.from([0x02])); str(v); }
    else if (typeof v === 'boolean') chunks.push(Buffer.from([0x03, v ? 1 : 0]));
    else { const b = Buffer.alloc(9); b[0] = 0x06; b.writeDoubleLE(v, 1); chunks.push(b); }
  }
  return Buffer.concat(chunks).toString('base64');
}

function property(cls, key, v, refs) {
  const p = findProp(cls, key); if (!p) return '';
  const [t, serial = key] = p, n = `name="${serial}"`;
  if (t.startsWith('E:')) return `<token ${n}>${ENUMS[t.slice(2)][v]}</token>`;
  switch (t) {
    case 'String': return `<string ${n}>${esc(v)}</string>`;
    case 'Bool': return `<bool ${n}>${v}</bool>`;
    case 'Int32': return `<int ${n}>${v}</int>`;
    case 'Int64': return `<int64 ${n}>${v}</int64>`;
    case 'Float32': return `<float ${n}>${f(v)}</float>`;
    case 'Float64': return `<double ${n}>${f(v)}</double>`;
    case 'Vector3': return `<Vector3 ${n}><X>${f(v[0])}</X><Y>${f(v[1])}</Y><Z>${f(v[2])}</Z></Vector3>`;
    case 'Vector2': return `<Vector2 ${n}><X>${f(v[0])}</X><Y>${f(v[1])}</Y></Vector2>`;
    case 'CFrame': return `<CoordinateFrame ${n}>${cframe(v.position, v.rotation)}</CoordinateFrame>`;
    case 'Color3': { const [r, g, b] = rgb(v); return `<Color3 ${n}><R>${f(r / 255)}</R><G>${f(g / 255)}</G><B>${f(b / 255)}</B></Color3>`; }
    case 'Color3uint8': { const [r, g, b] = rgb(v); return `<Color3uint8 ${n}>${(0xff000000 + r * 65536 + g * 256 + b) >>> 0}</Color3uint8>`; }
    case 'UDim': return `<UDim ${n}><S>${f(v[0])}</S><O>${Math.round(v[1])}</O></UDim>`;
    case 'UDim2': return `<UDim2 ${n}><XS>${f(v[0])}</XS><XO>${Math.round(v[1])}</XO><YS>${f(v[2])}</YS><YO>${Math.round(v[3])}</YO></UDim2>`;
    case 'Rect': return `<Rect2D ${n}><min><X>${f(v[0])}</X><Y>${f(v[1])}</Y></min><max><X>${f(v[2])}</X><Y>${f(v[3])}</Y></max></Rect2D>`;
    case 'NumberRange': return `<NumberRange ${n}>${f(v[0])} ${f(v[1])} </NumberRange>`;
    case 'NumberSequence': return `<NumberSequence ${n}>${v.map(([a, b]) => `${f(a)} ${f(b)} 0 `).join('')}</NumberSequence>`;
    case 'ColorSequence': return `<ColorSequence ${n}>${v.map(([a, c]) => `${f(a)} ${rgb(c).map((x) => f(x / 255)).join(' ')} 0 `).join('')}</ColorSequence>`;
    case 'ContentId': return `<Content ${n}>${v ? `<url>${esc(v)}</url>` : '<null></null>'}</Content>`;
    case 'Font': { const fam = /^rbxasset/.test(v.family) ? v.family : `rbxasset://fonts/families/${v.family.replace(/[^A-Za-z0-9]/g, '')}.json`; return `<Font ${n}><Family><url>${esc(fam)}</url></Family><Weight>${v.weight}</Weight><Style>Normal</Style></Font>`; }
    case 'Ref': return `<Ref ${n}>${refs.get(v) || 'null'}</Ref>`;
    case 'Tags': return v.length ? `<BinaryString name="Tags">${Buffer.from(v.join('\0'), 'utf8').toString('base64')}</BinaryString>` : '';
    case 'Attributes': return Object.keys(v).length ? `<BinaryString name="AttributesSerialize">${attributesToBase64(v)}</BinaryString>` : '';
  }
  return '';
}

const DEFAULTS = {
  Lighting: { Ambient: '#46464B', OutdoorAmbient: '#80868C', Brightness: 2.5, GlobalShadows: true, ClockTime: 14, GeographicLatitude: 25 },
};

export function toRbxlx(project) {
  const tree = project.tree, kids = new Map(), refs = new Map();
  const roots = [...SERVICES, 'StarterPlayer/StarterPlayerScripts', 'StarterPlayer/StarterCharacterScripts'];
  let n = 0;
  for (const r of roots) refs.set(r, 'TL' + n++);
  const add = (parent, p) => { if (!kids.has(parent)) kids.set(parent, []); kids.get(parent).push(p); };
  add('StarterPlayer', roots.at(-2)); add('StarterPlayer', roots.at(-1));
  for (const p of Object.keys(tree)) { if (refs.has(p)) continue; refs.set(p, 'TL' + n++); add(p.slice(0, p.lastIndexOf('/')), p); }

  const out = ['<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="4">'];
  const item = (path, cls) => {
    const t = tree[path], props = { ...(DEFAULTS[cls] || {}), ...(t?.props || {}) };
    out.push(`<Item class="${cls}" referent="${refs.get(path)}"><Properties><string name="Name">${esc(nameOf(path))}</string>`);
    if (isA(cls, 'BasePart')) {
      out.push(`<CoordinateFrame name="CFrame">${cframe(props.Position || [0, 0, 0], props.Orientation)}</CoordinateFrame>`);
      delete props.Position; delete props.Orientation; delete props.CFrame;
    }
    for (const [k, v] of Object.entries(props)) out.push(property(cls, k, v, refs));
    if (t?.source !== undefined) out.push(`<ProtectedString name="Source">${cdata(t.source)}</ProtectedString>`);
    out.push('</Properties>');
    for (const c of kids.get(path) || []) item(c, tree[c]?.class || nameOf(c));
    out.push('</Item>');
  };
  for (const s of SERVICES) item(s, s);
  out.push('</roblox>');
  return out.join('\n');
}
