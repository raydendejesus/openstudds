const $ = (s) => document.querySelector(s);
/** Builds elements. Text always goes in as text, never as HTML. */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v === true ? '' : v); }
  el.append(...kids.flat().filter((x) => x != null && x !== false)); return el;
}
async function api(method, path, data) {
  let r; try { r = await fetch('/api' + path, { method, headers: { 'x-openstudds': '1', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data && JSON.stringify(data) }); }
  catch { throw new Error('OpenStudds is not running. Start it again, then reload this page.'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong. Try again.'), { status: r.status }); return j;
}
let settings, game = null, world = null, live = null, stream = null, script = null, dirty = false, toastTimer;
const remember = { get: () => { try { return localStorage.getItem('game'); } catch { return null; } }, set: (v) => { try { localStorage.setItem('game', v); } catch { /* fine */ } } };
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('on'), 4500); }
const attempt = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };

const IDEAS = [
  ['Sky island obby', 'Cross floating islands with moving platforms and checkpoints, with a timer and a finish crown.'],
  ['Pet rescue', 'Find lost animals hidden around a village and lead them home before sunset.'],
  ['Pizza tycoon', 'Bake pizzas, serve customers, and buy better ovens and a bigger shop.'],
  ['Volcano escape', 'Climb a mountain while the lava rises. Last one dry wins the round.'],
  ['Treasure reef', 'Dive around a coral reef, collect pearls, and buy a bigger air tank.'],
  ['Lighthouse climb', 'Jump up a spiral of rocks in a storm, relight the lamp, and race to beat your best time.'],
  ['Mushroom market', 'Grow glowing mushrooms, sell them at a stall, and buy bigger garden beds.'],
  ['The floor is shrinking', 'Tiles drop away each round and the last player standing wins.'],
];

