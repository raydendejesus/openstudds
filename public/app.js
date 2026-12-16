const $ = (s) => document.querySelector(s);
/** Builds elements. Text always goes in as text, never as HTML. */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v === true ? '' : v); }
  el.append(...kids.flat().filter((x) => x != null && x !== false)); return el;
}
async function api(method, path, data) {
  let r; try { r = await fetch('/api' + path, { method, headers: { 'x-tinkerlot': '1', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data && JSON.stringify(data) }); }
  catch { throw new Error('Tinkerlot is not running. Start it again, then reload this page.'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong. Try again.'), { status: r.status }); return j;
}
let settings, game = null, world = null, live = null, stream = null, script = null, dirty = false, toastTimer;
const remember = { get: () => { try { return localStorage.getItem('game'); } catch { return null; } }, set: (v) => { try { localStorage.setItem('game', v); } catch { /* fine */ } } };
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('on'), 4500); }
const attempt = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };

const IDEAS = [
  ['Lighthouse climb', 'Jump up a spiral of rocks in a storm, relight the lamp, and race to beat your best time.'],
  ['Mushroom market', 'Grow glowing mushrooms, sell them at a stall, and buy bigger garden beds.'],
  ['The floor is shrinking', 'Tiles drop away each round and the last player standing wins.'],
];

// ---------- chat ----------
const stepList = (actions, now) => h('ul', { className: 'steps' }, actions.map((a) => h('li', { className: a.ok ? '' : 'bad' }, a.text)), now && h('li', { className: 'now' }, now));
function message(m) {
  if (m.role === 'user') return h('div', { className: 'msg user' }, m.text);
  return h('div', { className: 'msg ' + (m.kind || '') }, m.actions?.length ? h('details', { className: 'steps-wrap' }, h('summary', {}, `${m.actions.length} step${m.actions.length === 1 ? '' : 's'}`), stepList(m.actions)) : null, m.text);
}
function drawChat() {
  const box = $('#chat'), low = box.scrollHeight - box.scrollTop - box.clientHeight < 90, kids = [];
  if (!game?.chat.length && !live) {
    kids.push(h('div', { className: 'hello' }, h('h1', {}, 'What goes on your lot?'),
      settings.ai.ready ? h('p', {}, 'Say what players do and what the place looks like. You can change anything afterwards by asking.') : [h('p', {}, 'Describe a Roblox game and an AI builds it here. First, connect an AI with your own key.'), h('button', { className: 'primary', style: 'margin-bottom:18px', onclick: aiDialog }, 'Add your AI key')],
      h('div', { className: 'ideas' }, IDEAS.map(([t, d]) => h('button', { onclick: () => { $('#prompt').value = `${t}: ${d}`; $('#prompt').focus(); } }, h('b', {}, t), h('span', {}, d))))));
  } else {
    kids.push(...game.chat.map(message));
    if (live) kids.push(h('div', { className: 'msg' }, stepList(live.actions, live.doing), live.text));
  }
  box.replaceChildren(...kids); if (low || live?.first) { box.scrollTop = box.scrollHeight; if (live) live.first = false; }
}
const compact = (n) => (n > 1e6 ? (n / 1e6).toFixed(1) + 'M' : n > 999 ? Math.round(n / 1e3) + 'K' : String(n));
function drawChrome() {
  const busy = Boolean(live), bad = game?.problems.filter((p) => p.level !== 'note') || [];
  $('#gameName').textContent = game?.name || 'Tinkerlot'; document.title = game ? `${game.name} – Tinkerlot` : 'Tinkerlot';
  $('#sendBtn').hidden = busy; $('#stopBtn').hidden = !busy; $('#prompt').disabled = busy;
  $('#undoBtn').disabled = busy || !game?.canUndo; $('#publishBtn').disabled = busy; $('#fileBtn').href = game ? `/api/games/${game.id}/file` : '#'; $('#fileBtn').setAttribute('aria-disabled', busy || !game);
  const u = game?.usage; $('#meter').textContent = u?.input ? `${compact(u.input + u.output)} tokens used` : ''; $('#meter').title = u?.input ? `${u.input.toLocaleString()} read, ${u.output.toLocaleString()} written. Your AI service bills these to your key.` : '';
  const pb = $('#problemsBtn'); pb.hidden = busy || !bad.length; pb.textContent = `${bad.length} thing${bad.length === 1 ? '' : 's'} to fix`;
}
function drawGame(fresh) {
  if (world) world.show(game.parts, game.lighting, fresh);
  if (fresh) $('#picked').hidden = true;
  drawScripts(); drawChat(); drawChrome();
}
async function openGame(id) { closeStream(); live = null; script = null; dirty = false; game = await api('GET', `/games/${id}`); remember.set(id); drawGame(true); if (game.building) follow(); }
function closeStream() { stream?.close(); stream = null; }
let pulling = null;
function pull(fresh = false) { const id = game.id; return pulling ??= api('GET', `/games/${id}`).then((g) => { if (game.id === id) { game = g; drawGame(fresh); } }).catch(() => {}).finally(() => { pulling = null; }); }
function follow() {
  closeStream(); live = { actions: [], text: '', doing: 'Thinking it through', step: 0, first: true }; drawChat(); drawChrome();
  const es = stream = new EventSource(`/api/games/${game.id}/events`); let due = false, replay = 0;
  es.onopen = () => { if (replay++) { live.actions = []; live.text = ''; live.step = 0; } };
  const soon = () => { if (!due) { due = true; requestAnimationFrame(() => { due = false; if (live) drawChat(); }); } };
  es.onmessage = async (ev) => {
    const e = JSON.parse(ev.data); if (es !== stream) return;
    if (e.type === 'text') { if (e.step !== live.step) { live.step = e.step; live.text = ''; } live.text += e.text; soon(); }
    else if (e.type === 'doing') { live.doing = e.text; soon(); }
    else if (e.type === 'action') { live.actions.push(e); live.doing = 'Thinking it through'; soon(); }
    else if (e.type === 'usage') { game.usage = e.usage; drawChrome(); }
    else if (e.type === 'changed') pull();
    else if (e.type === 'done') { closeStream(); await pulling; live = null; await pull(); drawChat(); drawChrome(); if (!$('#prompt').closest('[hidden]')) $('#prompt').focus({ preventScroll: true }); }
  };
}
$('#composer').addEventListener('submit', attempt(async (ev) => {
  ev.preventDefault(); const box = $('#prompt'), text = box.value.trim(); if (!text) return box.focus();
  if (!settings.ai.ready) return aiDialog();
  if (!game) { game = await api('POST', '/games', {}); remember.set(game.id); if (world) world.show(game.parts, game.lighting, true); }
  await api('POST', `/games/${game.id}/build`, { text }); box.value = ''; game.chat.push({ role: 'user', text }); follow();
}));
$('#prompt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#composer').requestSubmit(); } });
$('#stopBtn').addEventListener('click', attempt(() => api('POST', `/games/${game.id}/stop`)));
$('#undoBtn').addEventListener('click', attempt(async () => { game = await api('POST', `/games/${game.id}/undo`); script = null; dirty = false; drawGame(false); toast('Undid the last change'); }));

