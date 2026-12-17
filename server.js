#!/usr/bin/env node
// OpenStudds runs on this computer only. Start it with: node server.js
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { getSettings, saveSettings, listGames, getGame, saveGame, deleteGame, HOME } from './lib/store.js';
import { newProject, checkGame, isA, runAction, snapshot, travel, duplicate, backupOf, fromBackup, classOf, ToolError } from './lib/project.js';
import { toRbxlx } from './lib/rbxlx.js';
import { PROVIDERS, listModels, AIError } from './lib/ai.js';
import { build } from './lib/builder.js';
import * as roblox from './lib/roblox.js';
import { playTest, review } from './lib/playtest.js';
import { popularGames } from './lib/compare.js';
import { shopItems, setShop, missingRewards } from './lib/shop.js';
import { readPhotos, savePhoto, loadPhotos, photoFile, forgetPhotos, TYPE_OF } from './lib/photos.js';
import { isStop } from './lib/stop.js';
import { remember, markSeen } from './lib/removed.js';

const PORT = Number(process.env.PORT) || 4747;
const ORIGIN = `http://localhost:${PORT}`;
const REDIRECT = `${ORIGIN}/oauth/callback`;
const PUBLIC = fileURLToPath(new URL('./public', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
const jobs = new Map(); // game id -> { events, listeners, abort, running }

class HttpError extends Error { constructor(status, m) { super(m); this.status = status; } }
const json = (res, body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(body)); };
async function body(req, max = 2e6) {
  req.setEncoding('utf8'); let s = ''; for await (const c of req) { s += c; if (s.length > max) throw new HttpError(413, 'That is too large.'); }
  try { return s ? JSON.parse(s) : {}; } catch { throw new HttpError(400, 'That request could not be read.'); }
}
const game = (id) => getGame(id) || (() => { throw new HttpError(404, 'That game no longer exists.'); })();
const idle = (id) => { if (jobs.get(id)?.running) throw new HttpError(409, 'Wait for the current build to finish, or stop it.'); };

const aiStatus = () => { const a = getSettings().ai; return { provider: a.provider || null, model: a.model || null, url: a.url || null, hasKey: Boolean(a.key), ready: Boolean(a.provider && a.model) }; };
const settingsView = () => ({ ai: aiStatus(), maxSteps: getSettings().maxSteps, rounds: getSettings().rounds, roblox: { ...roblox.status(), redirect: REDIRECT, defaultScopes: roblox.DEFAULT_SCOPES }, providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, keyPage: p.keyPage })), home: HOME });
const gameCard = (g) => ({ id: g.id, name: g.name, updated: g.updated, parts: Object.values(g.tree).filter((t) => isA(t.class, 'BasePart')).length });
// The nearest Model a part belongs to, so that a whole car can be picked rather than one of its pieces.
const modelOf = (tree, path) => { for (let at = path; at.lastIndexOf('/') > 0;) { at = at.slice(0, at.lastIndexOf('/')); if (tree[at]?.class === 'Model') return at; } return undefined; };
const gameView = (g) => ({
  id: g.id, name: g.name, summary: g.summary, chat: g.chat, usage: g.usage, placeId: g.placeId, canUndo: g.undo.length > 0, canRedo: Boolean(g.redo?.length), problems: checkGame(g), building: Boolean(jobs.get(g.id)?.running),
  parts: Object.entries(g.tree).filter(([p, t]) => p.startsWith('Workspace/') && isA(t.class, 'BasePart')).map(([p, t]) => ({ id: p, g: modelOf(g.tree, p), c: t.class, s: t.props.Shape, p: t.props.Position || [0, 0, 0], r: t.props.Orientation, z: t.props.Size || [4, 1, 2], k: t.props.Color || '#A3A2A5', m: t.props.Material || 'Plastic', t: t.props.Transparency || 0 })),
  scripts: Object.entries(g.tree).filter(([, t]) => t.source !== undefined).map(([p, t]) => ({ path: p, type: t.class, source: t.source })),
  lighting: g.tree.Lighting?.props || {},
});

