// The build loop: the AI asks for changes, we make them, and hand back what happened.
import { runAction, outline, checkGame, ToolError } from './project.js';
import { turn } from './ai.js';
import { renderMap } from './render.js';
import { playTest, review, reviewText } from './playtest.js';
import { popularGames, popularText } from './compare.js';
import { setShop, missingRewards } from './shop.js';
import { judge, findCompetitors, feedback } from './judge.js';

const S = (description, extra) => ({ type: 'string', description, ...extra });
const V = (description) => ({ type: 'array', items: { type: 'number' }, description });
const obj = (properties, required) => ({ type: 'object', properties, required });
const PATH = 'Path with slashes, starting with a service, e.g. "Workspace/Map/Tower"';

export const TOOLS = [
  { name: 'set_game_info', description: 'Set the game title and a one or two sentence summary.', parameters: obj({ name: S('Short original title'), summary: S('What the player does'), kind: S('Two or three search words for this type of game, e.g. "lighthouse obby"') }, ['name', 'summary', 'kind']) },
  { name: 'add_parts', description: 'Add building parts to the map. Put many parts in one call. Positions are the CENTER of the part in studs, Y is up, and the top of the starting ground is Y=0. A player is about 5 studs tall and jumps about 7 studs high.', parameters: obj({
    parent: S('Folder or model to put them in, created if needed, e.g. "Workspace/Map/Castle"'),
    parts: { type: 'array', description: 'The parts', items: obj({
      name: S('Name'), shape: S('Defaults to Block. A Cylinder lies along its X axis, so rotate [0,0,90] to stand it up', { enum: ['Block', 'Ball', 'Cylinder', 'Wedge', 'CornerWedge', 'Truss', 'Spawn', 'Seat', 'VehicleSeat'] }),
      position: V('[x,y,z] center'), size: V('[x,y,z]'), rotation: V('[x,y,z] degrees'), color: S('Hex, e.g. "#FF8800"'),
      material: S('Roblox material such as SmoothPlastic, Wood, Brick, Grass, Neon, Glass, Metal, Slate, Sand, Ice'),
      transparency: { type: 'number', description: '0 to 1' }, anchored: { type: 'boolean', description: 'Defaults to true' }, can_collide: { type: 'boolean', description: 'Defaults to true' },
      tags: { type: 'array', items: { type: 'string' }, description: 'CollectionService tags, the best way for scripts to find groups of parts' },
      properties: S('Optional JSON object of other Roblox properties, e.g. {"Attributes":{"Value":5}}'),
      repeat: obj({ count: V('[x,y,z] how many copies along each axis'), step: V('[x,y,z] studs between copies') }, ['count', 'step']),
    }, ['name', 'position', 'size', 'color']) } }, ['parent', 'parts']) },
  { name: 'add_instance', description: 'Add any other Roblox object: Folder, Model, RemoteEvent, ScreenGui, TextLabel, PointLight, ProximityPrompt, ParticleEmitter, Tool, Sound and so on.', parameters: obj({ path: S(PATH), class: S('Roblox class name'), properties: S('JSON object. Vectors are lists, colors are hex, enums are their names, UDim2 is [xScale,xOffset,yScale,yOffset], references are paths, e.g. {"Size":[0,200,0,50],"Text":"Shop"}') }, ['path', 'class']) },
  { name: 'set_properties', description: 'Change properties on something that exists, or on a service such as "Lighting" or "Workspace".', parameters: obj({ path: S(PATH), properties: S('JSON object of properties') }, ['path', 'properties']) },
  { name: 'write_script', description: 'Create or replace a whole Luau script. The syntax is checked and the result is returned.', parameters: obj({ path: S(PATH), type: S('Script type', { enum: ['Script', 'LocalScript', 'ModuleScript'] }), source: S('The full Luau source') }, ['path', 'type', 'source']) },
  { name: 'edit_script', description: 'Replace one exact piece of text in a script. Use this for small changes.', parameters: obj({ path: S(PATH), find: S('Exact text that appears once'), replace: S('New text') }, ['path', 'find', 'replace']) },
  { name: 'read_script', description: 'Read a script.', parameters: obj({ path: S(PATH) }, ['path']) },
  { name: 'view_game', description: 'List what is in the game, or under one path.', parameters: obj({ path: S('Optional path') }, []) },
  { name: 'delete', description: 'Delete an object and everything inside it.', parameters: obj({ path: S(PATH) }, ['path']) },
  { name: 'look_at_map', description: 'See a picture of the map as it is now, from an angle and from above. Use it after building to find things that float, overlap, are out of scale or look wrong.', parameters: obj({}, []) },
  { name: 'play_test', description: 'Practice run: walks and jumps a pretend player from the spawn and reports what cannot be reached. Does not run scripts.', parameters: obj({}, []) },
  { name: 'review_game', description: 'Checklist of what well-made games usually have, showing what this one is missing.', parameters: obj({}, []) },
  { name: 'compare_games', description: 'Look up popular Roblox games like this one (players, likes, description) to judge how this one measures up.', parameters: obj({ search: S('Two or three words for the kind of game, e.g. "lighthouse obby"') }, ['search']) },
  { name: 'add_shop', description: 'Add or update the in-game shop (Robux game passes and developer products). The purchase code and shop button are written for you.', parameters: obj({ items: { type: 'array', items: obj({ key: S('Code name, letters only, e.g. DoubleCoins'), kind: S('GamePass is bought once and kept. Product can be bought again', { enum: ['GamePass', 'Product'] }), name: S('Name players see'), description: S('What they get'), price: { type: 'number', description: 'Suggested price in Robux' } }, ['key', 'kind', 'name']) } }, ['items']) },
  { name: 'check_game', description: 'Check every script for syntax errors and look for common setup mistakes.', parameters: obj({}, []) },
];