// ---------- chat ----------
const QUICK = [
  ['Make it prettier', 'Make the map look much better: more detail, landmarks, lighting and a clear colour palette.'],
  ['Add saving', 'Save each player\'s progress so it is still there when they come back.'],
  ['Add a leaderboard', 'Add a leaderboard that shows the best players.'],
  ['Add a shop', 'Add a shop with a few fair game passes and products that fit this game, and write their rewards.'],
  ['How good is it?', 'Play test this game, review it and compare it with popular games like it. Tell me honestly how it measures up, then fix the weakest point.'],
  ['Better on phones', 'Make all buttons and text comfortable to use on a phone.'],
  ['Hunt for bugs', 'Read every script, look for bugs and unfair exploits, and fix them.'],
  ['More to do', 'Add one more fun thing to do that fits this game.'],
];
const shuffle = (list) => list.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
let ideas = shuffle(IDEAS).slice(0, 3);
const stepList = (actions, now) => h('ul', { className: 'steps' }, actions.map((a) => h('li', { className: a.ok ? '' : 'bad' }, a.text)), now && h('li', { className: 'now' }, now));
// A message keeps the names of its pictures; one just sent still has the pictures themselves.
const pictures = (names, what) => names?.length ? h('span', { className: 'pics' }, names.map((n, i) => { const src = n.startsWith('data:') ? n : `/api/photos/${n}`; return h('a', { href: src, target: '_blank', rel: 'noopener', title: 'Open full size' }, h('img', { src, alt: `${what} ${i + 1}`, loading: 'lazy' })); })) : null;
function message(m) {
  if (m.role === 'user') return h('div', { className: 'msg user' }, pictures(m.photos, 'Your photo'), m.text);
  return h('div', { className: 'msg ' + (m.kind || '') }, m.actions?.length ? h('details', { className: 'steps-wrap' }, h('summary', {}, `${m.actions.length} step${m.actions.length === 1 ? '' : 's'}`), stepList(m.actions)) : null, m.text, m.seen?.length ? h('details', { className: 'steps-wrap' }, h('summary', {}, 'Photos it took'), pictures(m.seen, 'Photo the AI took')) : null, m.report ? reportCard(m.report) : null);
}
const MARKS = { done: 'Done', partly: 'Partly', missing: 'Missing' };
function reportCard(r) {
  const path = r.scores.length > 1 ? `Scores as it improved: ${r.scores.join(' → ')}.` : null;
  return h('div', { className: 'report' },
    h('div', { className: 'report-head' }, h('b', {}, `${r.score} / 10`), h('span', {}, r.reached ? `Matches popular games (about ${r.bar})` : `Not yet at popular games (about ${r.bar})`)),
    r.verdict && h('p', {}, r.verdict), path && h('p', { className: 'soft' }, path),
    r.scope === 'focused' && h('p', { className: 'soft' }, `Only what changed was rechecked.${r.why ? ` ${r.why}` : ''}`),
    r.restored && h('p', { className: 'soft' }, 'A later try scored lower, so the best version was kept.'),
    !r.fresh && h('p', { className: 'soft' }, 'Changes were made after this rating.'),
    r.requirements.length ? h('details', { open: r.requirements.some((q) => q.result !== 'done') }, h('summary', {}, 'What you asked for and what you got'), h('ul', {}, r.requirements.map((q) => h('li', { className: q.result }, h('b', {}, `${MARKS[q.result]}: `), q.asked, q.note && h('small', {}, q.note))))) : null,
    r.flaws.length ? h('details', {}, h('summary', {}, `Flaws still there (${r.flaws.length})`), h('ul', {}, r.flaws.map((f) => h('li', {}, f))), h('button', { type: 'button', className: 'secondary', onclick: () => { if (live) return; $('#prompt').value = 'Fix these flaws:\n' + r.flaws.join('\n'); $('#composer').requestSubmit(); } }, 'Fix these')) : null,
    r.competitors.length ? h('p', { className: 'soft' }, 'Compared with: ', r.competitors.flatMap((c, i) => [i ? ', ' : '', ext(c.url, c.name)])) : null);
}
function drawChat() {
  const box = $('#chat'), low = box.scrollHeight - box.scrollTop - box.clientHeight < 90, kids = [];
  if (!game?.chat.length && !live) {
    kids.push(h('div', { className: 'hello' }, h('h1', {}, 'What are we building?'),
      settings.ai.ready ? h('p', {}, 'Say what players do and what the place looks like. You can change anything afterwards by asking.') : [h('p', {}, 'Describe a Roblox game and an AI builds it here. First, connect an AI with your own key.'), h('button', { className: 'primary', style: 'margin-bottom:18px', onclick: aiDialog }, 'Add your AI key')],
      h('div', { className: 'ideas' }, ideas.map(([t, d]) => h('button', { onclick: () => { $('#prompt').value = `${t}: ${d}`; $('#prompt').focus(); } }, h('b', {}, t), h('span', {}, d)))),
      h('button', { className: 'link more', onclick: () => { ideas = shuffle(IDEAS).slice(0, 3); drawChat(); } }, 'Show other ideas')));
  } else {
    kids.push(...game.chat.map(message));
    if (live) kids.push(h('div', { className: 'msg' }, stepList(live.actions, live.doing), live.text));
  }
  box.replaceChildren(...kids); if (low || live?.first) { box.scrollTop = box.scrollHeight; if (live) live.first = false; }
}
const compact = (n) => (n > 1e6 ? (n / 1e6).toFixed(1) + 'M' : n > 999 ? Math.round(n / 1e3) + 'K' : String(n));
function drawChrome() {
  const busy = Boolean(live), bad = game?.problems.filter((p) => p.level !== 'note') || [];
  $('#gameName').textContent = game?.name || 'OpenStudds'; document.title = game ? `${game.name} – OpenStudds` : 'OpenStudds';
  $('#sendBtn').hidden = busy; $('#stopBtn').hidden = !busy; $('#addPhoto').disabled = busy; $('#addView').disabled = busy; $('#addView').hidden = !world;
  $('#prompt').placeholder = busy ? 'Type "stop" to stop this job' : 'Describe your game or a change';
  $('#undoBtn').disabled = busy || !game?.canUndo; $('#redoBtn').disabled = busy || !game?.canRedo;
  const quick = $('#quick'); quick.hidden = busy || !game?.chat.length || !settings.ai.ready; $('#publishBtn').disabled = busy; $('#fileBtn').href = game ? `/api/games/${game.id}/file` : '#'; $('#fileBtn').setAttribute('aria-disabled', busy || !game);
  const u = game?.usage; $('#meter').textContent = u?.input ? `${compact(u.input + u.output)} tokens used` : ''; $('#meter').title = u?.input ? `${u.input.toLocaleString()} read, ${u.output.toLocaleString()} written. Your AI service bills these to your key.` : '';
  const pb = $('#problemsBtn'); pb.hidden = busy || !bad.length; pb.textContent = `${bad.length} thing${bad.length === 1 ? '' : 's'} to fix`;
}
// ---------- picking and deleting ----------
const WHOLE_UP_TO = 300; // a model this small is picked as one thing; a bigger one is picked piece by piece
let picked = null; // the path that is selected in the 3D view
const nameOf = (path) => path.split('/').at(-1);
function select(path, part) {
  const box = $('#picked'); picked = path; box.hidden = !path; if (!path) return world?.mark(null);
  const inside = game.parts.filter((p) => p.id === path || p.id.startsWith(path + '/')), model = part?.g, size = model ? game.parts.filter((p) => p.id.startsWith(model + '/')).length : 0;
  world.mark(inside);
  const about = path === part?.id ? `${part.m}, ${part.z.map((n) => +n.toFixed(1)).join(' × ')} studs` : `${inside.length} parts`;
  const link = (text, fn) => h('button', { type: 'button', className: 'link', onclick: fn }, text);
  box.replaceChildren(h('b', {}, nameOf(path)), about,
    h('span', { className: 'picked-acts' },
      h('button', { type: 'button', className: 'secondary danger', title: 'Delete key', disabled: Boolean(live), onclick: () => removePicked() }, 'Delete'),
      model && path === model ? link('Just this piece', () => select(part.id, part)) : model ? link(`All of ${nameOf(model)} (${size} parts)`, () => select(model, part)) : null,
      link('Ask the AI to change this', () => { const box = $('#prompt'); box.value = `Change ${path}: `; pane('chat'); box.focus(); })));
}
const picking = (part) => { if (!part) return select(null); const whole = part.g && game.parts.filter((p) => p.id.startsWith(part.g + '/')).length <= WHOLE_UP_TO; select(whole ? part.g : part.id, part); };
const removePicked = attempt(async () => {
  const path = picked; if (!path || !game) return; if (live) return toast('Wait for this job to finish, or type "stop", then delete.');
  picked = null; game = await api('POST', `/games/${game.id}/delete`, { path }); drawGame(false); toast(`Deleted ${nameOf(path)}. Undo brings it back.`);
});
document.addEventListener('keydown', (e) => {
  if (!['Delete', 'Backspace'].includes(e.key) || !picked || e.repeat || $('#dialog').open || !$('#scripts').hidden || $('#picked').hidden || e.target.closest('input, textarea, select')) return;
  e.preventDefault(); removePicked();
});