// ---------- games menu ----------
const menu = $('#gamesMenu'), closeMenu = () => { menu.hidden = true; $('#gamesBtn').setAttribute('aria-expanded', 'false'); };
$('#gamesBtn').addEventListener('click', attempt(async () => {
  if (!menu.hidden) return closeMenu(); const list = await api('GET', '/games');
  menu.replaceChildren(h('div', { className: 'item' }, h('button', { className: 'new', role: 'menuitem', onclick: attempt(async () => { closeMenu(); const g = await api('POST', '/games', {}); await openGame(g.id); }) }, 'New game')),
    game && h('div', { className: 'item' }, h('button', { role: 'menuitem', onclick: () => { closeMenu(); renameDialog(); } }, 'Rename this game')),
    ...list.map((g) => h('div', { className: 'item', 'aria-current': g.id === game?.id }, h('button', { role: 'menuitem', onclick: attempt(async () => { closeMenu(); await openGame(g.id); }) }, g.name), h('button', { className: 'del', 'aria-label': `Delete ${g.name}`, onclick: () => { closeMenu(); deleteDialog(g); } }, 'Delete'))));
  menu.hidden = false; $('#gamesBtn').setAttribute('aria-expanded', 'true'); menu.querySelector('button').focus();
}));
document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !e.target.closest('#gamesMenu, #gamesBtn')) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { closeMenu(); $('#gamesBtn').focus(); } });