// Deletes something by hand, keeping it undoable and telling the AI about it.
function removeByHand(g, path) {
  snapshot(g); const item = remember(g, path); runAction(g, 'delete', { path });
  const label = `${path.split('/').at(-1)}${item.parts > 1 ? ` (${item.parts} parts)` : ''}`, last = g.chat.at(-1);
  if (last?.kind === 'edit') { last.items = [...last.items, label].slice(-12); last.text = `You deleted ${last.items.join(', ')}.`; }
  else g.chat.push({ role: 'app', kind: 'edit', items: [label], text: `You deleted ${label}.`, at: Date.now() });
}

// Photos still being talked about: the last ones sent within what the AI can see of the chat.
const recentPhotos = (chat) => chat.filter((m) => m.kind !== 'edit').slice(-8).findLast((m) => m.role === 'user' && m.photos?.length)?.photos || [];

function startBuild(g, request, review, photos = []) {
  const ai = getSettings().ai; if (!ai.provider || !ai.model) throw new HttpError(400, 'Add an AI key first.');
  idle(g.id);
  const job = { game: g, events: [], listeners: new Set(), abort: new AbortController(), running: true }; jobs.set(g.id, job);
  const emit = (e) => { job.events.push(e); for (const l of job.listeners) l(e); };
  snapshot(g);
  const attached = photos.map(savePhoto), earlier = attached.length ? [] : recentPhotos(g.chat);
  g.chat.push({ role: 'user', text: request, photos: attached.length ? attached : undefined, at: Date.now() }); saveGame(g);
  const actions = [], seen = [];
  // Keeps the last few photos the AI took, so the person can see what it saw.
  const onPhoto = (png) => { seen.push(savePhoto({ ext: 'png', bytes: Buffer.from(png, 'base64') })); };
  const finish = (text, kind, report) => { markSeen(g); g.chat.push({ role: 'app', text, kind, actions, report, seen: seen.length ? seen.slice(-3) : undefined, at: Date.now() }); saveGame(g); job.running = false; emit({ type: 'done', kind, text }); for (const l of job.listeners) l(null); };
  build({ project: g, request, photos: loadPhotos(attached.length ? attached : earlier), earlier: earlier.length > 0, onPhoto, ai: { ...ai }, maxSteps: getSettings().maxSteps, rounds: review ? getSettings().rounds : 0, signal: job.abort.signal, save: () => saveGame(g), emit: (e) => { if (e.type === 'action') actions.push({ text: e.text, ok: e.ok }); emit(e); } })
    .then((r) => finish(r.text, r.finished ? 'ok' : 'limit', r.report))
    .catch((e) => { if (job.abort.signal.aborted) return finish('Stopped. Everything built so far is kept.', 'stopped'); if (!(e instanceof AIError)) console.error(e); finish(e instanceof AIError ? e.message : 'Something went wrong while building. Try again.', 'error'); });
}

const safeUrl = (u) => { let x; try { x = new URL(u); } catch { throw new HttpError(400, 'Enter the full address, starting with https:// or http://localhost.'); } if (x.protocol !== 'https:' && !(x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname))) throw new HttpError(400, 'Use an https address, or http://localhost for an AI on this computer.'); return x.href.replace(/\/$/, ''); };

function step(id, way, note) {
  idle(id); const g = game(id); if (!travel(g, way)) throw new HttpError(400, `There is nothing to ${way}.`);
  g.chat.push({ role: 'app', kind: 'note', text: note, at: Date.now() }); saveGame(g); return gameView(g);
}

