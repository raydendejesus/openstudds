import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { spawn } from 'node:child_process'; import { once } from 'node:events';
import { checkLuau } from '../lib/luau.js';
import { newProject, runAction, outline } from '../lib/project.js';
import { addModel, copyModel, triangle, earClip } from '../lib/model.js';
import { changesBetween, lastReview } from '../lib/recheck.js';
import { toRbxlx, rotationMatrix, attributesToBase64 } from '../lib/rbxlx.js';
import { placeIdFrom } from '../lib/roblox.js';
import { startMock, SCRIPT_GOOD } from './mock.js';
import { playTest, review } from '../lib/playtest.js';
import { isStop } from '../lib/stop.js';
import { renderPhoto } from '../lib/render.js';
import { remember, removedNote, markSeen } from '../lib/removed.js';
import { setShop, shopItems, missingRewards } from '../lib/shop.js';

test('script checker accepts good Luau', () => {
  for (const s of ['local x: number = 1 x += 2', 'for i, v in {1,2} do if v > 1 then continue end end', 'local s = `a {1 + 1} b {"c"}`', 'type T = {[string]: number?} export type U<T...> = (T...) -> ()', 'local a = if x then 1 elseif y then 2 else 3', 'local f = function<T>(a: T, ...: number): (T, number) return a, 1 end', 'a.b["c"]:d"x".e = 1', 'const A = 5', 'continue = 5', 'return', 'repeat local z = 1 until z == 1', 'local t = {1; 2, a = 3, ["b"] = 4,}', '--[==[ x ]] ]==] print("ok")', 'local n = 0xFF_FF + 1e-5 + .5 // 2', 'x = y :: any', '@native function f() end', 'local v: Array<Array<number>>= {}'])
    assert.equal(checkLuau(s), null, `${s} -> ${JSON.stringify(checkLuau(s))}`);
});
test('script checker finds mistakes and the right line', () => {
  for (const [s, line] of [['local x = = 3', 1], ['if a then\nb()', 2], ['\nlocal s = "abc\n', 2], ['x++', 1], ['if a != b then end', 1], ['break', 1], ['foo', 1], ['f(1,\n2', 2], ['return 1\nprint(2)', 2], ['a, b', 1], ['for i = 1 do end', 1], ['local t = {1 2}', 1], ['function f() return ... end', 1]])
    assert.equal(checkLuau(s)?.line, line, `${s} -> ${JSON.stringify(checkLuau(s))}`);
});
test('rotation follows Roblox order, and links give place IDs', () => {
  const close = (a, b) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-9)); close(rotationMatrix([0, 90, 0]), [0, 0, 1, 0, 1, 0, -1, 0, 0]); close(rotationMatrix([90, 0, 0]), [1, 0, 0, 0, 0, -1, 0, 1, 0]);
  assert.equal(placeIdFrom('https://www.roblox.com/games/123456/My-Game'), '123456'); assert.equal(placeIdFrom('https://www.roblox.com/de/games/123456/x'), '123456'); assert.equal(placeIdFrom('https://create.roblox.com/dashboard/creations/experiences/999999/places/111111/configure'), '111111'); assert.equal(placeIdFrom('12345678'), '12345678');
  assert.throws(() => placeIdFrom('https://create.roblox.com/dashboard/creations/experiences/999999/overview'), /place ID/); assert.throws(() => placeIdFrom('hello'));
  assert.equal(Buffer.from(attributesToBase64({ A: true }), 'base64').toString('hex'), '01000000010000004' + '10301');
});
test('odd input from an AI is refused or repaired, never crashes', () => {
  const g = newProject(); const bad = (n, a, re) => assert.throws(() => runAction(g, n, a), re);
  bad('write_script', { path: 'Nowhere/X', source: 'x()' }, /must start with/); bad('add_instance', { path: 'Workspace/A', class: '__proto__' }, /not a class/); bad('constructor', {}, /no tool/); bad('add_parts', { parent: 'Workspace' }, /parts/); bad('add_instance', { path: 'Workspace/A', class: 'Part', properties: '{oops' }, /JSON/);
  assert.match(runAction(g, 'add_parts', { parent: 'Workspace', parts: [null, { name: 'ok', size: [1, 'x', 1] }, { name: 'huge', repeat: { count: [1e6, 1, 1], step: [1, 0, 0] } }] }), /Added 0 parts.*Problems/s);
  runAction(g, 'add_instance', { path: 'StarterGui/Hud/L', class: 'TextLabel', properties: { Text: '<&">\u0001', Attributes: { n: 1 }, Tags: ['a', 'b'] } }); assert.equal(g.tree['StarterGui/Hud'].class, 'ScreenGui');
  const x = toRbxlx(g); assert.ok(x.includes('&lt;&amp;&quot;&gt;') && !x.includes('\u0001'));
});