// ---------- panes and scripts ----------
function pane(name) {
  $('#app').dataset.pane = name; const wide = innerWidth > 860, shown = wide && name === 'chat' ? 'world' : name;
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.pane === shown))); $('#scripts').hidden = shown !== 'scripts'; if (shown !== 'world') $('#picked').hidden = true; if (shown === 'world') world?.resize();
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => pane(b.dataset.pane)));
addEventListener('resize', () => pane($('#app').dataset.pane));
function drawScripts() {
  const list = game?.scripts || [], text = $('#scriptText');
  if (!list.some((s) => s.path === script)) { script = list[0]?.path || null; dirty = false; }
  const kind = { Script: 'Runs on the server', LocalScript: 'Runs for each player', ModuleScript: 'Shared code' };
  $('#scriptList').replaceChildren(...(list.length ? list.map((s) => h('button', { 'aria-current': String(s.path === script), className: game.problems.some((p) => p.path === s.path && p.level === 'error') ? 'err' : '', onclick: () => { if (dirty && !confirm('Leave without saving your changes to this script?')) return; script = s.path; dirty = false; drawScripts(); } }, s.path.split('/').at(-1), h('small', {}, kind[s.type]))) : [h('p', {}, 'Scripts show up here once you build something.')]));
  const cur = list.find((s) => s.path === script), err = game?.problems.find((p) => p.path === script && p.level === 'error');
  if (!dirty) text.value = cur?.source || ''; text.disabled = !cur || Boolean(live); $('#saveScript').disabled = !dirty || Boolean(live);
  $('#scriptPath').replaceChildren(cur ? cur.path : '', err ? h('div', { className: 'err' }, `Line ${err.line}: ${err.message}`) : '');
}
$('#scriptText').addEventListener('input', () => { dirty = true; $('#saveScript').disabled = false; });
$('#scriptText').addEventListener('keydown', (e) => { if (e.key === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (dirty) $('#saveScript').click(); } });
$('#saveScript').addEventListener('click', attempt(async () => { game = await api('PUT', `/games/${game.id}/script`, { path: script, source: $('#scriptText').value }); dirty = false; drawGame(false); toast('Script saved'); }));
$('#problemsBtn').addEventListener('click', () => {
  const list = game.problems.filter((p) => p.level !== 'note'), say = (p) => `${p.path ? p.path + (p.line ? ` line ${p.line}` : '') + ': ' : ''}${p.message}`;
  openDialog(h('h2', {}, 'Things to fix'), h('ul', {}, list.map((p) => h('li', {}, say(p)))), foot(h('button', { className: 'primary', onclick: () => { close(); $('#prompt').value = 'Fix these problems:\n' + list.map(say).join('\n'); pane('chat'); $('#composer').requestSubmit(); } }, 'Ask the AI to fix them')));
});

// ---------- dialogs ----------
const dialog = $('#dialog'), close = () => dialog.close();
dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });
function openDialog(...kids) { dialog.replaceChildren(h('div', { className: 'sheet' }, ...kids)); if (!dialog.open) dialog.showModal(); dialog.scrollTop = 0; }
const foot = (...b) => h('div', { className: 'foot' }, h('button', { className: 'secondary', type: 'button', onclick: close }, 'Close'), ...b);
const ext = (url, text) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text);
const field = (label, input, hint) => h('label', { className: 'field' }, h('span', {}, label), input, hint && h('small', {}, hint));
const secret = (props) => h('input', { type: 'password', autocomplete: 'off', spellcheck: false, ...props });
function guard(btn, err, busyText, fn) { const label = btn.textContent; return async (e) => { e?.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = busyText; try { await fn(); } catch (x) { err.textContent = x.message; } finally { btn.disabled = false; btn.textContent = label; } }; }
const errLine = () => h('p', { className: 'err', role: 'alert' });

function renameDialog() {
  const i = h('input', { value: game.name, maxLength: 50, required: true }), save = h('button', { className: 'primary' }, 'Save name'), err = errLine();
  openDialog(h('form', { onsubmit: guard(save, err, 'Saving', async () => { game = await api('PATCH', `/games/${game.id}`, { name: i.value }); drawChrome(); close(); }) }, h('h2', {}, 'Rename this game'), field('Name', i, 'This is the name in Tinkerlot. Change the name players see in the Roblox Creator Dashboard.'), err, foot(save))); i.select();
}
function deleteDialog(g) {
  const b = h('button', { className: 'secondary danger' }, 'Delete game'), err = errLine();
  b.addEventListener('click', guard(b, err, 'Deleting', async () => { await api('DELETE', `/games/${g.id}`); close(); if (g.id === game?.id) { game = null; await boot(); } toast('Game deleted'); }));
  openDialog(h('h2', {}, `Delete ${g.name}?`), h('p', {}, 'This removes it from Tinkerlot for good. Anything already published to Roblox stays there.'), err, foot(b));
}