const SYSTEM = `You build Roblox games inside OpenStudds. The person describes a game in plain words and you build it with the tools: the map, the interface and the Luau scripts. They may not know how to code, and may be young, so keep what you write to them short, friendly and free of jargon, and keep the game suitable for all ages.

How to work
- Start building right away. Make sensible choices instead of asking questions, unless the request cannot be understood.
- For a new game: set_game_info, then the map, then scripts, then the interface, then check_game. After building or changing the map, call look_at_map and fix what looks wrong before you finish. Use play_test to make sure every goal can be reached. For a new game, once it works, call compare_games and review_game and improve the weakest point. For a change: look at what exists and change only what was asked.
- Group tool calls together where you can. Use "repeat" for rows and grids instead of listing every part.
- Finish with two or three sentences: what you built, how to play it, and one idea for what to add next. Do not claim you played or tested it, because you cannot run the game here.

Making it good
- The first version should be small but complete: a clear goal, something to do in the first ten seconds, feedback when the player does well, and a reason to keep going.
- Build a map that looks designed: a limited palette, varied heights, landmarks, and light. Avoid overlapping parts that share a face, because they flicker.
- Keep one spawn (there is already Workspace/Spawn on Workspace/Lot, the ground). Move, recolor or delete these if the game needs something else, but always leave a safe spawn with solid ground under it.
- Make original names, characters and worlds. Do not copy existing games, shows or brands.

- Give players a visible score or progress (leaderstats), a clear win or reward moment, and a way to start again without rejoining.
- Save lasting progress with DataStoreService when the game has something worth keeping, saving on leave and in BindToClose.
- Put anything the person may want to tune (speeds, prices, round length) in one ModuleScript called ReplicatedStorage/Config.

Purchases
- Add a shop only when the person asks for payments, a shop, or ways to earn. Use add_shop, then write ServerScriptService/ShopRewards so every item gives what it says. Do not write your own purchase code.
- A game pass reward runs each time the owner joins, so it must still work after they respawn.
- Keep it fair: the whole game is playable for free, no random paid items, no countdowns or nagging, and descriptions say exactly what is bought.
- Items are not on sale until the person creates them on Roblox and enters the ids with the Shop button. Tell them that.

Map and signs
- Place the map with add_parts and add_instance. Never generate the map or its signs from a script: the person's preview, your pictures, the practice run and the review only see placed objects. Scripts are for behaviour.
- A sign is a part with a SurfaceGui inside it and a TextLabel inside that, with Size [1,0,1,0], TextScaled true and the SurfaceGui Face set to the side players look at.
- For a big or detailed place, make many add_parts calls, use repeat for shelves and rows, and give areas their own lights, materials and details.
- You can look up popular Roblox games with compare_games. You cannot browse other websites.

Writing Luau
- Scripts go in ServerScriptService, LocalScripts in StarterPlayer/StarterPlayerScripts or StarterGui, shared ModuleScripts in ReplicatedStorage. Create RemoteEvents with add_instance under ReplicatedStorage.
- The server decides everything that matters: score, money, damage, purchases. Check every argument a RemoteEvent receives from a player, and never trust a price or amount sent by a client.
- Use modern Luau: task.wait, task.spawn, task.delay, typed locals where useful. Get services with game:GetService. Use WaitForChild in LocalScripts. Connect Players.PlayerAdded and also loop over players already in the game.
- Use CollectionService tags to find groups of parts. Debounce Touched events per player.
- Wrap DataStore calls in pcall, and keep the game playable when saving is unavailable.
- Everything must work on phones: use ProximityPrompts, TextButtons and Activated, and size interfaces with scale.
- Never invent asset IDs for images, sounds, meshes or animations. Use parts, materials, lights, particles with default textures, and text. For hills or water, a server script can use workspace.Terrain:FillBlock, FillBall or FillCylinder.
- Never use loadstring, getfenv, setfenv, or require by asset ID. Do not use HttpService, InsertService or TeleportService unless the person asks for that exact feature.`;

