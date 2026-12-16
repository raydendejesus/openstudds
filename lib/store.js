// Settings and games are kept in a private folder on this computer.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const DIR = process.env.OPENSTUDDS_HOME || path.join(os.homedir(), '.openstudds');
// Earlier versions kept data in ~/.tinkerlot. Move it once so keys and games carry over.
const OLD = path.join(os.homedir(), '.tinkerlot');
if (!process.env.OPENSTUDDS_HOME && !fs.existsSync(DIR) && fs.existsSync(OLD)) {
  try { fs.renameSync(OLD, DIR); } catch { fs.cpSync(OLD, DIR, { recursive: true }); }
}
const GAMES = path.join(DIR, 'games');
fs.mkdirSync(GAMES, { recursive: true, mode: 0o700 });
export const HOME = DIR;

function write(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
const settingsFile = path.join(DIR, 'settings.json');
let settings;
try { settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch { settings = {}; }
settings.ai ??= {}; settings.roblox ??= {}; settings.maxSteps ??= 40; settings.rounds ??= 3;
export const getSettings = () => settings;
export const saveSettings = () => write(settingsFile, settings);

const games = new Map();
for (const f of fs.readdirSync(GAMES)) {
  if (!/^g[a-z0-9]+\.json$/.test(f)) continue;
  try { const g = JSON.parse(fs.readFileSync(path.join(GAMES, f), 'utf8')); games.set(g.id, g); } catch { console.warn(`Skipped a game file that could not be read: ${f}`); }
}
export const listGames = () => [...games.values()].sort((a, b) => b.updated - a.updated);
export const getGame = (id) => games.get(id);
export function saveGame(g) { g.updated = Date.now(); games.set(g.id, g); write(path.join(GAMES, g.id + '.json'), g); }
export function deleteGame(id) { if (!games.delete(id)) return; fs.rmSync(path.join(GAMES, id + '.json'), { force: true }); }