function aiDialog() {
  const a = settings.ai; let pick = a.provider || 'anthropic', models = null; const err = errLine(), body = h('div'), save = h('button', { className: 'primary' });
  const steps = h('input', { type: 'number', min: 5, max: 150, value: settings.maxSteps }); let key, url, sel;
  const drawBody = () => {
    const p = settings.providers.find((x) => x.id === pick), has = a.provider === pick && a.hasKey; models = null; err.textContent = '';
    key = secret({ placeholder: has ? 'Saved. Paste a new one to replace it' : 'Paste your key' }); url = h('input', { type: 'url', placeholder: 'http://localhost:11434/v1', value: a.provider === 'other' ? a.url || '' : '' });
    for (const i of [key, url]) i.addEventListener('input', () => { if (models) { models = null; pickBox.replaceChildren(); save.textContent = 'Check key'; } });
    const pickBox = body.pickBox = h('div');
    body.replaceChildren(pick === 'other' ? field('Address', url, 'Any service that works like OpenAI, including Ollama or LM Studio running on this computer.') : h('p', { className: 'hint' }, `Get a key from `, ext(p.keyPage, `your ${p.label} account`), '. You pay that service for what you use.'), field(pick === 'other' ? 'Key, if it needs one' : `${p.label} key`, key), pickBox);
    save.textContent = 'Check key';
  };
  const data = () => ({ provider: pick, key: key.value, url: url.value });
  const submit = () => guard(save, err, models ? 'Saving' : 'Checking', async () => {
    if (!models) {
      const r = await api('POST', '/settings/ai/check', data()); models = r.models; const want = (a.provider === pick && models.some((m) => m.id === a.model) && a.model) || r.suggested || '';
      sel = h('select', {}, !want && h('option', { value: '' }, 'Choose a model'), models.map((m) => h('option', { value: m.id, selected: m.id === want }, m.name === m.id ? m.id : `${m.name} (${m.id})`)));
      body.pickBox.replaceChildren(field('Model', sel, 'Bigger models build better games and cost more. Small ones often leave scripts broken.')); sel.focus(); return 'next';
    }
    if (!sel.value) throw new Error('Choose a model.');
    settings = await api('POST', '/settings/ai', { ...data(), model: sel.value, maxOutput: models.find((m) => m.id === sel.value)?.max, maxSteps: steps.value }); close(); drawChat(); drawChrome(); toast('AI connected'); $('#prompt').focus();
  });
  const form = h('form', { onsubmit: async (e) => { e.preventDefault(); await submit()(e); if (models) save.textContent = 'Save'; } }, h('h2', {}, 'Your AI'), h('p', {}, 'Tinkerlot uses your own key, so there is no monthly plan here. Each build is charged to your account with the service you pick.'),
    h('fieldset', { className: 'choices' }, h('legend', { className: 'sr' }, 'AI service'), settings.providers.map((p) => h('label', {}, h('input', { type: 'radio', name: 'p', value: p.id, checked: p.id === pick, onchange: () => { pick = p.id; drawBody(); } }), p.label))), body,
    h('details', {}, h('summary', {}, 'Spending limit'), h('div', { style: 'margin-top:10px' }, field('Most steps per request', steps, 'The AI stops after this many steps and asks before going on. You can also set a spending limit in your AI account.'))),
    h('p', { className: 'hint' }, 'The key is saved in a file only on this computer and is sent only to that service.'), err, foot(a.hasKey && h('button', { type: 'button', className: 'secondary danger', onclick: attempt(async () => { settings = await api('DELETE', '/settings/ai'); close(); drawChat(); toast('Key removed'); }) }, 'Remove key'), save));
  drawBody(); openDialog(form);
}