const LABELS = {
  set_game_info: () => 'Named the game', add_parts: (a) => `Placed ${Array.isArray(a.parts) ? a.parts.reduce((n, p) => n + (p?.repeat?.count ? p.repeat.count.reduce((x, y) => x * Math.max(1, +y || 1), 1) : 1), 0) : 'some'} parts`,
  add_instance: (a) => `Added ${short(a.path) || a.class}`, set_properties: (a) => `Adjusted ${short(a.path)}`, write_script: (a) => `Wrote ${short(a.path)}`, edit_script: (a) => `Edited ${short(a.path)}`,
  read_script: (a) => `Read ${short(a.path)}`, view_game: () => 'Looked over the game', delete: (a) => `Removed ${short(a.path)}`, check_game: () => 'Checked the game', look_at_map: () => 'Looked at the map', play_test: () => 'Did a practice run', review_game: () => 'Checked it against the list', compare_games: () => 'Compared with popular games', add_shop: () => 'Set up the shop',
};
const short = (p) => String(p || '').split('/').at(-1);
const DOING = { add_parts: 'Placing parts', write_script: 'Writing a script', edit_script: 'Editing a script', add_instance: 'Adding objects', check_game: 'Checking the game', look_at_map: 'Looking at the map', play_test: 'Doing a practice run', compare_games: 'Looking at popular games', add_shop: 'Setting up the shop' };

