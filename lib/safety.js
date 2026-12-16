// Looks for the tricks that backdoored Roblox scripts use. Reads code only, never runs it.
import { tokenize } from './luau.js';

const BANNED = {
  loadstring: 'loadstring runs hidden code, a common backdoor',
  getfenv: 'getfenv is used to hide backdoors',
  setfenv: 'setfenv is used to hide backdoors',
};
const WATCH = [
  [/\bHttpService\b/, 'Uses HttpService, which can send data outside Roblox. Keep it only if you asked for that'],
  [/\bInsertService\b|\bLoadAsset\b/, 'Loads an outside model while the game runs, which can carry a virus'],
  [/\bTeleportService\b/, 'Can send players to another game. Keep it only if you asked for that'],
];

/** Returns [{ level: 'error' | 'warning', line, message }]. */
export function scanScript(source) {
  const out = [];
  let toks = [];
  try { toks = tokenize(String(source)); } catch { return out; } // the syntax checker reports this
  toks.forEach((t, i) => {
    if (t.t !== 'name') return;
    if (Object.hasOwn(BANNED, t.v)) out.push({ level: 'error', line: t.line, message: BANNED[t.v] });
    if (t.v === 'require') {
      const next = toks[i + 1], arg = next?.v === '(' ? toks[i + 2] : next;
      if (arg?.t === 'number' || arg?.v === 'tonumber') out.push({ level: 'error', line: t.line, message: 'require with a number runs code from someone else, a common backdoor' });
    }
  });
  const lines = String(source).split('\n');
  for (const [re, message] of WATCH) {
    const n = lines.findIndex((l) => re.test(l.replace(/--.*$/, '')));
    if (n >= 0) out.push({ level: 'warning', line: n + 1, message });
  }
  return out;
}
