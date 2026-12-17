// Deciding whether a change needs another look, and if it does, looking only at what it touched.
import { turn } from './ai.js';
import { outline, checkGame, isA } from './project.js';
import { renderMap } from './render.js';
import { playTest } from './playtest.js';
import { scriptsFor } from './judge.js';

const S = (description, extra) => ({ type: 'string', description, ...extra });
const text = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const RESULTS = ['done', 'partly', 'missing'];

/** What differs between two versions of the game, with the many parts of one thing counted together. */
export function changesBetween(before, after) {
  const groups = new Map(), scripts = [];
  let count = 0, map = false;
  for (const path of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[path], b = after[path];
    if (a && b && JSON.stringify(a) === JSON.stringify(b)) continue;
    const t = b || a, how = !a ? 'added' : !b ? 'removed' : 'changed';
    count++;
    if (t.source !== undefined) { scripts.push({ path, how }); continue; }
    if (path.startsWith('Workspace/')) map = true;
    const cut = path.lastIndexOf('/'), parent = cut < 0 ? '' : path.slice(0, cut);
    const inModel = after[parent]?.folded || before[parent]?.folded;
    const at = inModel ? parent : parent ? `${parent}/${path.slice(parent.length + 1).replace(/\d+$/, '')}` : path;
    const key = `${how} ${at}`;
    if (!groups.has(key)) groups.set(key, { how, at, class: inModel ? 'Model' : t.class, n: 0, props: new Set() });
    const g = groups.get(key); g.n++;
    if (a && b) for (const k of new Set([...Object.keys(a.props), ...Object.keys(b.props)])) if (JSON.stringify(a.props[k]) !== JSON.stringify(b.props[k])) g.props.add(k);
  }
  const lines = [...scripts.map((s) => `${s.how} script ${s.path}`),
    ...[...groups.values()].sort((x, y) => y.n - x.n).map((g) => `${g.how} ${g.at} (${g.class}${g.n > 1 ? `, ${g.n} objects` : ''})${g.props.size ? `: ${[...g.props].slice(0, 8).join(', ')}` : ''}`)];
  const summary = lines.slice(0, 40).join('\n') + (lines.length > 40 ? `\n...and ${lines.length - 40} more` : '');
  return { count, share: count / Math.max(1, Object.keys(after).length), map, scripts, paths: [...groups.values()].filter((g) => g.how !== 'removed').map((g) => g.at), models: [...groups.values()].filter((g) => g.class === 'Model' && g.how !== 'removed').map((g) => g.at), summary };
}

const DECIDE = {
  name: 'decide_recheck',
  description: 'Say how much reviewing this change needs. Call this exactly once.',
  parameters: { type: 'object', required: ['mode', 'reason'], properties: {
    mode: S('none, focused or full', { enum: ['none', 'focused', 'full'] }),
    reason: S('One short plain sentence for the person'),
    look: { type: 'array', items: { type: 'string' }, description: 'focused only: paths from the change list that are worth seeing close up, at most 3' },
    map_picture: { type: 'boolean', description: 'focused only: true if layout or scale across the map needs checking' },
  } },
};
const DECIDE_SYSTEM = `You decide whether a change to a Roblox game needs to be reviewed again, then call decide_recheck. Reviews cost the person money, so ask for no more than the change needs.
- none: small and low-risk, such as a color, a number, a name, wording, or moving one thing, where nothing can sensibly have broken.
- focused: the change is limited to certain things, such as some models, one area or a few scripts. Only those are checked.
- full: a new game, sweeping changes across most of it, or changes to how the whole game plays.
Changes to scripts that handle money, saving, purchases or what players can send to the server always need at least focused.`;

/** Returns { mode, reason, look, mapPicture, usage }. */
export async function decide({ ai, request, changes, last, signal }) {
  const open = last ? [...last.requirements.filter((q) => q.result !== 'done').map((q) => `${q.result}: ${q.asked}`), ...last.flaws] : [];
  const ask = `REQUEST\n${request}\n\nWHAT CHANGED (${changes.count} objects, ${Math.round(changes.share * 100)}% of the game)\n${changes.summary}\n\n` +
    (last ? `THE LAST REVIEW scored it ${last.score} of 10. Still open then:\n- ${open.join('\n- ') || 'nothing'}` : 'This game has not been reviewed yet, so "focused" is not available. Choose none or full.');
  const r = await turn(ai, { system: DECIDE_SYSTEM, messages: [{ role: 'user', text: ask }], tools: [DECIDE], signal });
  const a = r.calls.find((c) => c.name === 'decide_recheck')?.args;
  let mode = ['none', 'focused', 'full'].includes(a?.mode) ? a.mode : last ? 'focused' : 'full';
  if (mode === 'focused' && !last) mode = 'full';
  return { mode, reason: text(a?.reason, 200), look: Array.isArray(a?.look) ? a.look.map(String).slice(0, 3) : [], mapPicture: a?.map_picture === true, usage: r.usage };
}