function drawGame(fresh) {
  if (world) world.show(game.parts, game.lighting, fresh);
  picked = null; $('#picked').hidden = true; // the view was rebuilt, so nothing is selected any more
  drawScripts(); drawChat(); drawChrome();
}
$('#quick').replaceChildren(...QUICK.map(([label, text]) => h('button', { type: 'button', onclick: () => { $('#prompt').value = text; $('#composer').requestSubmit(); } }, label)));
async function openGame(id) { attached = []; drawAttached(); closeStream(); live = null; script = null; dirty = false; game = await api('GET', `/games/${id}`); remember.set(id); drawGame(true); if (game.building) follow(); }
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
// ---------- photos ----------
const MOST_PHOTOS = 4;
let attached = []; // pictures waiting to be sent, as data URLs
function drawAttached() {
  const box = $('#attached'); box.hidden = !attached.length;
  box.replaceChildren(...attached.map((src, i) => h('span', { className: 'thumb' }, h('img', { src, alt: `Photo ${i + 1} to send` }), h('button', { type: 'button', 'aria-label': `Remove photo ${i + 1}`, onclick: () => { attached.splice(i, 1); drawAttached(); } }, '×'))));
}
// Shrinks a picture before it is sent. Redrawing it also drops hidden details such as where it was taken.
async function shrink(blob) {
  let image; try { image = await createImageBitmap(blob); } catch { throw new Error('That picture could not be opened.'); }
  const k = Math.min(1, 1568 / Math.max(image.width, image.height)), c = h('canvas', { width: Math.max(1, Math.round(image.width * k)), height: Math.max(1, Math.round(image.height * k)) }), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(image, 0, 0, c.width, c.height); image.close();
  return c.toDataURL('image/jpeg', .85);
}
async function addPhotos(files) {
  if (live) return toast('Wait for this job to finish before adding photos.');
  for (const file of files) {
    if (attached.length >= MOST_PHOTOS) return toast(`Up to ${MOST_PHOTOS} photos at a time.`);
    const src = await shrink(file); attached.push(src); drawAttached();
  }
}
$('#addPhoto').addEventListener('click', () => $('#photoFile').click());
$('#photoFile').addEventListener('change', attempt(async (e) => { const files = [...e.target.files]; e.target.value = ''; await addPhotos(files); }));
$('#addView').addEventListener('click', attempt(async () => { if (!world) return; const blob = await new Promise((ok) => world.photo(ok)); if (blob) await addPhotos([blob]); }));
$('#prompt').addEventListener('paste', attempt(async (e) => { const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/')); if (files.length) { e.preventDefault(); await addPhotos(files); } }));
// Dropping a picture anywhere adds it, instead of the browser leaving the page to show it.
addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', attempt(async (e) => { const files = [...(e.dataTransfer?.files || [])]; if (!files.length) return; e.preventDefault(); if (!$('#dialog').open) await addPhotos(files.filter((f) => f.type.startsWith('image/'))); }));

$('#composer').addEventListener('submit', attempt(async (ev) => {
  ev.preventDefault(); const box = $('#prompt'), text = box.value.trim(), photos = live ? [] : attached.slice(); if (!text && !photos.length) return box.focus();
  if (!settings.ai.ready) return aiDialog();
  if (!game) { game = await api('POST', '/games', {}); remember.set(game.id); if (world) world.show(game.parts, game.lighting, true); }
  const r = await api('POST', `/games/${game.id}/build`, { text, review: $('#improve').checked, photos: photos.map((p) => ({ data: p.slice(p.indexOf(',') + 1) })) });
  if (!r.keep) box.value = '';
  if (r.stopped) { if (live) { live.doing = 'Stopping'; drawChat(); } else await pull(); return; }
  attached = []; drawAttached(); game.chat.push({ role: 'user', text, photos }); follow();
}));
try { $('#improve').checked = localStorage.getItem('improve') !== 'off'; } catch { /* fine */ }
$('#improve').addEventListener('change', (e) => { try { localStorage.setItem('improve', e.target.checked ? 'on' : 'off'); } catch { /* fine */ } });
$('#prompt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#composer').requestSubmit(); } });
$('#stopBtn').addEventListener('click', attempt(() => api('POST', `/games/${game.id}/stop`)));
const step = (way, said) => attempt(async () => {
  if (!game || live || (way === 'undo' ? !game.canUndo : !game.canRedo)) return;
  if (dirty && !confirm('This drops your unsaved script changes. Carry on?')) return;
  game = await api('POST', `/games/${game.id}/${way}`); dirty = false; drawGame(false); toast(said);
});
const undo = step('undo', 'Undid the last change'), redo = step('redo', 'Brought it back');
$('#undoBtn').addEventListener('click', undo); $('#redoBtn').addEventListener('click', redo);
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || $('#dialog').open || e.target.closest('input, textarea, select')) return;
  const k = e.key.toLowerCase();
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
});