const routes = [
  ['GET', '/api/settings', () => settingsView()],
  ['POST', '/api/settings/ai/check', async (_, b) => {
    const cur = getSettings().ai; if (!Object.hasOwn(PROVIDERS, b.provider || '')) throw new HttpError(400, 'Pick an AI service.');
    const ai = { provider: b.provider, url: b.provider === 'other' ? safeUrl(b.url) : undefined, key: String(b.key || '').trim() || (cur.provider === b.provider && (b.provider !== 'other' || cur.url === safeUrl(b.url)) ? cur.key : '') };
    if (!ai.key && ai.provider !== 'other') throw new HttpError(400, 'Paste your key first.');
    if (/[^\x21-\x7e]/.test(ai.key || '')) throw new HttpError(400, 'That key has characters that do not belong. Copy it again.');
    return listModels(ai);
  }],
  ['POST', '/api/settings/ai', (_, b) => {
    const s = getSettings(), cur = s.ai; if (!Object.hasOwn(PROVIDERS, b.provider || '') || !b.model) throw new HttpError(400, 'Pick a service and a model.');
    const url = b.provider === 'other' ? safeUrl(b.url) : undefined, same = cur.provider === b.provider && cur.url === url;
    s.ai = { provider: b.provider, url, key: String(b.key || '').trim() || (same ? cur.key : '') || '', model: String(b.model), maxOutput: Number(b.maxOutput) || null };
    if (!s.ai.key && b.provider !== 'other') { s.ai = cur; throw new HttpError(400, 'Paste your key first.'); }
    if (b.maxSteps) s.maxSteps = Math.max(5, Math.min(500, Math.round(Number(b.maxSteps)) || 40));
    if (b.rounds !== undefined && b.rounds !== '') s.rounds = Math.max(0, Math.min(10, Math.round(Number(b.rounds)) || 0));
    saveSettings(); return settingsView();
  }],
  ['DELETE', '/api/settings/ai', () => { getSettings().ai = {}; saveSettings(); return settingsView(); }],
  ['POST', '/api/settings/roblox/app', (_, b) => {
    const r = getSettings().roblox, id = String(b.clientId || '').trim(), secret = String(b.clientSecret || '').trim();
    if (!/^\d{5,}$/.test(id)) throw new HttpError(400, 'The client ID is a long number from your Roblox app page.');
    if (!secret && !(r.clientSecret && r.clientId === id)) throw new HttpError(400, 'Paste the client secret too.');
    r.clientId = id; if (secret) r.clientSecret = secret; r.scopes = String(b.scopes || '').trim().replace(/\s+/g, ' ') || roblox.DEFAULT_SCOPES; saveSettings(); return settingsView();
  }],
  ['POST', '/api/settings/roblox/key', (_, b) => { const k = String(b.key || '').trim(); if (k.length < 20 || /[^\x21-\x7e]/.test(k)) throw new HttpError(400, 'That does not look like a full Roblox API key. Copy it again.'); getSettings().roblox.apiKey = k; saveSettings(); return settingsView(); }],
  ['DELETE', '/api/settings/roblox/key', () => { delete getSettings().roblox.apiKey; saveSettings(); return settingsView(); }],
  ['POST', '/api/roblox/signout', async () => { await roblox.signOut(); return settingsView(); }],
  ['GET', '/api/games', () => listGames().map(gameCard)],
  ['POST', '/api/games', (_, b) => { const g = newProject(String(b.name || 'Untitled game').slice(0, 50)); saveGame(g); return gameView(g); }],
  ['GET', '/api/games/:id', ([id]) => gameView(game(id))],
  ['PATCH', '/api/games/:id', ([id], b) => { const g = game(id); if (String(b.name || '').trim()) g.name = String(b.name).trim().slice(0, 50); saveGame(g); return gameView(g); }],
  ['DELETE', '/api/games/:id', ([id]) => { idle(id); const g = game(id); deleteGame(id); forgetPhotos(g, listGames()); return { ok: true }; }],
  ['POST', '/api/games/:id/build', ([id], b) => {
    const t = String(b.text || '').trim().slice(0, 8000), g = game(id), job = jobs.get(id), busy = Boolean(job?.running), sent = readPhotos(b.photos);
    if (sent.error) throw new HttpError(400, sent.error);
    // "Stop this job" is an order, not something to build, so it never reaches the AI as a request.
    if (!sent.list.length && isStop(t, busy)) {
      const note = { role: 'user', text: t, at: Date.now() };
      if (busy) { job.game.chat.push(note); job.abort.abort(); }
      else { g.chat.push(note, { role: 'app', kind: 'stopped', text: 'Nothing is running right now, so there is nothing to stop.', at: Date.now() }); saveGame(g); }
      // A longer message may hold a new instruction, so the page keeps it in the box.
      return { ok: true, stopped: true, wasRunning: busy, keep: !isStop(t) };
    }
    if (busy) throw new HttpError(409, 'Still working on your last request. Type "stop" or press Stop to end it first.');
    if (!t && !sent.list.length) throw new HttpError(400, 'Describe what you want first.');
    startBuild(g, t || 'Look at the photos I attached and use them.', b.review !== false, sent.list); return { ok: true };
  }],
  ['POST', '/api/games/:id/stop', ([id]) => { jobs.get(id)?.abort.abort(); return { ok: true }; }],
  ['POST', '/api/games/:id/undo', ([id]) => step(id, 'undo', 'Went back to before the last change.')],
  ['POST', '/api/games/:id/redo', ([id]) => step(id, 'redo', 'Brought the change back.')],
  ['POST', '/api/games/:id/duplicate', ([id]) => { const g = duplicate(game(id)); saveGame(g); return gameView(g); }],
  ['GET', '/api/games/:id/check', ([id]) => { const g = game(id); return { run: playTest(g.tree), review: review(g.tree) }; }],
  ['POST', '/api/games/:id/compare', async (_, b) => { try { return { games: await popularGames(b.search) }; } catch { throw new HttpError(502, 'Roblox search could not be reached. Try again.'); } }],
  ['GET', '/api/games/:id/shop', ([id]) => { const g = game(id); return { items: shopItems(g.tree), missing: missingRewards(g.tree) }; }],
  ['PUT', '/api/games/:id/shop', ([id], b) => {
    idle(id); const g = game(id), before = structuredClone(g.tree), undo = g.undo.slice(), redo = g.redo; snapshot(g);
    try { setShop(g, b.items, { fromPerson: true }); } catch (e) { g.tree = before; g.undo = undo; g.redo = redo; throw e; }
    saveGame(g); return gameView(g);
  }],
  ['POST', '/api/import', (_, b) => { const g = fromBackup(b.backup); saveGame(g); return gameView(g); }],
  ['PUT', '/api/games/:id/script', ([id], b) => {
    idle(id); const g = game(id), path = String(b.path || ''), s = Object.hasOwn(g.tree, path) ? g.tree[path] : null;
    if (b.create) {
      if (s || classOf(g.tree, path)) throw new HttpError(409, 'Something with that name is already there.');
      const before = structuredClone(g.tree), undo = g.undo.slice(), redo = g.redo; snapshot(g);
      try { runAction(g, 'write_script', { path, type: b.type, source: '-- ' + path.split('/').at(-1) + '\n' }); } catch (e) { g.tree = before; g.undo = undo; g.redo = redo; throw e; }
    } else {
      if (!s || s.source === undefined) throw new HttpError(404, 'That script no longer exists.');
      const source = String(b.source ?? ''); if (source.length > 190000) throw new HttpError(413, 'That script is too long.');
      if (source !== s.source) { snapshot(g); g.tree[path].source = source; }
    }
    saveGame(g); return gameView(g);
  }],
  ['DELETE', '/api/games/:id/script', ([id], b) => {
    idle(id); const g = game(id), path = String(b.path || '');
    if (!Object.hasOwn(g.tree, path) || g.tree[path].source === undefined) throw new HttpError(404, 'That script no longer exists.');
    removeByHand(g, path); saveGame(g); return gameView(g);
  }],
  ['POST', '/api/games/:id/delete', ([id], b) => {
    idle(id); const g = game(id), path = String(b.path || '');
    if (!path.startsWith('Workspace/') || !Object.hasOwn(g.tree, path)) throw new HttpError(404, 'That is no longer there.');
    removeByHand(g, path); saveGame(g); return gameView(g);
  }],
  ['POST', '/api/games/:id/publish', async ([id], b) => {
    idle(id); const g = game(id);
    if (!roblox.status().connected) throw new HttpError(400, 'Connect your Roblox account first.');
    const errs = checkGame(g).filter((x) => x.level === 'error'); if (errs.length) throw new HttpError(400, `Fix the script errors first: ${errs[0].path} line ${errs[0].line}.`);
    const xml = toRbxlx(g); let place;
    if (b.create) { place = await roblox.createPlace(); g.placeId = place; saveGame(g); }
    else { place = roblox.placeIdFrom(b.place); if (place !== g.placeId && !b.replace) throw new HttpError(409, 'Confirm that this game can be replaced.'); }
    const r = await roblox.publish(place, xml); g.placeId = place; g.published = Date.now(); saveGame(g); return { ...r, placeId: place };
  }],
].map(([m, p, f]) => [m, new RegExp('^' + p.replace(/:id/g, '(g[a-z0-9]+)') + '$'), f]);