function robloxDialog(then) {
  const r = settings.roblox, parts = [h('h2', {}, 'Your Roblox account')], again = () => robloxDialog(then);
  if (r.user) parts.push(h('div', { className: 'who' }, r.user.picture && h('img', { src: r.user.picture, alt: '' }), h('span', {}, h('b', {}, r.user.name), h('br'), 'Signed in with Roblox'), h('button', { className: 'secondary', onclick: attempt(async () => { settings = await api('POST', '/roblox/signout'); again(); }) }, 'Sign out')));
  if (r.apiKey) parts.push(h('div', { className: 'who' }, h('span', {}, h('b', {}, 'API key saved'), h('br'), 'Used for publishing'), h('button', { className: 'secondary', onclick: attempt(async () => { settings = await api('DELETE', '/settings/roblox/key'); again(); }) }, 'Remove')));
  if (!r.user && !r.apiKey) parts.push(h('p', {}, 'Connect once so Tinkerlot can publish for you. Pick either way. Tinkerlot never sees your Roblox password.'));
  if (!r.apiKey) {
    const key = secret({ placeholder: 'Paste your Roblox API key' }), b = h('button', { className: r.user ? 'secondary' : 'primary' }, 'Save API key'), err = errLine();
    parts.push(h('h3', {}, 'Use an API key'), h('p', { className: 'hint' }, 'This is the way Roblox documents for publishing, and the simpler one to set up.'),
      h('ol', {}, h('li', {}, 'Open ', ext('https://create.roblox.com/dashboard/credentials?activeTab=ApiKeysTab', 'API keys on Roblox'), ' and choose Create API Key.'), h('li', {}, 'Add ', h('b', {}, 'universe'), ', pick your game, and turn on ', h('b', {}, 'publish'), '. To let Tinkerlot make new games, also turn on ', h('b', {}, 'write'), '.'), h('li', {}, 'Create the key under your own account, not a group, then copy it here.')),
      h('form', { onsubmit: guard(b, err, 'Saving', async () => { settings = await api('POST', '/settings/roblox/key', { key: key.value }); toast('API key saved'); then ? then() : again(); }) }, field('API key', key), err, b));
  }
  if (!r.user) {
    const id = h('input', { inputMode: 'numeric', value: r.app?.clientId || '' }), sec = secret({ placeholder: r.app ? 'Saved. Paste a new one to replace it' : '' }), sc = h('input', { value: r.app?.scopes || r.defaultScopes }), b = h('button', { className: 'secondary' }, r.app ? 'Update app details' : 'Save app details'), err = errLine();
    const setup = h('form', { onsubmit: guard(b, err, 'Saving', async () => { settings = await api('POST', '/settings/roblox/app', { clientId: id.value, clientSecret: sec.value, scopes: sc.value }); again(); }) },
      h('ol', {}, h('li', {}, 'Open ', ext('https://create.roblox.com/dashboard/credentials?activeTab=OAuthTab', 'OAuth 2.0 apps on Roblox'), ' and choose Create App.'), h('li', {}, 'Under redirect URLs, add ', h('code', {}, r.redirect)), h('li', {}, 'Turn on the permissions listed below, then copy the client ID and secret here.')),
      field('Client ID', id), field('Client secret', sec), field('Permissions to ask for', sc, 'These must match what you turned on for the app. Remove any that Roblox does not offer you.'), err, b);
    parts.push(h('h3', {}, 'Sign in with Roblox'), h('p', { className: 'hint' }, 'You get the normal Roblox authorize screen. You first have to register your own app with Roblox, which needs an ID-verified account.'));
    if (r.app) parts.push(h('p', {}, h('a', { className: r.apiKey ? 'secondary' : 'primary', href: '/oauth/start' }, 'Sign in with Roblox')), h('details', {}, h('summary', {}, 'Change app details'), setup)); else parts.push(h('details', {}, h('summary', {}, 'Set up sign-in'), setup));
  }
  parts.push(foot(then && r.connected && h('button', { className: 'primary', onclick: then }, 'Continue'))); openDialog(...parts);
}