// ---------- games menu ----------
const menu = $('#gamesMenu'), closeMenu = () => { menu.hidden = true; $('#gamesBtn').setAttribute('aria-expanded', 'false'); };
const action = (text, fn, cls) => h('div', { className: 'item' }, h('button', { className: cls, role: 'menuitem', onclick: attempt(async () => { closeMenu(); await fn(); }) }, text));
$('#gamesBtn').addEventListener('click', attempt(async () => {
  if (!menu.hidden) return closeMenu(); const list = await api('GET', '/games');
  const rows = list.map((g) => h('div', { className: 'item game', 'aria-current': g.id === game?.id }, h('button', { role: 'menuitem', onclick: attempt(async () => { closeMenu(); await openGame(g.id); }) }, g.name), h('button', { className: 'del', 'aria-label': `Delete ${g.name}`, onclick: () => { closeMenu(); deleteDialog(g); } }, 'Delete')));
  const search = list.length > 6 && h('input', { className: 'search', placeholder: 'Find a game', 'aria-label': 'Find a game', oninput: (e) => { const q = e.target.value.toLowerCase(); rows.forEach((r, i) => { r.hidden = !list[i].name.toLowerCase().includes(q); }); } });
  menu.replaceChildren(...[
    action('New game', async () => { const g = await api('POST', '/games', {}); await openGame(g.id); }, 'new'),
    game && action('Rename this game', renameDialog),
    game && action('Make a copy', async () => { const g = await api('POST', `/games/${game.id}/duplicate`); await openGame(g.id); toast('Copy made'); }),
    game && action('Save a backup file', () => { h('a', { href: `/api/games/${game.id}/backup`, download: '' }).click(); }),
    action('Open a backup file', () => $('#importFile').click()),
    h('hr'), search, ...rows].filter(Boolean));
  menu.hidden = false; $('#gamesBtn').setAttribute('aria-expanded', 'true'); menu.querySelector('button').focus();
}));
$('#importFile').addEventListener('change', attempt(async (e) => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  if (file.size > 1.5e7) throw new Error('That file is too large to be a backup.');
  let backup; try { backup = JSON.parse(await file.text()); } catch { throw new Error('That is not an OpenStudds backup file.'); }
  const g = await api('POST', '/import', { backup }); await openGame(g.id); toast('Backup opened');
}));
document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !e.target.closest('#gamesMenu, #gamesBtn')) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { closeMenu(); $('#gamesBtn').focus(); } });