function serveFile(res, name) {
  const file = path.join(PUBLIC, path.normalize('/' + name));
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end('Not found'); return; }
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.rbxcdn.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    // Only this computer's own page may talk to the server.
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) throw new HttpError(403, 'Open OpenStudds at ' + ORIGIN);
    const url = new URL(req.url, ORIGIN);
    if (req.headers.host.startsWith('127.')) { res.writeHead(302, { location: ORIGIN + url.pathname }).end(); return; }
    if (req.method !== 'GET' && (req.headers['x-openstudds'] !== '1' || (req.headers.origin && req.headers.origin !== ORIGIN))) throw new HttpError(403, 'That request did not come from OpenStudds.');

    if (url.pathname === '/oauth/start') { res.writeHead(302, { location: roblox.startSignIn(REDIRECT) }).end(); return; }
    if (url.pathname === '/oauth/callback') {
      let to = '/?roblox=connected';
      try { await roblox.finishSignIn(url.searchParams); } catch (e) { if (!(e instanceof roblox.RobloxError)) console.error(e); to = '/?roblox=' + encodeURIComponent(e instanceof roblox.RobloxError ? e.message : 'Sign-in did not finish. Try again.'); }
      res.writeHead(302, { location: to }).end(); return;
    }
    let m;
    if (req.method === 'GET' && (m = /^\/api\/games\/(g[a-z0-9]+)\/events$/.exec(url.pathname))) {
      const job = jobs.get(m[1]); res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      const send = (e) => { if (e === null) res.end(); else res.write(`data: ${JSON.stringify(e)}\n\n`); };
      if (!job) { send({ type: 'done', kind: 'idle' }); return send(null); }
      for (const e of job.events) send(e); if (!job.running) return send(null);
      job.listeners.add(send); const beat = setInterval(() => res.write(': \n\n'), 15000);
      res.on('close', () => { job.listeners.delete(send); clearInterval(beat); }); return;
    }
    if (req.method === 'GET' && (m = /^\/api\/photos\/(p[a-f0-9]+\.[a-z]+)$/.exec(url.pathname))) {
      const file = photoFile(m[1]); if (!file) throw new HttpError(404, 'That photo is gone.');
      res.writeHead(200, { 'content-type': TYPE_OF[m[1].split('.').at(-1)], 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' }); fs.createReadStream(file).pipe(res); return;
    }
    if (req.method === 'GET' && (m = /^\/api\/games\/(g[a-z0-9]+)\/file$/.exec(url.pathname))) {
      const g = game(m[1]), name = (g.name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'game') + '.rbxlx';
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="game.rbxlx"; filename*=UTF-8''${encodeURIComponent(name)}` }); res.end(toRbxlx(g)); return;
    }
    if (req.method === 'GET' && (m = /^\/api\/games\/(g[a-z0-9]+)\/backup$/.exec(url.pathname))) {
      const g = game(m[1]), name = (g.name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'game') + '.openstudds.json';
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="backup.openstudds.json"; filename*=UTF-8''${encodeURIComponent(name)}` }); res.end(JSON.stringify(backupOf(g))); return;
    }
    if (url.pathname.startsWith('/api/')) {
      for (const [method, re, fn] of routes) { const hit = method === req.method && re.exec(url.pathname); if (hit) return json(res, await fn(hit.slice(1), req.method === 'GET' ? {} : await body(req, url.pathname === '/api/import' ? 2e8 : url.pathname.endsWith('/build') ? 2.4e7 : 2e6))); }
      throw new HttpError(404, 'Not found.');
    }
    let name; try { name = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, 'That address could not be read.'); }
    serveFile(res, url.pathname === '/' ? 'index.html' : name);
  } catch (e) {
    const known = e instanceof HttpError || e instanceof AIError || e instanceof roblox.RobloxError || e instanceof ToolError; if (!known) console.error(e);
    if (res.headersSent) res.end(); else json(res, { error: known ? e.message : 'Something went wrong. Try again.' }, e instanceof HttpError ? e.status : known ? 400 : 500);
  }
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `OpenStudds may already be running. Open ${ORIGIN}` : e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  OpenStudds is running at ${ORIGIN}\n  Keep this window open while you use it. Press Ctrl+C to stop.\n`);
  if (process.env.OPENSTUDDS_NO_OPEN) return;
  const [cmd, args] = process.platform === 'darwin' ? ['open', [ORIGIN]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', ORIGIN]] : ['xdg-open', [ORIGIN]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
});