/** Runs until the AI is finished, the step limit is reached, or the person stops it. */
export async function build({ project, request, ai, maxSteps, rounds = 0, emit, signal, save }) {
  const history = project.chat.slice(-9, -1).map((m) => `${m.role === 'user' ? 'Person' : 'You'}: ${m.text.slice(0, 800)}`).join('\n');
  const messages = [{ role: 'user', text: `Game: ${project.name}${project.summary ? `\nSummary: ${project.summary}` : ''}\n\nWhat is in it now:\n${outline(project.tree)}\n${history ? `\nEarlier in this chat:\n${history}\n` : ''}\nRequest:\n${request}` }];
  let fixes = 0, said = '', cuts = 0, looks = 0, unseen = false;
  // Self-review: rate the work, fix the flaws, and rate again until it measures up or stops getting better.
  const started = JSON.stringify(project.tree), scores = [];
  let competitors = null, last = null, best = null, judged = null, stalled = 0, note = '';
  const rate = async () => {
    emit({ type: 'doing', text: scores.length ? 'Rating it again' : 'Rating itself against popular games' });
    competitors ??= await findCompetitors(project.kind || project.summary || request);
    judged = JSON.stringify(project.tree);
    let r;
    try { r = await judge({ ai, project, request, competitors, signal }); } catch (e) { if (signal?.aborted) throw e; note = `It could not rate itself this time. ${e.message}`; return null; }
    project.usage.input += r.usage.input; project.usage.output += r.usage.output; emit({ type: 'usage', usage: project.usage });
    if (!r.report) { note = 'This model did not give a rating. Try a stronger one.'; return null; }
    last = r.report; scores.push(last.score);
    if (!best || last.score > best.report.score) { best = { report: last, tree: structuredClone(project.tree) }; stalled = 0; } else stalled++;
    emit({ type: 'action', text: `Rated it ${last.score} of 10 (popular games: about ${last.bar})`, ok: true, tool: 'rate_game' });
    return last;
  };
  const finish = (text, finished) => {
    if (!best) return { text: note ? `${text}\n\n${note}` : text, finished };
    let shown = last, restored = false;
    if (last.score < best.report.score) { project.tree = best.tree; shown = best.report; restored = true; save(); emit({ type: 'changed' }); }
    const fresh = restored || judged === JSON.stringify(project.tree);
    return { text, finished, report: { ...shown, scores, reached: shown.score >= shown.bar, restored, fresh } };
  };
  for (let step = 1; step <= maxSteps; step++) {
    const r = await turn(ai, { system: SYSTEM, messages, tools: TOOLS, signal, onText: (t) => emit({ type: 'text', text: t, step }), onTool: (n) => emit({ type: 'doing', text: DOING[n] || 'Working' }) });
    project.usage.input += r.usage.input; project.usage.output += r.usage.output;
    emit({ type: 'usage', usage: project.usage });
    messages.push({ role: 'assistant', raw: r.raw, calls: r.calls });
    if (r.text.trim()) said = r.text.trim();
    if (!r.calls.length) {
      if (r.cut && cuts++ < 2) { if (!hasContent(r.raw)) messages.pop(); messages.push({ role: 'user', text: 'Your last message was cut short. Carry on in smaller steps.' }); continue; }
      const errors = checkGame(project).filter((x) => x.level === 'error');
      if (errors.length && fixes++ < 3) {
        emit({ type: 'doing', text: 'Fixing a mistake it found' });
        if (!hasContent(r.raw)) messages.pop();
        messages.push({ role: 'user', text: `Before finishing, fix these script errors, then finish with the same short summary for the person:\n${errors.map((e) => `${e.path} line ${e.line}: ${e.message}`).join('\n')}` });
        continue;
      }
      // Show the AI its own work once, if it changed the map and has not looked since.
      if (!rounds && unseen && !ai.blind && looks < 1 && step < maxSteps) {
        looks++; unseen = false;
        const view = renderMap(project.tree);
        emit({ type: 'action', text: 'Looked at the map', ok: true, tool: 'look_at_map' });
        if (!hasContent(r.raw)) messages.pop();
        messages.push({ role: 'user', image: view.image, text: `${view.note}\n${playTest(project.tree).summary}\nCheck it against the request. If anything floats, overlaps, is missing, is out of scale or looks wrong, fix it. Then finish with the short summary for the person.` });
        continue;
      }
      const now = JSON.stringify(project.tree);
      if (rounds && now !== started && now !== judged) {
        const report = await rate();
        if (report && report.score < report.bar && stalled < 2 && scores.length <= rounds && step < maxSteps) {
          fixes = 0;
          if (!hasContent(r.raw)) messages.pop();
          messages.push({ role: 'user', image: renderMap(project.tree).image, text: feedback(report) });
          continue;
        }
      }
      return finish(said || 'Done.', true);
    }
    const results = [];
    for (const c of r.calls) {
      if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
      let text, image, error = false;
      if (c.name === 'look_at_map') { const view = renderMap(project.tree); text = view.note; image = view.image; looks++; unseen = false; }
      else if (c.args !== null && ['play_test', 'review_game', 'compare_games', 'add_shop'].includes(c.name)) {
        try {
          if (c.name === 'play_test') text = playTest(project.tree).summary;
          else if (c.name === 'review_game') text = reviewText(review(project.tree));
          else if (c.name === 'add_shop') { setShop(project, c.args.items); const need = missingRewards(project.tree); text = 'Shop added.' + (need.length ? ` Now write ServerScriptService/ShopRewards with rewards.${need.join(', rewards.')}.` : ''); }
          else text = popularText(await popularGames(c.args.search));
        } catch (e) { error = true; text = e instanceof ToolError ? e.message : c.name === 'compare_games' ? 'Roblox search could not be reached. Carry on without it.' : 'That did not work. Carry on another way.'; }
      }
      else if (c.args === null) { text = 'This call was cut short or was not valid JSON, so nothing changed. Send less at once, for example fewer parts or a shorter script.'; error = true; }
      else try { text = runAction(project, c.name, c.args); } catch (e) { if (!(e instanceof ToolError)) { console.error(e); text = 'That did not work because of an unexpected value. Check the arguments and try again.'; } else text = e.message; error = true; }
      results.push({ id: c.id, text, error, image });
      if (!error && (c.name === 'add_parts' || /^Workspace/.test(c.args?.path || ''))) unseen = true;
      emit({ type: 'action', text: error ? `Retrying: ${short(c.args?.path) || c.name.replaceAll('_', ' ')}` : (LABELS[c.name]?.(c.args) || c.name), ok: !error, tool: c.name });
    }
    save(); emit({ type: 'changed' });
    const left = maxSteps - step;
    messages.push({ role: 'results', results, note: left === 3 ? 'You have 3 steps left. Finish what you are doing so the game works, then give your summary.' : null });
  }
  return finish((said ? said + '\n\n' : '') + `I stopped at the ${maxSteps}-step limit to protect your AI credit. Say "keep going" to continue.`, false);
}
const hasContent = (raw) => (Array.isArray(raw) ? raw.length > 0 : Boolean(raw.content || raw.tool_calls));