function publishDialog() {
  if (!game?.chat.length && !game?.scripts.length) return toast('Build something first, then publish it.');
  if (!settings.roblox.connected) return robloxDialog(publishDialog);
  const errs = game.problems.filter((p) => p.level === 'error'), err = errLine(), go = h('button', { className: 'primary' }, 'Publish'); let mode = 'old';
  const place = h('input', { placeholder: 'https://www.roblox.com/games/123456789/My-Game', value: game.placeId ? `https://www.roblox.com/games/${game.placeId}` : '' }), ok = h('input', { type: 'checkbox' }), sure = h('label', { className: 'check' }, ok, h('span', {}, 'Replace everything currently in that game with this one.'));
  const old = h('div', {}, field('Link to your game', place, 'Use an empty game if you have one. Make one at create.roblox.com.'), sure), fresh = h('p', { className: 'hint', hidden: true }, 'Roblox will add a new game to your account, and this will be published to it. Roblox calls this feature experimental. If it fails, make an empty game at create.roblox.com and paste its link.');
  const mine = () => game.placeId && place.value.includes(game.placeId); const sync = () => { sure.hidden = Boolean(mine()); }; place.addEventListener('input', sync); sync();
  const radio = (v, t) => h('label', {}, h('input', { type: 'radio', name: 'm', checked: v === mode, onchange: () => { mode = v; old.hidden = v !== 'old'; fresh.hidden = v !== 'new'; } }), t);
  go.addEventListener('click', guard(go, err, 'Publishing', async () => {
    if (mode === 'old' && !mine() && !ok.checked) throw new Error('Tick the box to confirm that game can be replaced.');
    const r = await api('POST', `/games/${game.id}/publish`, mode === 'new' ? { create: true } : { place: place.value, replace: ok.checked || Boolean(mine()) }); game.placeId = r.placeId;
    openDialog(h('h2', {}, r.live ? 'Published' : 'Uploaded, not live yet'), h('p', {}, `${game.name} is on your Roblox account${r.version ? ` as version ${r.version}` : ''}.`), h('p', { className: 'hint' }, 'New games start private, so only you can play. Change who can play in the Creator Dashboard. Play it yourself first: scripts have been checked for typing mistakes, not played.'), foot(h('a', { className: 'primary', href: r.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open game page')));
  }));
  openDialog(h('h2', {}, 'Publish to Roblox'), errs.length ? h('p', { className: 'err' }, `Fix ${errs.length === 1 ? 'the script error' : `${errs.length} script errors`} before publishing.`) : null, h('fieldset', { className: 'choices' }, h('legend', { className: 'sr' }, 'Where to publish'), radio('old', 'A game I have'), radio('new', 'A new game')), old, fresh,
    h('p', { className: 'hint' }, 'Publishing as ', h('b', {}, settings.roblox.apiKey ? 'your API key' : settings.roblox.user?.name), '. ', h('button', { className: 'link', onclick: () => robloxDialog(publishDialog) }, 'Change account')), err, foot(go)); go.disabled = errs.length > 0;
}
function settingsDialog() {
  const a = settings.ai, r = settings.roblox, name = settings.providers.find((p) => p.id === a.provider)?.label;
  openDialog(h('h2', {}, 'Settings'), h('div', { className: 'who' }, h('span', {}, h('b', {}, 'AI'), h('br'), a.ready ? `${name}, ${a.model}` : 'Not connected'), h('button', { className: 'secondary', onclick: aiDialog }, a.ready ? 'Change' : 'Connect')), h('div', { className: 'who' }, h('span', {}, h('b', {}, 'Roblox'), h('br'), r.user ? `Signed in as ${r.user.name}` : r.apiKey ? 'API key saved' : 'Not connected'), h('button', { className: 'secondary', onclick: () => robloxDialog() }, r.connected ? 'Change' : 'Connect')),
    h('p', { className: 'hint' }, 'Your keys and games are stored in ', h('code', {}, settings.home), ' on this computer. Do not share that folder.'), foot());
}
$('#settingsBtn').addEventListener('click', settingsDialog); $('#publishBtn').addEventListener('click', publishDialog);

// ---------- start ----------
async function boot() {
  settings = await api('GET', '/settings'); const list = await api('GET', '/games'), last = remember.get(), id = list.find((g) => g.id === last)?.id || list[0]?.id;
  if (id) await openGame(id); else { const g = await api('POST', '/games', {}); await openGame(g.id); }
}
try { const { World } = await import('./scene.js'); world = new World($('#world'), (p) => { const b = $('#picked'); b.hidden = !p; if (p) b.replaceChildren(h('b', {}, p.id.split('/').at(-1)), `${p.m}, ${p.z.map((n) => +n.toFixed(1)).join(' × ')} studs`); }); } catch (e) { console.warn(e); $('#nogl').hidden = false; }
pane('chat');
try {
  await boot(); const q = new URLSearchParams(location.search).get('roblox');
  if (q) { history.replaceState(null, '', '/'); if (q === 'connected') { toast(`Signed in as ${settings.roblox.user?.name}`); robloxDialog(game?.chat.length ? publishDialog : undefined); } else { robloxDialog(); toast(q); } }
} catch (e) { $('#chat').replaceChildren(h('div', { className: 'msg error' }, e.message)); }