const RECHECK = {
  name: 'recheck_game',
  description: 'Give the result of checking the changes. Call this exactly once.',
  parameters: { type: 'object', required: ['items', 'fixed_flaws', 'new_problems', 'score', 'verdict'], properties: {
    items: { type: 'array', description: 'Listed items whose result you checked (give n), and anything this request asked for that is not listed (leave n out)', items: { type: 'object', required: ['result'], properties: { n: { type: 'number' }, asked: S('For a new item, what was expected'), result: S('How it turned out', { enum: RESULTS }), note: S('What is actually there') } } },
    fixed_flaws: { type: 'array', items: { type: 'number' }, description: 'Numbers of the listed flaws that are now fixed' },
    new_problems: { type: 'array', items: { type: 'string' }, description: 'Concrete problems these changes introduced, worst first' },
    score: { type: 'number', description: 'The whole game now, 0 to 10, starting from the last score' },
    verdict: S('One plain sentence on what the changes did'),
  } },
};
const RECHECK_SYSTEM = `You are a strict, fair reviewer of Roblox games. The game was reviewed before and has since been changed. Check only what the changes touch, then call recheck_game.
- Only count something as done or fixed if you can see it in the pictures, the object list or the scripts. A claim is not proof.
- Leave out listed items and flaws that these changes do not touch. They stay as they were.
- The pictures do not show writing on signs, or anything a script creates while the game runs.
- You see only part of the game. Do not call something missing just because it is not shown here.
- Move the score only as far as these changes justify.`;

const image = (data) => ({ data, type: 'image/png' });

/**
 * Checks the changes against the last review. `carry` keeps finished items (another round of the same
 * request); otherwise only what was still open comes along with the new request.
 * Returns { report, touched, fresh, usage }. report is null if the model gave no usable answer.
 */
export async function recheck({ ai, project, request, photos = [], last, changes, plan, carry, signal }) {
  const base = last.requirements.filter((q) => carry || q.result !== 'done');
  const known = plan.look.filter((p) => Object.keys(project.tree).some((k) => k === p || k.startsWith(p + '/')));
  const look = (known.length ? known : changes.models).slice(0, 3);
  const views = look.map((p) => renderMap(project.tree, p));
  if (changes.map && (plan.mapPicture || !views.length)) views.unshift(renderMap(project.tree));
  const changed = Object.fromEntries(changes.scripts.filter((s) => project.tree[s.path]).map((s) => [s.path, project.tree[s.path]]));
  const problems = checkGame(project).filter((x) => x.level !== 'note').map((x) => `${x.level}: ${x.path || ''} ${x.message}`).join('\n') || 'none';
  const ask = `REQUEST\n${request}\n\nWHAT CHANGED\n${changes.summary}\n\nITEMS FROM THE LAST REVIEW\n${base.map((q, i) => `${i + 1}. [${q.result}] ${q.asked}. ${q.note}`).join('\n') || 'none'}\n\n` +
    `FLAWS FROM THE LAST REVIEW\n${last.flaws.map((f, i) => `${i + 1}. ${f}`).join('\n') || 'none'}\n\nLast score ${last.score} of 10; popular games are about ${last.bar}.\n` +
    `Problems found:\n${problems}\n${changes.map ? playTest(project.tree).summary : ''}\n` +
    views.map((v, i) => `\nPicture ${i + 1}. ${v.note}`).join('') +
    photos.map((_, i) => `\nPicture ${views.length + i + 1}. Attached by the person: what they see or want.`).join('') +
    (look.length ? `\n\nObjects in the changed areas:\n${look.map((p) => outline(project.tree, p, 80)).join('\n')}` : '') +
    (changes.scripts.length ? `\n\nChanged scripts:${scriptsFor(changed, 40000)}` : '');
  const r = await turn(ai, { system: RECHECK_SYSTEM, messages: [{ role: 'user', text: ask, images: [...views.map((v) => image(v.image)), ...photos] }], tools: [RECHECK], signal });
  const a = r.calls.find((c) => c.name === 'recheck_game')?.args;
  if (!a || !Number.isFinite(Number(a.score))) return { report: null, usage: r.usage };

  const requirements = base.map((q) => ({ ...q })), touched = [];
  for (const q of Array.isArray(a.items) ? a.items : []) {
    const result = RESULTS.includes(q?.result) ? q.result : null; if (!result) continue;
    const old = requirements[Number(q.n) - 1];
    if (old) { old.result = result; old.note = text(q.note, 220) || old.note; touched.push(old); continue; }
    const asked = text(q.asked, 160); if (!asked || requirements.length >= 16) continue;
    const item = { asked, result, note: text(q.note, 220) }; requirements.push(item); touched.push(item);
  }
  const fixed = new Set((Array.isArray(a.fixed_flaws) ? a.fixed_flaws : []).map(Number));
  const fresh = (Array.isArray(a.new_problems) ? a.new_problems : []).slice(0, 6).map((x) => text(x, 240)).filter(Boolean);
  const report = {
    ...last,
    score: Math.max(0, Math.min(10, Math.round(Number(a.score) * 10) / 10)),
    verdict: text(a.verdict, 300),
    requirements,
    flaws: [...fresh, ...last.flaws.filter((_, i) => !fixed.has(i + 1))].slice(0, 10),
  };
  return { report, touched, fresh, usage: r.usage };
}

/** The most recent review still describing the game: undo and redo make older ones out of date. */
export function lastReview(chat) {
  for (let i = chat.length - 1; i >= 0; i--) {
    if (chat[i].kind === 'note') return null;
    const r = chat[i].report;
    if (r && Array.isArray(r.requirements) && Array.isArray(r.flaws)) return r;
  }
  return null;
}

/** True when there is nothing yet but the starting lot, or nearly all of it is new. */
export const isNewGame = (before, changes) => changes.share > 0.6 && Object.values(before).filter((t) => isA(t.class, 'BasePart')).length <= 2;
