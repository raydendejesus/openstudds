// Stand-ins for the AI services and Roblox, used only by the tests.
import http from 'node:http';
import crypto from 'node:crypto';

const rocks = Array.from({ length: 34 }, (_, i) => { const a = i * 0.62, r = 25 - i * 0.2; return { name: 'Rock', position: [Math.cos(a) * r, 2 + i * 2.6, Math.sin(a) * r], size: [8, 1.6, 7], rotation: [0, -a * 57.3, 0], color: i % 3 ? '#6E7F8D' : '#8798A5', material: 'Slate', tags: ['Step'] }; });
export const SCRIPT_BAD = 'local Players = game:GetService("Players")\nPlayers.PlayerAdded:Connect(function(player)\n\tlocal stats = Instance.new("Folder")\n\tstats.Name = "leaderstats"\n\tstats.Parent = player\n';
export const SCRIPT_GOOD = SCRIPT_BAD + 'end)\n';
export const PLAN = [
  { text: 'Building a stormy lighthouse on a small island.', calls: [['set_game_info', { name: 'Lamp Keeper', summary: 'Climb the rocks around the lighthouse and relight the lamp.' }], ['delete', { path: 'Workspace/Lot' }]] },
  { calls: [['add_parts', { parent: 'Workspace/Island', parts: [
    { name: 'Sea', position: [0, -5, 0], size: [420, 2, 420], color: '#2F7FA8', material: 'SmoothPlastic' }, { name: 'Shore', shape: 'Cylinder', position: [0, -2.5, 0], size: [4, 130, 130], rotation: [0, 0, 90], color: '#E3CF9B', material: 'Sand' }, { name: 'Grass', shape: 'Cylinder', position: [0, -0.5, 0], size: [1.6, 104, 104], rotation: [0, 0, 90], color: '#6FAF5C', material: 'Grass' },
    { name: 'Dock', position: [60, 0, 0], size: [4, 1, 10], color: '#8A5A3A', material: 'WoodPlanks', repeat: { count: [9, 1, 1], step: [4.6, 0, 0] } }] }],
  ['add_parts', { parent: 'Workspace/Lighthouse', parts: [
    ...Array.from({ length: 6 }, (_, i) => ({ name: 'Tower', shape: 'Cylinder', position: [0, 8 + i * 15, 0], size: [15, 26 - i * 1.8, 26 - i * 1.8], rotation: [0, 0, 90], color: i % 2 ? '#F4F1E8' : '#C8443A', material: 'SmoothPlastic' })),
    { name: 'Deck', shape: 'Cylinder', position: [0, 91.5, 0], size: [2, 30, 30], rotation: [0, 0, 90], color: '#39434F', material: 'Metal' }, { name: 'Glass', shape: 'Cylinder', position: [0, 98, 0], size: [11, 13, 13], rotation: [0, 0, 90], color: '#CFEFFF', material: 'Glass', transparency: 0.5 }, { name: 'Lamp', shape: 'Ball', position: [0, 98, 0], size: [8, 8, 8], color: '#FFD95A', material: 'Neon' }, { name: 'Roof', shape: 'Cylinder', position: [0, 105, 0], size: [3, 17, 17], rotation: [0, 0, 90], color: '#C8443A', material: 'SmoothPlastic' },
    { name: 'HouseWall', position: [-30, 5, 24], size: [18, 10, 14], color: '#F4F1E8', material: 'Plaster' }, { name: 'RoofA', shape: 'Wedge', position: [-30, 13, 20], size: [20, 6, 8], rotation: [0, 0, 0], color: '#39526B', material: 'Slate' }, { name: 'RoofB', shape: 'Wedge', position: [-30, 13, 28], size: [20, 6, 8], rotation: [0, 180, 0], color: '#39526B', material: 'Slate' }] }],
  ['add_parts', { parent: 'Workspace/Climb', parts: rocks }]] },
  { calls: [['set_properties', { path: 'Workspace/Spawn', properties: '{"Position":[42,0.8,14]}' }], ['set_properties', { path: 'Lighting', properties: { ClockTime: 17.2 } }], ['add_instance', { path: 'ReplicatedStorage/LampLit', class: 'RemoteEvent' }], ['add_instance', { path: 'StarterGui/Hud/Timer', class: 'TextLabel', properties: '{"Size":[0.3,0,0.08,0],"Position":[0.35,0,0.02,0],"Text":"0.0","TextScaled":true,"BackgroundColor3":"#1B2A49","TextColor3":"#FFFFFF"}' }], ['write_script', { path: 'ServerScriptService/Race', type: 'Script', source: SCRIPT_BAD }]] },
  { text: 'All done!', calls: [] },
  { calls: [['write_script', { path: 'ServerScriptService/Race', type: 'Script', source: SCRIPT_GOOD }], ['write_script', { path: 'StarterPlayer/StarterPlayerScripts/TimerView', type: 'LocalScript', source: 'local event = game:GetService("ReplicatedStorage"):WaitForChild("LampLit")\nevent.OnClientEvent:Connect(function(seconds: number)\n\tprint(`Lit in {seconds} seconds`)\nend)\n' }]] },
  { text: 'Let me check it over.', calls: [['look_at_map', {}]] },
  { text: 'You have a lighthouse on a small island, with a spiral of rocks to climb. Jump up from the dock, touch the lamp, and try to beat your time. Next, we could add waves that knock loose rocks into the sea.', calls: [] },
];