// ---------- theme and view ----------
function theme(name) { document.documentElement.dataset.theme = name; $('#themeBtn').textContent = name === 'dark' ? 'Light' : 'Dark'; }
let saved = null; try { saved = localStorage.getItem('theme'); } catch { /* fine */ }
theme(saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
$('#themeBtn').addEventListener('click', () => { const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; theme(next); try { localStorage.setItem('theme', next); } catch { /* fine */ } });
$('#views').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.view === 'check') return void checkDialog(); if (b.dataset.view === 'shop') return void shopDialog(); if (!world) return;
  if (b.dataset.view === 'home') world.home(); else if (b.dataset.view === 'top') world.top();
  else if (b.dataset.view === 'spin') b.setAttribute('aria-pressed', String(world.spin()));
  else world.photo((blob) => { const url = URL.createObjectURL(blob); h('a', { href: url, download: `${(game?.name || 'map').replace(/[^\w -]/g, '')}.png` }).click(); setTimeout(() => URL.revokeObjectURL(url), 1000); });
});

// ---------- panes and scripts ----------
function pane(name) {
  $('#app').dataset.pane = name; const wide = innerWidth > 860, shown = wide && name === 'chat' ? 'world' : name;
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.pane === shown))); $('#scripts').hidden = shown !== 'scripts'; $('#views').hidden = shown !== 'world'; if (shown !== 'world') $('#picked').hidden = true; if (shown === 'world') world?.resize();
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
  $('#dropScript').disabled = !cur || Boolean(live); $('#copyScript').disabled = !cur; $('#newScript').disabled = !game || Boolean(live); numberLines();
  $('#scriptPath').replaceChildren(cur ? cur.path : '', err ? h('div', { className: 'err' }, `Line ${err.line}: ${err.message}`) : '');
}
function numberLines() {
  const n = $('#scriptText').value.split('\n').length;
  $('#lineNumbers').textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n'); $('#lineNumbers').scrollTop = $('#scriptText').scrollTop;
}
$('#scriptText').addEventListener('scroll', () => { $('#lineNumbers').scrollTop = $('#scriptText').scrollTop; });
$('#scriptText').addEventListener('input', () => { dirty = true; $('#saveScript').disabled = false; numberLines(); });
// Tab indents, Shift+Tab outdents, Enter keeps the indent. Escape then Tab moves focus as usual.
let letTab = false;
$('#scriptText').addEventListener('keydown', (e) => {
  const t = e.target; if (e.key === 'Escape') { letTab = true; return; }
  const typed = (text) => { e.preventDefault(); if (!document.execCommand('insertText', false, text)) { t.setRangeText(text, t.selectionStart, t.selectionEnd, 'end'); t.dispatchEvent(new Event('input')); } };
  const lineStart = t.value.lastIndexOf('\n', t.selectionStart - 1) + 1;
  if (e.key === 'Tab' && !letTab) {
    const many = t.value.slice(t.selectionStart, t.selectionEnd).includes('\n');
    if (!e.shiftKey && !many) return typed('\t');
    e.preventDefault(); const end = t.selectionEnd, block = t.value.slice(lineStart, end);
    t.setSelectionRange(lineStart, end); typed(e.shiftKey ? block.replace(/^(\t| {1,4})/gm, '') : block.replace(/^/gm, '\t'));
  } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
    typed('\n' + /^[\t ]*/.exec(t.value.slice(lineStart, t.selectionStart))[0]);
  }
  letTab = false;
});
addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
$('#copyScript').addEventListener('click', attempt(async () => { await navigator.clipboard.writeText($('#scriptText').value); toast('Copied'); }));
$('#dropScript').addEventListener('click', attempt(async () => {
  if (!script || !confirm(`Delete ${script.split('/').at(-1)}? You can undo this.`)) return;
  game = await api('DELETE', `/games/${game.id}/script`, { path: script }); script = null; dirty = false; drawGame(false); toast('Script deleted');
}));
$('#newScript').addEventListener('click', () => {
  if (dirty && !confirm('Leave without saving your changes to this script?')) return;
  const name = h('input', { required: true, maxLength: 40, pattern: '[^\\/]+', placeholder: 'CoinGiver' }), save = h('button', { className: 'primary' }, 'Create script'), err = errLine();
  const kind = h('select', {}, [['Script', 'ServerScriptService', 'Runs on the server'], ['LocalScript', 'StarterPlayer/StarterPlayerScripts', 'Runs for each player'], ['ModuleScript', 'ReplicatedStorage', 'Shared code']].map(([type, where, label]) => h('option', { value: `${type}|${where}` }, label)));
  openDialog(h('form', { onsubmit: guard(save, err, 'Creating', async () => {
    const [type, where] = kind.value.split('|'), path = `${where}/${name.value.trim()}`;
    game = await api('PUT', `/games/${game.id}/script`, { create: true, type, path }); script = path; dirty = false; close(); drawGame(false);
  }) }, h('h2', {}, 'New script'), field('Name', name), field('What it does', kind), err, foot(save)));
});
$('#scriptText').addEventListener('keydown', (e) => { if (e.key === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (dirty) $('#saveScript').click(); } });
$('#saveScript').addEventListener('click', attempt(async () => { if (!script) return; game = await api('PUT', `/games/${game.id}/script`, { path: script, source: $('#scriptText').value }); dirty = false; drawGame(false); toast('Script saved'); }));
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
  openDialog(h('form', { onsubmit: guard(save, err, 'Saving', async () => { game = await api('PATCH', `/games/${game.id}`, { name: i.value }); drawChrome(); close(); }) }, h('h2', {}, 'Rename this game'), field('Name', i, 'This is the name in OpenStudds. Change the name players see in the Roblox Creator Dashboard.'), err, foot(save))); i.select();
}
function deleteDialog(g) {
  const b = h('button', { className: 'secondary danger' }, 'Delete game'), err = errLine();
  b.addEventListener('click', guard(b, err, 'Deleting', async () => { await api('DELETE', `/games/${g.id}`); close(); if (g.id === game?.id) { game = null; await boot(); } toast('Game deleted'); }));
  openDialog(h('h2', {}, `Delete ${g.name}?`), h('p', {}, 'This removes it from OpenStudds for good. Anything already published to Roblox stays there.'), err, foot(b));
}