async function app(env) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-')), port = 20000 + Math.floor(Math.random() * 20000);
  const p = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, OPENSTUDDS_HOME: home, OPENSTUDDS_NO_OPEN: '1', PORT: String(port), ...env }, stdio: ['ignore', 'pipe', 'inherit'] }); await once(p.stdout, 'data');
  const origin = `http://localhost:${port}`; const call = async (m, u, b) => { const r = await fetch(origin + '/api' + u, { method: m, headers: { 'x-openstudds': '1', 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const buildGame = async (id, text) => { assert.equal((await call('POST', `/games/${id}/build`, { text })).status, 200); const r = await fetch(`${origin}/api/games/${id}/events`); const t = await r.text(); return t.split('\n\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5))); };
  return { call, buildGame, origin, port, home, stop: () => { p.kill(); fs.rmSync(home, { recursive: true, force: true }); } };
}
test('build, fix its own mistake, sign in, publish', async () => {
  const mock = await startMock(), a = await app({ OPENSTUDDS_ANTHROPIC_URL: mock.url, OPENSTUDDS_ROBLOX_URL: mock.url });
  try {
    let r = await a.call('POST', '/settings/ai/check', { provider: 'anthropic', key: 'wrong' }); assert.match(r.body.error, /did not accept this key/);
    r = await a.call('POST', '/settings/ai/check', { provider: 'anthropic', key: 'good-key' }); assert.equal(r.body.suggested, 'claude-sonnet-5-5');
    r = await a.call('POST', '/settings/ai', { provider: 'anthropic', key: 'good-key', model: 'claude-sonnet-5-5', maxOutput: 128000 }); assert.ok(!JSON.stringify(r.body).includes('good-key'));
    const g = (await a.call('POST', '/games', {})).body; const ev = await a.buildGame(g.id, 'lighthouse'); assert.equal(ev.at(-1).kind, 'ok', JSON.stringify(ev.at(-1)));
    const v = (await a.call('GET', `/games/${g.id}`)).body; const card = v.chat.at(-1).report; assert.deepEqual(card.scores, [5, 8]); assert.ok(card.reached); assert.equal(card.competitors[0].name, 'Tall Tower'); assert.ok(mock.log.some((l) => l.body && JSON.stringify(l.body).includes(Buffer.from('fake-picture').toString('base64'))), 'the reviewer saw the competitor picture'); assert.equal(v.name, 'Lamp Keeper'); assert.equal(v.problems.length, 0); assert.equal(v.scripts.find((s) => s.path.endsWith('Race')).source, SCRIPT_GOOD); assert.ok(v.parts.length > 50);
    const second = mock.log.filter((l) => l.path === '/v1/messages')[1].body; assert.equal(second.messages[1].content[0].signature, 'sig0'); assert.ok(mock.log.some((l) => l.body && JSON.stringify(l.body).includes('"media_type":"image/png"')), 'the AI was shown a picture'); assert.equal(second.messages[2].content[0].tool_use_id, second.messages[1].content.find((b) => b.type === 'tool_use').id);

    r = await a.call('POST', `/games/${g.id}/publish`, { place: '123456', replace: true }); assert.match(r.body.error, /Connect your Roblox/);
    await a.call('POST', '/settings/roblox/app', { clientId: '1234567890', clientSecret: 'app-secret' });
    const back = await fetch(a.origin + '/oauth/start', { redirect: 'manual' }), auth = await fetch(back.headers.get('location'), { redirect: 'manual' }), cb = await fetch(auth.headers.get('location'), { redirect: 'manual' }); assert.equal(cb.headers.get('location'), '/?roblox=connected');
    const replay = await fetch(auth.headers.get('location'), { redirect: 'manual' }); assert.match(decodeURIComponent(replay.headers.get('location')), /expired/);
    r = await a.call('POST', `/games/${g.id}/publish`, { place: 'https://www.roblox.com/games/123456/x' }); assert.equal(r.status, 409);
    r = await a.call('POST', `/games/${g.id}/publish`, { place: 'https://www.roblox.com/games/123456/x', replace: true }); assert.equal(r.body.version, '3', JSON.stringify(r.body)); assert.equal(mock.state.tokens, 2, 'the short-lived token was refreshed once');
    const up = mock.log.find((l) => l.method === 'PATCH'); assert.equal(up.headers.authorization, 'Bearer a2'); const sent = up.raw.toString(); assert.ok(sent.includes('{"assetId":123456,"assetType":"Place","published":true}') && sent.includes('application/xml') && sent.includes('<roblox'));
    await a.call('POST', '/settings/roblox/key', { key: 'roblox-key-abcdefghijklmnop' }); r = await a.call('POST', `/games/${g.id}/publish`, { create: true }); assert.equal(r.body.placeId, '888888'); assert.equal(mock.log.filter((l) => l.method === 'PATCH').at(-1).headers['x-api-key'], 'roblox-key-abcdefghijklmnop');
    r = await a.call('POST', `/games/${g.id}/publish`, { place: '403403', replace: true }); assert.match(r.body.error, /not allowed to publish/);
    r = await a.call('POST', `/games/${g.id}/undo`); assert.equal(r.body.scripts.length, 0); assert.equal(r.body.parts.length, 2);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(a.home, 'settings.json')).mode & 0o777, 0o600);
  } finally { a.stop(); mock.close(); }
});
test('works with an OpenAI-style service', async () => {
  const mock = await startMock(), a = await app({});
  try {
    let r = await a.call('POST', '/settings/ai/check', { provider: 'other', url: mock.url + '/oai' }); assert.deepEqual(r.body.models.map((m) => m.id), ['local-builder']);
    await a.call('POST', '/settings/ai', { provider: 'other', url: mock.url + '/oai', model: 'local-builder' }); const g = (await a.call('POST', '/games', {})).body, ev = await a.buildGame(g.id, 'x'); assert.equal(ev.at(-1).kind, 'ok', JSON.stringify(ev.at(-1)));
    const b = mock.log.filter((l) => l.path.endsWith('completions'))[1].body; assert.equal(b.messages[2].tool_calls[0].extra_content.google.thought_signature, 'keepme'); assert.equal(b.messages[3].role, 'tool'); assert.ok(mock.log.some((l) => l.body && JSON.stringify(l.body).includes('data:image/png;base64,')), 'the AI was shown a picture');
    r = await a.call('POST', '/settings/ai/check', { provider: 'other', url: 'http://example.com/v1' }); assert.equal(r.status, 400);
  } finally { a.stop(); mock.close(); }
});
test('other websites cannot use the local server', async () => {
  const a = await app({});
  try {
    assert.equal((await fetch(a.origin + '/api/games', { method: 'POST', body: '{}' })).status, 403);
    assert.equal((await fetch(a.origin + '/api/games', { method: 'POST', headers: { 'x-openstudds': '1', origin: 'https://evil.example' }, body: '{}' })).status, 403);
    const status = await new Promise((ok) => http.get({ host: '127.0.0.1', port: a.port, path: '/api/settings', headers: { host: 'evil.example' } }, (r) => r.resume().on('end', () => ok(r.statusCode)))); assert.equal(status, 403);
    const st = await new Promise((ok) => http.get({ host: '127.0.0.1', port: a.port, path: '/..%2f..%2fserver.js', headers: { host: `localhost:${a.port}` } }, (r) => r.resume().on('end', () => ok(r.statusCode)))); assert.equal(st, 404);
  } finally { a.stop(); }
});

test('backdoor code is caught, and ordinary code is not', () => {
  const g = newProject();
  for (const s of ['loadstring("x")()', 'local e = getfenv()', 'require(123456)', 'require(tonumber("5"))']) assert.match(runAction(g, 'write_script', { path: 'ServerScriptService/A', type: 'Script', source: s }), /Unsafe code/, s);
  assert.match(runAction(g, 'write_script', { path: 'ServerScriptService/A', type: 'Script', source: '-- loadstring\nlocal m = require(script.Parent.B)\nprint("getfenv")' }), /Syntax is fine/);
});
test('redo, edit, copy, back up and import', async () => {
  const a = await app({});
  try {
    const g = (await a.call('POST', '/games', {})).body, u = `/games/${g.id}`;
    let r = await a.call('PUT', `${u}/script`, { create: true, type: 'Script', path: 'ServerScriptService/New' }); assert.equal(r.body.scripts.length, 1);
    r = await a.call('PUT', `${u}/script`, { create: true, type: 'Script', path: 'ServerScriptService/New' }); assert.equal(r.status, 409);
    r = await a.call('PUT', `${u}/script`, { create: true, type: 'Script', path: 'Nowhere/X' }); assert.equal(r.status, 400);
    r = await a.call('POST', `${u}/undo`); assert.equal(r.body.scripts.length, 0); assert.ok(r.body.canRedo);
    r = await a.call('POST', `${u}/redo`); assert.equal(r.body.scripts.length, 1);
    r = await a.call('DELETE', `${u}/script`, { path: 'ServerScriptService/New' }); assert.equal(r.body.scripts.length, 0);
    await a.call('POST', `${u}/undo`);
    r = await a.call('POST', `${u}/duplicate`); assert.equal(r.body.scripts.length, 1); assert.notEqual(r.body.id, g.id);
    const backup = await (await fetch(`${a.origin}/api${u}/backup`)).json();
    r = await a.call('POST', '/import', { backup }); assert.equal(r.status, 200); assert.equal(r.body.parts.length, 2); assert.equal(r.body.scripts.length, 1);
    r = await a.call('POST', '/import', { backup: { openstudds: 1, tree: { 'Workspace/X': { class: '__proto__', props: {} } } } }); assert.equal(r.status, 400);
    r = await a.call('POST', '/import', { backup: { hello: 1 } }); assert.equal(r.status, 400);
  } finally { a.stop(); }
});

test('practice run finds what cannot be reached', () => {
  const g = newProject();
  runAction(g, 'add_parts', { parent: 'Workspace/Course', parts: [{ name: 'Step', position: [12, 5, 0], size: [6, 1, 6], color: '#888888' }, { name: 'Finish', position: [22, 10, 0], size: [6, 1, 6], color: '#888888' }] });
  assert.ok(playTest(g.tree).ok, playTest(g.tree).summary);
  runAction(g, 'add_parts', { parent: 'Workspace/Course', parts: [{ name: 'Crown', position: [22, 60, 0], size: [4, 1, 4], color: '#FFD700' }] });
  assert.match(playTest(g.tree).summary, /Could NOT reach.*Crown/);
  assert.ok(review(g.tree).score < review(g.tree).of);
});
test('shop code is valid, keeps your ids, and ignores ids from the AI', () => {
  const g = newProject();
  setShop(g, [{ key: 'DoubleCoins', kind: 'GamePass', name: 'Double "coins" \\ more', id: 999 }]);
  assert.equal(shopItems(g.tree)[0].id, 0, 'an AI cannot choose where money goes');
  for (const t of Object.values(g.tree)) if (t.source !== undefined) assert.equal(checkLuau(t.source), null, t.source);
  assert.deepEqual(missingRewards(g.tree), ['DoubleCoins']);
  setShop(g, [{ ...shopItems(g.tree)[0], id: 1234 }], { fromPerson: true });
  setShop(g, [{ key: 'DoubleCoins', kind: 'GamePass', name: 'Double coins' }]);
  assert.equal(shopItems(g.tree)[0].id, 1234);
});
test('compares with popular games and saves the shop', async () => {
  const mock = await startMock(), a = await app({ OPENSTUDDS_ROBLOX_URL: mock.url });
  try {
    const u = `/games/${(await a.call('POST', '/games', {})).body.id}`;
    let r = await a.call('POST', `${u}/compare`, { search: 'tower' }); assert.equal(r.body.games[0].liked, 90); assert.equal(r.body.games[0].about, 'Climb high');
    r = await a.call('PUT', `${u}/shop`, { items: [{ name: 'Speed boost', kind: 'Product', id: 77 }] }); assert.equal(r.body.scripts.length, 4);
    r = await a.call('GET', `${u}/shop`); assert.equal(r.body.items[0].id, 77);
    r = await a.call('GET', `${u}/check`); assert.ok(r.body.review.of > 5 && r.body.run.summary);
  } finally { a.stop(); mock.close(); }
});

test('self-review can be switched off', async () => {
  const mock = await startMock(), a = await app({ OPENSTUDDS_ANTHROPIC_URL: mock.url, OPENSTUDDS_ROBLOX_URL: mock.url });
  try {
    await a.call('POST', '/settings/ai', { provider: 'anthropic', key: 'good-key', model: 'claude-sonnet-5-5' }); const g = (await a.call('POST', '/games', {})).body;
    assert.equal((await a.call('POST', `/games/${g.id}/build`, { text: 'lighthouse', review: false })).status, 200);
    await (await fetch(`${a.origin}/api/games/${g.id}/events`)).text();
    assert.equal(mock.state.ratings, 0); assert.equal((await a.call('GET', `/games/${g.id}`)).body.chat.at(-1).report, undefined);
  } finally { a.stop(); mock.close(); }
});

test('modelled shapes are cut into wedges that land exactly on the outline', () => {
  // Every corner of each wedge's side face must rebuild the triangle it came from.
  for (const tri of [[[0, 0, 0], [8, 0, 0], [2, 5, 0]], [[1, 2, 3], [-4, 7, 1], [5, -2, 9]], [[0, 0, 0], [0, 6, 0], [0, 0, 4]], [[0, 0, 0], [3, 0, 0], [3, 0, 7]]]) {
    let area = 0;
    for (const w of triangle(...tri, 1)) {
      const m = rotationMatrix(w.rot), [, h, d] = w.size;
      const corners = [[0, -h / 2, -d / 2], [0, -h / 2, d / 2], [0, h / 2, d / 2]].map((v) => [0, 1, 2].map((r) => w.pos[r] + m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2]));
      area += (h * d) / 2;
      const [a, b, c] = tri, u = b.map((x, i) => x - a[i]), v = c.map((x, i) => x - a[i]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
      for (const p of corners) assert.ok(Math.abs(p.reduce((s, x, i) => s + (x - a[i]) * n[i], 0) / l) < 0.01, 'corner is off the plane');
      assert.ok(tri.some((t) => corners.some((p) => Math.hypot(...p.map((x, i) => x - t[i])) < 0.01)), 'wedge touches a corner of the triangle');
      if (Math.abs(area - l / 2) < 0.01) area = l / 2;
    }
    const [a, b, c] = tri, u = b.map((x, i) => x - a[i]), v = c.map((x, i) => x - a[i]);
    assert.ok(Math.abs(area - Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2) < 0.01, 'wedges cover the triangle');
  }
  const arch = [[0, 0], [1, 0], [1.5, 1], [2.5, 1], [3, 0], [4, 0], [4, 2], [0, 2]];
  const sum = earClip(arch).reduce((s, [a, b, c]) => s + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2, 0);
  assert.ok(Math.abs(sum - 6.5) < 1e-9, `area ${sum}`);
  assert.throws(() => earClip([[0, 0], [2, 2], [2, 0], [0, 2]]), /crosses itself/);
});
test('models are built, rebuilt, copied, recolored and summed up', () => {
  const g = newProject(), path = 'Workspace/Map/Car';
  const car = { path, position: [20, 0, 0], pieces: [
    { kind: 'extrude', color: '#CC2222', width: 6, outline: [[-7, 1], [-3, 1], [-2, 2], [2, 2], [3, 1], [7, 1], [6, 4], [-6, 4]] },
    { kind: 'cylinder', name: 'Wheel', color: '#111111', size: [1, 2.4, 2.4], at: [3.2, 1.2, 4.5], mirror_x: true },
    { kind: 'lathe', color: '#FFFFFF', profile: [[1, 4], [0.5, 5], [0, 6]], sides: 8 },
    { kind: 'loft', color: '#88CCFF', mirror_points: true, sections: [{ z: 0, points: [[0, 4], [2, 4], [0, 5]] }, { z: 2, points: [[0, 4], [1.5, 4], [0, 4.6]] }] },
    { kind: 'tube', color: '#333333', path: [[0, 4, -5], [0, 6, -5], [2, 6, -5]] },
    { kind: 'nonsense', color: '#000000' },
  ] };
  assert.match(addModel(g, car), /Modelled .*Problems: piece 6/s);
  const count = () => Object.keys(g.tree).filter((p) => p.startsWith(path + '/')).length, first = count(); assert.ok(first > 20);
  g.tree[`${path}/Honk`] = { class: 'Sound', props: {} };
  assert.match(addModel(g, car), /Rebuilt/); assert.equal(count(), first + 1); assert.ok(g.tree[`${path}/Honk`], 'other things in the model stay');
  assert.equal(g.tree[`${path}/Wheel`].props.Position[0], 23.2); assert.equal(g.tree[`${path}/Wheel2`].props.Position[0], 16.8);
  assert.match(copyModel(g, { from: path, copies: [{ name: 'Blue', position: [50, 0, 0], turn: 90, colors: [['#CC2222', '#2244CC']] }] }), /Copied .*Blue/);
  const blue = Object.entries(g.tree).filter(([p]) => p.startsWith('Workspace/Map/Blue/'));
  assert.equal(blue.length, count()); assert.ok(blue.some(([, t]) => t.props.Color === '#2244CC') && !blue.some(([, t]) => t.props.Color === '#CC2222'));
  const text = outline(g.tree); assert.match(text, /Workspace\/Map\/Car \(Model, \d+ parts\)/); assert.ok(!text.includes('Car/Wheel'));
  assert.ok(outline(g.tree, path).includes('Car/Wheel'), 'looking at a model lists its parts');
  assert.ok(toRbxlx(g).includes('<Item class="WedgePart"'));
  assert.throws(() => addModel(g, { path: 'Workspace/Lot', position: [0, 0, 0], pieces: car.pieces }), /already a Part/);
});

test('later changes are checked only as much as they need', async () => {
  const mock = await startMock(), a = await app({ OPENSTUDDS_ANTHROPIC_URL: mock.url, OPENSTUDDS_ROBLOX_URL: mock.url });
  try {
    await a.call('POST', '/settings/ai', { provider: 'anthropic', key: 'good-key', model: 'claude-sonnet-5-5' });
    const g = (await a.call('POST', '/games', {})).body;
    const calls = (name) => mock.log.filter((l) => l.body?.tools?.[0]?.name === name);
    await a.buildGame(g.id, 'lighthouse');
    // First build: one full review without asking, then only a recheck of the fix.
    assert.equal(calls('rate_game').length, 1); assert.equal(calls('decide_recheck').length, 1); assert.equal(calls('recheck_game').length, 1);
    let card = (await a.call('GET', `/games/${g.id}`)).body.chat.at(-1).report;
    assert.equal(card.scope, 'focused'); assert.deepEqual(card.scores, [5, 8]); assert.deepEqual(card.flaws, []); assert.ok(card.requirements.some((q) => q.asked === 'A warmer sky'));
    const focused = JSON.stringify(calls('recheck_game')[0].body); assert.ok(focused.includes('changed Lighting') && !focused.includes('POPULAR COMPETITORS'));
    // A tiny change is not reviewed at all.
    await a.buildGame(g.id, 'tiny tweak');
    const last = (await a.call('GET', `/games/${g.id}`)).body.chat.at(-1);
    assert.equal(calls('rate_game').length, 1); assert.equal(calls('recheck_game').length, 1); assert.match(last.text, /No recheck needed: Only a color changed/); assert.equal(last.report, undefined);
  } finally { a.stop(); mock.close(); }
});
test('changes are summed up, and undo makes an old review out of date', () => {
  const g = newProject(), before = structuredClone(g.tree);
  runAction(g, 'add_parts', { parent: 'Workspace/Map', parts: [{ name: 'Crate', position: [0, 2, 0], size: [2, 2, 2], color: '#885522', repeat: { count: [5, 1, 1], step: [3, 0, 0] } }] });
  g.tree['Workspace/Lot'].props.Color = '#000000';
  const c = changesBetween(before, g.tree); assert.match(c.summary, /added Workspace\/Map\/Crate \(Part, 5 objects\)/); assert.match(c.summary, /changed Workspace\/Lot \(Part\): Color/); assert.ok(c.map && !c.scripts.length);
  assert.equal(changesBetween(g.tree, g.tree).count, 0);
  const report = { requirements: [], flaws: [] }; assert.equal(lastReview([{ role: 'app', report }, { role: 'user', text: 'x' }]), report); assert.equal(lastReview([{ role: 'app', report }, { role: 'app', kind: 'note' }]), null);
});

test('telling it to stop is not mistaken for a request that mentions stopping', () => {
  for (const s of ['stop', 'STOP!!', 'stop this job', 'please stop the job now', "hey stop what you're doing", 'cancel', 'claud stop', 'can you stop this job', 'i said stop']) assert.ok(isStop(s), s);
  for (const s of ['add a stop sign', 'stop the cars clipping into the floor', 'make the lava stop rising', "don't stop", 'the end', 'make a bus stop']) assert.ok(!isStop(s) && !isStop(s, s !== 'make the lava stop rising'), s);
  for (const s of ['stop, that is wrong, make it red', 'stop this job i changed my mind']) assert.ok(isStop(s, true) && !isStop(s), s);
  for (const s of ['do not cancel the build yet', "don't stop the job"]) assert.ok(!isStop(s, true), s);
});
test('a photo is taken in perspective, even from inside or facing straight down', () => {
  const g = newProject();
  const png = (r) => assert.equal(Buffer.from(r.image, 'base64').subarray(1, 4).toString(), 'PNG');
  png(renderPhoto(g.tree)); png(renderPhoto(g.tree, { from: [0, 50, 0], lookAt: [0, 0, 0] })); png(renderPhoto(g.tree, { from: 'here', lookAt: [1] }));
  assert.match(renderPhoto(g.tree, { path: 'Workspace/Spawn' }).note, /of Workspace\/Spawn/); assert.match(renderPhoto(g.tree, { path: 'Workspace/Nothing' }).note, /nothing visible/);
});
test('photos reach the AI, it takes its own, and "stop this job" stops the job', async () => {
  const mock = await startMock({ delay: 150 }), a = await app({ OPENSTUDDS_ANTHROPIC_URL: mock.url, OPENSTUDDS_ROBLOX_URL: mock.url });
  try {
    await a.call('POST', '/settings/ai', { provider: 'anthropic', key: 'good-key', model: 'claude-sonnet-5-5' });
    const g = (await a.call('POST', '/games', {})).body, jpeg = Buffer.from([255, 216, 255, 224, 1, 2, 3, 4]).toString('base64');
    const send = async (body) => a.call('POST', `/games/${g.id}/build`, { review: false, ...body });
    const finished = async () => (await (await fetch(`${a.origin}/api/games/${g.id}/events`)).text());
    const chat = async () => (await a.call('GET', `/games/${g.id}`)).body.chat;
    assert.match((await send({ text: 'x', photos: [{ data: Buffer.from('<svg/>').toString('base64') }] })).body.error, /Only JPG/);
    assert.match((await send({ text: 'x', photos: Array(5).fill({ data: jpeg }) })).body.error, /up to 4/);

    assert.equal((await send({ text: 'photograph the lot', photos: [{ data: jpeg }] })).status, 200); await finished();
    const first = mock.log.find((l) => l.body).body.messages[0].content;
    assert.ok(first.some((c) => c.type === 'image' && c.source.media_type === 'image/jpeg' && c.source.data === jpeg), 'the AI was sent the photo');
    let [mine, reply] = (await chat()).slice(-2);
    const got = await fetch(`${a.origin}/api/photos/${mine.photos[0]}`); assert.equal(got.headers.get('content-type'), 'image/jpeg'); assert.equal(Buffer.from(await got.arrayBuffer()).toString('base64'), jpeg);
    assert.equal(reply.seen.length, 1); assert.equal((await fetch(`${a.origin}/api/photos/${reply.seen[0]}`)).headers.get('content-type'), 'image/png');
    assert.equal((await fetch(`${a.origin}/api/photos/..%2Fsettings.json`)).status, 404);

    // A follow-up without new photos still shows the AI the ones being talked about.
    await send({ text: 'photograph it again' }); await finished();
    assert.ok(JSON.stringify(mock.log.filter((l) => l.body).at(-1).body.messages[0]).includes(jpeg));

    await send({ text: 'lighthouse' });
    assert.match((await send({ text: 'add a stop sign' })).body.error, /Still working/);
    const stop = (await send({ text: 'stop this job' })).body; assert.deepEqual([stop.stopped, stop.wasRunning, stop.keep], [true, true, false]);
    assert.match(await finished(), /"kind":"stopped"/);
    [mine, reply] = (await chat()).slice(-2); assert.equal(mine.text, 'stop this job'); assert.equal(reply.kind, 'stopped');
    const asked = mock.log.filter((l) => l.body).length; await new Promise((ok) => setTimeout(ok, 600)); assert.equal(mock.log.filter((l) => l.body).length, asked, 'nothing more is asked of the AI');
    // Said when nothing is running, it is answered without spending anything.
    assert.equal((await send({ text: 'stop' })).body.wasRunning, false); assert.equal(mock.log.filter((l) => l.body).length, asked);

    await a.call('DELETE', `/games/${g.id}`); assert.deepEqual(fs.readdirSync(path.join(a.home, 'photos')), []);
  } finally { a.stop(); mock.close(); }
});

test('things deleted by hand are reported to the AI until they come back', async () => {
  const g = newProject(); assert.equal(removedNote(g), '');
  const lot = structuredClone(g.tree['Workspace/Lot']);
  remember(g, 'Workspace/Lot'); runAction(g, 'delete', { path: 'Workspace/Lot' });
  assert.match(removedNote(g), /Workspace\/Lot \(Part, was at \[0,0,0\].*since your last turn/s);
  markSeen(g); assert.ok(!removedNote(g).includes('since your last turn'));
  g.tree['Workspace/Lot'] = lot; assert.equal(removedNote(g), '', 'undo or a rebuild takes it off the list');

  const mock = await startMock(), a = await app({ OPENSTUDDS_ANTHROPIC_URL: mock.url, OPENSTUDDS_ROBLOX_URL: mock.url });
  try {
    await a.call('POST', '/settings/ai', { provider: 'anthropic', key: 'good-key', model: 'claude-sonnet-5-5' });
    const id = (await a.call('POST', '/games', {})).body.id;
    assert.equal((await a.call('POST', `/games/${id}/delete`, { path: 'Workspace/Nothing' })).status, 404);
    assert.equal((await a.call('POST', `/games/${id}/delete`, { path: 'Lighting' })).status, 404);
    await a.call('POST', `/games/${id}/delete`, { path: 'Workspace/Lot' });
    const v = (await a.call('POST', `/games/${id}/delete`, { path: 'Workspace/Spawn' })).body;
    assert.equal(v.parts.length, 0); assert.deepEqual(v.chat.map((m) => m.text), ['You deleted Lot, Spawn.']); assert.ok(v.canUndo);
    await a.buildGame(id, 'lighthouse');
    const first = mock.log.find((l) => l.body).body.messages[0].content[0].text;
    assert.ok(first.includes('deleted these by hand') && first.includes('- Workspace/Lot (Part') && first.includes('- Workspace/Spawn'), first);
    assert.ok(mock.log.some((l) => l.body?.tools?.[0]?.name === 'rate_game' && JSON.stringify(l.body.messages[0]).includes('deleted these by hand')), 'the reviewer knows too');
  } finally { a.stop(); mock.close(); }
});

test('a map can be far bigger than one Roblox part, and stays walkable', () => {
  const g = newProject(); runAction(g, 'delete', { path: 'Workspace/Lot' });
  assert.match(runAction(g, 'add_parts', { parent: 'Workspace/Map', parts: [{ name: 'Ground', position: [0, -0.5, 0], size: [10000, 1, 6000], color: '#557744' }] }), /Added 15 parts/);
  const tiles = Object.entries(g.tree).filter(([p]) => p.startsWith('Workspace/Map/Ground')).map(([, t]) => t.props);
  const edge = (k, side) => tiles.reduce((n, t) => (side > 0 ? Math.max : Math.min)(n, t.Position[k] + side * t.Size[k] / 2), -side * Infinity);
  assert.deepEqual([edge(0, -1), edge(0, 1), edge(2, -1), edge(2, 1)], [-5000, 5000, -3000, 3000]); assert.ok(tiles.every((t) => t.Size.every((n) => n <= 2048)));
  assert.match(runAction(g, 'set_properties', { path: 'Workspace/Map/Ground', properties: { Size: [5000, 1, 10] } }), /cut to that/); assert.equal(g.tree['Workspace/Map/Ground'].props.Size[0], 2048);
  assert.match(runAction(g, 'add_parts', { parent: 'Workspace/Map', parts: [{ name: 'Pole', shape: 'Cylinder', position: [0, 5, 0], size: [3000, 2, 2], color: '#FFFFFF' }] }), /cut to 2048/);
  assert.match(runAction(g, 'add_parts', { parent: 'Workspace/Woods', parts: [{ name: 'Tree', position: [-2500, 5, -2500], size: [2, 10, 2], color: '#2E6B30', repeat: { count: [50, 1, 60], step: [80, 0, 60] } }, { name: 'Crate', position: [-2500, 5, 2000], size: [2, 2, 2], color: '#885522', repeat: { count: [50, 1, 40], step: [80, 0, 10] } }] }), /Added 5000 parts/);
  assert.ok(playTest(g.tree).summary.includes('can reach'));
});