const read = async (req) => { const c = []; for await (const x of req) c.push(x); return Buffer.concat(c); };
export async function startMock({ delay = 0, port = 0 } = {}) {
  const log = []; const state = { tokens: 0, polls: 0, ratings: 0 };
  const srv = http.createServer(async (req, res) => {
    const raw = await read(req), url = new URL(req.url, 'http://x'); const entry = { method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers, raw }; log.push(entry);
    const json = (b, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    const wait = () => new Promise((ok) => setTimeout(ok, delay));
    // AI, Claude style
    if (url.pathname === '/v1/models') return req.headers['x-api-key'] === 'good-key' ? json({ data: [{ id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', max_tokens: 128000 }, { id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', max_tokens: 128000 }] }) : json({ error: { message: 'invalid x-api-key' } }, 401);
    if (url.pathname === '/v1/messages') {
      const b = JSON.parse(raw); entry.body = b; const n = b.messages.filter((m) => m.role === 'assistant').length;
      const rating = b.tools?.some((t) => t.name === 'rate_game');
      const tool = b.tools?.[0]?.name, asked = JSON.stringify(b.messages[0]);
      const p = tool === 'decide_recheck' ? { calls: [['decide_recheck', asked.includes('tiny') ? { mode: 'none', reason: 'Only a color changed.' } : { mode: 'focused', reason: 'Only the lighting changed.' }]] }
        : tool === 'recheck_game' ? { calls: [['recheck_game', { items: [{ n: 1, result: 'done' }, { asked: 'A warmer sky', result: 'done' }], fixed_flaws: [1], new_problems: [], score: 8, verdict: 'Better.' }]] }
        : String(b.messages[0].content[0]?.text).split('Request:\n').at(-1).includes('photograph') && !rating ? (n ? { text: 'Looked.', calls: [] } : { calls: [['take_photo', {}]] })
        : rating ? { calls: [['rate_game', { score: state.ratings++ ? 8 : 5, bar: 8, verdict: 'Close.', requirements: [{ asked: 'A lighthouse', result: 'done' }], flaws: ['The sea is bare'] }]] } : JSON.stringify(b.messages.at(-1)).includes('A strict reviewer') ? { calls: [['set_properties', { path: 'Lighting', properties: { ClockTime: 18 } }]] } : PLAN[n] || { text: PLAN.at(-1).text, calls: [] };
      res.writeHead(200, { 'content-type': 'text/event-stream' }); const ev = (o) => res.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
      ev({ type: 'message_start', message: { usage: { input_tokens: 1000, output_tokens: 1 } } }); let i = 0;
      ev({ type: 'content_block_start', index: i, content_block: { type: 'thinking', thinking: '' } }); ev({ type: 'content_block_delta', index: i, delta: { type: 'signature_delta', signature: 'sig' + n } }); ev({ type: 'content_block_stop', index: i++ });
      if (p.text) { ev({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }); for (const w of p.text.split(/(?<= )/)) { ev({ type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: w } }); if (delay) await new Promise((ok) => setTimeout(ok, 12)); } ev({ type: 'content_block_stop', index: i++ }); }
      for (const [name, args] of p.calls) { ev({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: `t${n}_${i}`, name, input: {} } }); const s = JSON.stringify(args); for (let k = 0; k < s.length; k += 700) ev({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: s.slice(k, k + 700) } }); ev({ type: 'content_block_stop', index: i++ }); await wait(); }
      ev({ type: 'message_delta', delta: { stop_reason: p.calls.length ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 500 } }); ev({ type: 'message_stop' }); return res.end();
    }
    // AI, OpenAI style
    if (url.pathname === '/oai/models') return json({ data: [{ id: 'local-builder' }, { id: 'text-embedding-x' }] });
    if (url.pathname === '/oai/chat/completions') {
      const b = JSON.parse(raw); entry.body = b; const n = b.messages.filter((m) => m.role === 'assistant').length; const rating = b.tools?.some((t) => t.function.name === 'rate_game');
      const p = rating ? { calls: [['rate_game', { score: 9, bar: 8, verdict: 'Good.', requirements: [], flaws: [] }]] } : PLAN[n]; res.writeHead(200, { 'content-type': 'text/event-stream' }); const ev = (o) => res.write(`data: ${JSON.stringify(o)}\r\n\r\n`);
      if (p.text) ev({ choices: [{ delta: { content: p.text } }] });
      p.calls.forEach(([name, args], i) => { const s = JSON.stringify(args), h = Math.floor(s.length / 2); ev({ choices: [{ delta: { tool_calls: [{ index: i, id: `c${n}_${i}`, type: 'function', extra_content: { google: { thought_signature: 'keepme' } }, function: { name, arguments: s.slice(0, h) } }] } }] }); ev({ choices: [{ delta: { tool_calls: [{ index: i, function: { arguments: s.slice(h) } }] } }] }); });
      ev({ choices: [{ delta: {}, finish_reason: p.calls.length ? 'tool_calls' : 'stop' }] }); ev({ choices: [], usage: { prompt_tokens: 900, completion_tokens: 300 } }); res.write('data: [DONE]\r\n\r\n'); return res.end();
    }
    // Roblox
    if (url.pathname === '/search-api/omni-search') return json({ searchResults: [{ contents: [{ contentType: 'Game', universeId: 5, rootPlaceId: 55, name: 'Tall Tower', playerCount: 900, totalUpVotes: 90, totalDownVotes: 10 }] }] });
    if (url.pathname === '/v1/games/multiget/thumbnails') return json({ data: [{ universeId: 5, thumbnails: [{ imageUrl: `http://${req.headers.host}/thumb.png` }] }] });
    if (url.pathname === '/thumb.png') { res.writeHead(200, { 'content-type': 'image/Png' }); return res.end(Buffer.from('fake-picture')); }
    if (url.pathname === '/v1/games') return json({ data: [{ id: 5, visits: 1000, description: 'Climb\nhigh' }] });
    if (url.pathname === '/oauth/v1/authorize') { state.challenge = url.searchParams.get('code_challenge'); const to = new URL(url.searchParams.get('redirect_uri')); to.searchParams.set('code', 'the-code'); to.searchParams.set('state', url.searchParams.get('state')); res.writeHead(302, { location: to.href }); return res.end(); }
    if (url.pathname === '/oauth/v1/token') {
      const f = new URLSearchParams(raw.toString()); if (f.get('client_secret') !== 'app-secret') return json({ error: 'invalid_client' }, 401);
      if (f.get('grant_type') === 'authorization_code') { const ok = f.get('code') === 'the-code' && crypto.createHash('sha256').update(f.get('code_verifier')).digest('base64url') === state.challenge; if (!ok) return json({ error: 'invalid_grant' }, 400); }
      else if (f.get('refresh_token') !== 'r' + state.tokens) return json({ error: 'invalid_grant' }, 400);
      state.tokens++; return json({ access_token: 'a' + state.tokens, refresh_token: 'r' + state.tokens, expires_in: state.tokens === 1 ? 30 : 899, scope: 'openid profile asset:write universe:publish' });
    }
    if (url.pathname === '/oauth/v1/userinfo') return json({ sub: '42', preferred_username: 'TestBuilder' });
    if (url.pathname === '/oauth/v1/token/revoke') { res.writeHead(200); return res.end(); }
    const authed = req.headers['x-api-key'] === 'roblox-key-abcdefghijklmnop' || req.headers.authorization === 'Bearer a' + state.tokens; if (!authed) return json({ message: 'Invalid API Key' }, 401);
    if (url.pathname === '/universes/v1/universes/create') return json({ universeId: 777, rootPlaceId: 888888 });
    if (req.method === 'PATCH' && url.pathname.startsWith('/assets/v1/assets/')) { if (url.pathname.endsWith('/403403')) return json({ message: 'Insufficient scope' }, 403); state.polls = 0; return json({ path: 'operations/op-1' }); }
    if (url.pathname === '/assets/v1/operations/op-1') return json(state.polls++ ? { path: 'operations/op-1', done: true, response: { revisionId: '3', isPublished: true } } : { path: 'operations/op-1', done: false });
    json({ message: 'not found' }, 404);
  });
  await new Promise((ok) => srv.listen(port, '127.0.0.1', ok)); return { url: `http://127.0.0.1:${srv.address().port}`, log, state, close: () => srv.close() };
}
if (process.argv[1]?.endsWith('mock.js')) { const m = await startMock({ delay: 250, port: 4990 }); console.log('mock at', m.url); }