function aiDialog() {
  const a = settings.ai; let pick = a.provider || 'anthropic', models = null; const err = errLine(), body = h('div'), save = h('button', { className: 'primary' });
  const steps = h('input', { type: 'number', min: 5, max: 150, value: settings.maxSteps }), rounds = h('input', { type: 'number', min: 0, max: 10, value: settings.rounds }); let key, url, sel;
  const drawBody = () => {
    const p = settings.providers.find((x) => x.id === pick), has = a.provider === pick && a.hasKey; models = null; err.textContent = '';
    key = secret({ placeholder: has ? 'Saved. Paste a new one to replace it' : 'Paste your key' }); url = h('input', { type: 'url', placeholder: 'http://localhost:11434/v1', value: a.provider === 'other' ? a.url || '' : '' });
    for (const i of [key, url]) i.addEventListener('input', () => { if (models) { models = null; pickBox.replaceChildren(); save.textContent = 'Check key'; } });
    const pickBox = body.pickBox = h('div');
    body.replaceChildren(pick === 'other' ? h('div', {}, h('div', { className: 'presets' }, h('span', {}, 'Free, on this computer:'), preset('Ollama', 'http://localhost:11434/v1'), preset('LM Studio', 'http://localhost:1234/v1')), field('Address', url, 'Any service that works like OpenAI. Models that can see pictures, and that can use tools, work best.')) : h('p', { className: 'hint' }, `Get a key from `, ext(p.keyPage, `your ${p.label} account`), '. You pay that service for what you use.'), field(pick === 'other' ? 'Key, if it needs one' : `${p.label} key`, key), pickBox);
    save.textContent = 'Check key';
  };
  const data = () => ({ provider: pick, key: key.value, url: url.value });
  const preset = (label, address) => h('button', { type: 'button', className: 'secondary', onclick: () => { url.value = address; url.dispatchEvent(new Event('input')); } }, label);
  const submit = () => guard(save, err, models ? 'Saving' : 'Checking', async () => {
    if (!models) {
      const r = await api('POST', '/settings/ai/check', data()); models = r.models; const want = (a.provider === pick && models.some((m) => m.id === a.model) && a.model) || r.suggested || '';
      sel = h('select', {}, !want && h('option', { value: '' }, 'Choose a model'), models.map((m) => h('option', { value: m.id, selected: m.id === want }, m.name === m.id ? m.id : `${m.name} (${m.id})`)));
      body.pickBox.replaceChildren(field('Model', sel, 'Bigger models build better games and cost more. Small ones often leave scripts broken.')); sel.focus(); return 'next';
    }
    if (!sel.value) throw new Error('Choose a model.');
    settings = await api('POST', '/settings/ai', { ...data(), model: sel.value, maxOutput: models.find((m) => m.id === sel.value)?.max, maxSteps: steps.value, rounds: rounds.value }); close(); drawChat(); drawChrome(); toast('AI connected'); $('#prompt').focus();
  });
  const form = h('form', { onsubmit: async (e) => { e.preventDefault(); await submit()(e); if (models) save.textContent = 'Save'; } }, h('h2', {}, 'Your AI'), h('p', {}, 'OpenStudds uses your own key, so there is no monthly plan here. Each build is charged to your account with the service you pick.'),
    h('fieldset', { className: 'choices' }, h('legend', { className: 'sr' }, 'AI service'), settings.providers.map((p) => h('label', {}, h('input', { type: 'radio', name: 'p', value: p.id, checked: p.id === pick, onchange: () => { pick = p.id; drawBody(); } }), p.label))), body,
    h('details', {}, h('summary', {}, 'Spending limit'), h('div', { style: 'margin-top:10px' }, field('Most steps per request', steps, 'The AI stops after this many steps and asks before going on. You can also set a spending limit in your AI account.'), field('Most improvement rounds', rounds, 'After building, it rates its work and fixes flaws up to this many times. Each round costs more. 0 turns it off.'))),
    h('p', { className: 'hint' }, 'The key is saved in a file only on this computer and is sent only to that service.'), err, foot(a.hasKey && h('button', { type: 'button', className: 'secondary danger', onclick: attempt(async () => { settings = await api('DELETE', '/settings/ai'); close(); drawChat(); toast('Key removed'); }) }, 'Remove key'), save));
  drawBody(); openDialog(form);
}

