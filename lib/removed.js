// What the person deleted by hand, so the AI knows it is gone on purpose and does not put it back.
import { isA } from './project.js';

const KEPT = 40;
const under = (tree, path) => Object.entries(tree).filter(([p]) => p === path || p.startsWith(path + '/'));
const whole = (v) => v.map((n) => Math.round(n));

/** Notes what is at a path. Call just before deleting it. Returns the note. */
export function remember(project, path) {
  const inside = under(project.tree, path), parts = inside.map(([, t]) => t).filter((t) => isA(t.class, 'BasePart') && Array.isArray(t.props.Position));
  const item = { path, class: project.tree[path].class, parts: parts.length, seen: false };
  if (parts.length) {
    // One at a time: a huge model has too many parts to hand to Math.min in one go.
    const lo = [0, 1, 2].map((k) => parts.reduce((n, t) => Math.min(n, t.props.Position[k] - (t.props.Size?.[k] ?? 1) / 2), Infinity));
    const hi = [0, 1, 2].map((k) => parts.reduce((n, t) => Math.max(n, t.props.Position[k] + (t.props.Size?.[k] ?? 1) / 2), -Infinity));
    item.at = whole(lo.map((n, k) => (n + hi[k]) / 2)); item.size = whole(hi.map((n, k) => n - lo[k])); item.color = parts[0].props.Color;
  }
  project.removed = [...(project.removed || []).filter((r) => r.path !== path && !r.path.startsWith(path + '/')), item].slice(-KEPT);
  return item;
}

/** Deletions that still hold: undo, or a later build, can bring a thing back. */
export const stillGone = (project) => (project.removed || []).filter((r) => !Object.hasOwn(project.tree, r.path));

/** The text the AI is given, or '' when nothing was deleted by hand. */
export function removedNote(project) {
  const list = stillGone(project); if (!list.length) return '';
  const line = (r) => `- ${r.path} (${r.class}${r.parts > 1 ? `, ${r.parts} parts` : ''}${r.at ? `, was at [${r.at}], size [${r.size}]${r.color ? `, ${r.color}` : ''}` : ''})${r.seen ? '' : ' (since your last turn)'}`;
  return `\n\nThe person deleted these by hand. They are gone on purpose: do not rebuild them or count them as missing unless this request asks for them back.\n${list.map(line).join('\n')}`;
}

/** After a turn: the AI has been told, and anything it rebuilt on request drops off the list. */
export function markSeen(project) { if (project.removed) project.removed = stillGone(project).map((r) => ({ ...r, seen: true })); }