function robloxDialog(then) {
  const r = settings.roblox, parts = [h('h2', {}, 'Your Roblox account')], again = () => robloxDialog(then);
  if (r.user) parts.push(h('div', { className: 'who' }, r.user.picture && h('img', { src: r.user.picture, alt: '' }), h('span', {}, h('b', {}, r.user.name), h('br'), 'Signed in with Roblox'), h('button', { className: 'secondary', onclick: attempt(async () => { settings = await api('POST', '/roblox/signout'); again(); }) }, 'Sign out')));
  if (r.apiKey) parts.push(h('div', { className: 'who' }, h('span', {}, h('b', {}, 'API key saved'), h('br'), 'Used for publishing'), h('button', { className: 'secondary', onclick: attempt(async () => { settings = await api('DELETE', '/settings/roblox/key'); again(); }) }, 'Remove')));
  if (!r.user && !r.apiKey) parts.push(h('p', {}, 'Connect once so OpenStudds can publish for you. Pick either way. OpenStudds never sees your Roblox password.'));
  if (!r.apiKey) {
    const key = secret({ placeholder: 'Paste your Roblox API key' }), b = h('button', { className: r.user ? 'secondary' : 'primary' }, 'Save API key'), err = errLine();
    parts.push(h('h3', {}, 'Use an API key'), h('p', { className: 'hint' }, 'This is the way Roblox documents for publishing, and the simpler one to set up.'),
      h('ol', {}, h('li', {}, 'Open ', ext('https://create.roblox.com/dashboard/credentials?activeTab=ApiKeysTab', 'API keys on Roblox'), ' and choose Create API Key.'), h('li', {}, 'Add ', h('b', {}, 'universe'), ', pick your game, and turn on ', h('b', {}, 'publish'), '. To let OpenStudds make new games, also turn on ', h('b', {}, 'write'), '.'), h('li', {}, 'Create the key under your own account, not a group, then copy it here.')),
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

// ---------- play test and compare ----------
const ask = (text) => { close(); $('#prompt').value = text; pane('chat'); $('#composer').requestSubmit(); };
const checkDialog = attempt(async () => {
  if (!game) return; const r = await api('GET', `/games/${game.id}/check`), err = errLine(), list = h('div');
  const search = h('input', { value: game.name === 'Untitled game' ? '' : game.name, maxLength: 60, placeholder: 'lighthouse obby' }), go = h('button', { className: 'secondary' }, 'Find popular games');
  const form = h('form', { onsubmit: guard(go, err, 'Searching', async () => {
    const { games } = await api('POST', `/games/${game.id}/compare`, { search: search.value });
    list.replaceChildren(...(games.length ? games.map((g) => h('div', { className: 'who' }, h('span', {}, h('b', {}, ext(g.url, g.name)), h('br'), `${compact(g.playing)} playing${g.liked === null ? '' : `, ${g.liked}% liked`}`))) : [h('p', { className: 'hint' }, 'Nothing found. Try other words.')]));
  }) }, field('Kind of game', search), go);
  openDialog(h('h2', {}, 'Play test'), h('p', {}, r.run.summary), h('h3', {}, `Checklist: ${r.review.score} of ${r.review.of}`),
    h('ul', { className: 'checks' }, r.review.checks.map((c) => h('li', { className: c.ok ? 'ok' : 'no' }, c.label))),
    h('h3', {}, 'How do others do it?'), form, err, list,
    foot(h('button', { className: 'primary', disabled: !settings.ai.ready || Boolean(live), onclick: () => ask('Do a play test, review the game and compare it with popular games like it. Tell me honestly how it measures up, then fix the weakest points.') }, 'Ask the AI to improve it')));
});

// ---------- shop ----------
const shopDialog = attempt(async () => {
  if (!game || live) return; const data = await api('GET', `/games/${game.id}/shop`), err = errLine(), rows = h('div'), save = h('button', { className: 'primary' }, 'Save shop');
  const row = (x = {}) => {
    const name = h('input', { value: x.name || '', placeholder: 'Double coins', maxLength: 50, 'aria-label': 'Name' }), kind = h('select', { 'aria-label': 'Kind' }, h('option', { value: 'GamePass', selected: x.kind === 'GamePass' }, 'Game pass'), h('option', { value: 'Product', selected: x.kind === 'Product' }, 'Product'));
    const id = h('input', { value: x.id || '', inputMode: 'numeric', placeholder: 'Roblox ID', 'aria-label': 'Roblox ID' }), el = h('div', { className: 'shop-row' }, name, kind, id, h('button', { type: 'button', className: 'link danger', onclick: () => el.remove() }, 'Remove'));
    el.read = () => ({ ...x, key: x.key, name: name.value, kind: kind.value, id: Number(id.value.trim()) || 0 }); return el;
  };
  rows.append(...data.items.map(row));
  openDialog(h('form', { onsubmit: guard(save, err, 'Saving', async () => { game = await api('PUT', `/games/${game.id}/shop`, { items: [...rows.children].map((el) => el.read()).filter((x) => x.name.trim()) }); close(); drawGame(false); toast('Shop saved'); }) },
    h('h2', {}, 'Shop'), h('p', {}, 'Game passes are bought once. Products can be bought again and again. Players pay Roblox in Robux.'),
    h('ol', {}, h('li', {}, 'Publish your game once.'), h('li', {}, 'In the ', ext('https://create.roblox.com/dashboard/creations', 'Creator Dashboard'), ', open the game, then Monetization, and create each pass or product.'), h('li', {}, 'Paste each ID below, save, and publish again.')),
    rows, h('button', { type: 'button', className: 'secondary', onclick: () => rows.append(row()) }, 'Add item'),
    data.missing.length ? h('p', { className: 'err' }, `These give nothing yet: ${data.missing.join(', ')}. Ask the AI to write their rewards.`) : null, err,
    foot(h('button', { type: 'button', className: 'secondary', disabled: !settings.ai.ready, onclick: () => ask(data.items.length ? 'Make sure every shop item gives what it says, by writing ServerScriptService/ShopRewards.' : 'Add a shop with a few fair game passes and products that fit this game, and write their rewards.') }, 'Let the AI do it'), save)));
});

// ---------- start ----------
async function boot() {
  settings = await api('GET', '/settings'); const list = await api('GET', '/games'), last = remember.get(), id = list.find((g) => g.id === last)?.id || list[0]?.id;
  if (id) await openGame(id); else { const g = await api('POST', '/games', {}); await openGame(g.id); }
}
try { const { World } = await import('./scene.js'); world = new World($('#world'), picking); } catch (e) { console.warn(e); $('#nogl').hidden = false; }
pane('chat');
try {
  await boot(); const q = new URLSearchParams(location.search).get('roblox');
  if (q) { history.replaceState(null, '', '/'); if (q === 'connected') { toast(`Signed in as ${settings.roblox.user?.name}`); robloxDialog(game?.chat.length ? publishDialog : undefined); } else { robloxDialog(); toast(q); } }
} catch (e) { $('#chat').replaceChildren(h('div', { className: 'msg error' }, e.message)); }
