// The build loop: the AI asks for changes, we make them, and hand back what happened.
import { runAction, outline, checkGame, ToolError } from './project.js';
import { turn } from './ai.js';

const S = (description, extra) => ({ type: 'string', description, ...extra });
const V = (description) => ({ type: 'array', items: { type: 'number' }, description });
const obj = (properties, required) => ({ type: 'object', properties, required });
const PATH = 'Path with slashes, starting with a service, e.g. "Workspace/Map/Tower"';

export const TOOLS = [
  { name: 'set_game_info', description: 'Set the game title and a one or two sentence summary.', parameters: obj({ name: S('Short original title'), summary: S('What the player does') }, ['name', 'summary']) },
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
  { name: 'check_game', description: 'Check every script for syntax errors and look for common setup mistakes.', parameters: obj({}, []) },
];

const SYSTEM = `You build Roblox games inside Tinkerlot. The person describes a game in plain words and you build it with the tools: the map, the interface and the Luau scripts. They may not know how to code, and may be young, so keep what you write to them short, friendly and free of jargon, and keep the game suitable for all ages.

How to work
- Start building right away. Make sensible choices instead of asking questions, unless the request cannot be understood.
- For a new game: set_game_info, then the map, then scripts, then the interface, then check_game. For a change: look at what exists and change only what was asked.
- Group tool calls together where you can. Use "repeat" for rows and grids instead of listing every part.
- Finish with two or three sentences: what you built, how to play it, and one idea for what to add next. Do not claim you played or tested it, because you cannot run the game here.

Making it good
- The first version should be small but complete: a clear goal, something to do in the first ten seconds, feedback when the player does well, and a reason to keep going.
- Build a map that looks designed: a limited palette, varied heights, landmarks, and light. Avoid overlapping parts that share a face, because they flicker.
- Keep one spawn (there is already Workspace/Spawn on Workspace/Lot, the ground). Move, recolor or delete these if the game needs something else, but always leave a safe spawn with solid ground under it.
- Make original names, characters and worlds. Do not copy existing games, shows or brands.

Writing Luau
- Scripts go in ServerScriptService, LocalScripts in StarterPlayer/StarterPlayerScripts or StarterGui, shared ModuleScripts in ReplicatedStorage. Create RemoteEvents with add_instance under ReplicatedStorage.
- The server decides everything that matters: score, money, damage, purchases. Check every argument a RemoteEvent receives from a player, and never trust a price or amount sent by a client.
- Use modern Luau: task.wait, task.spawn, task.delay, typed locals where useful. Get services with game:GetService. Use WaitForChild in LocalScripts. Connect Players.PlayerAdded and also loop over players already in the game.
- Use CollectionService tags to find groups of parts. Debounce Touched events per player.
- Wrap DataStore calls in pcall, and keep the game playable when saving is unavailable.
- Everything must work on phones: use ProximityPrompts, TextButtons and Activated, and size interfaces with scale.
- Never invent asset IDs for images, sounds, meshes or animations. Use parts, materials, lights, particles with default textures, and text. For hills or water, a server script can use workspace.Terrain:FillBlock, FillBall or FillCylinder.
- Never use loadstring, getfenv, or require by asset ID.`;

const LABELS = {
  set_game_info: () => 'Named the game', add_parts: (a) => `Placed ${Array.isArray(a.parts) ? a.parts.reduce((n, p) => n + (p?.repeat?.count ? p.repeat.count.reduce((x, y) => x * Math.max(1, +y || 1), 1) : 1), 0) : 'some'} parts`,
  add_instance: (a) => `Added ${short(a.path) || a.class}`, set_properties: (a) => `Adjusted ${short(a.path)}`, write_script: (a) => `Wrote ${short(a.path)}`, edit_script: (a) => `Edited ${short(a.path)}`,
  read_script: (a) => `Read ${short(a.path)}`, view_game: () => 'Looked over the game', delete: (a) => `Removed ${short(a.path)}`, check_game: () => 'Checked the game',
};
const short = (p) => String(p || '').split('/').at(-1);
const DOING = { add_parts: 'Placing parts', write_script: 'Writing a script', edit_script: 'Editing a script', add_instance: 'Adding objects', check_game: 'Checking the game' };

/** Runs until the AI is finished, the step limit is reached, or the person stops it. */
export async function build({ project, request, ai, maxSteps, emit, signal, save }) {
  const history = project.chat.slice(-9, -1).map((m) => `${m.role === 'user' ? 'Person' : 'You'}: ${m.text.slice(0, 800)}`).join('\n');
  const messages = [{ role: 'user', text: `Game: ${project.name}${project.summary ? `\nSummary: ${project.summary}` : ''}\n\nWhat is in it now:\n${outline(project.tree)}\n${history ? `\nEarlier in this chat:\n${history}\n` : ''}\nRequest:\n${request}` }];
  let fixes = 0, said = '', cuts = 0;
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
      return { text: said || 'Done.', finished: true };
    }
    const results = [];
    for (const c of r.calls) {
      if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
      let text, error = false;
      if (c.args === null) { text = 'This call was cut short or was not valid JSON, so nothing changed. Send less at once, for example fewer parts or a shorter script.'; error = true; }
      else try { text = runAction(project, c.name, c.args); } catch (e) { if (!(e instanceof ToolError)) { console.error(e); text = 'That did not work because of an unexpected value. Check the arguments and try again.'; } else text = e.message; error = true; }
      results.push({ id: c.id, text, error });
      emit({ type: 'action', text: error ? `Retrying: ${short(c.args?.path) || c.name.replaceAll('_', ' ')}` : (LABELS[c.name]?.(c.args) || c.name), ok: !error, tool: c.name });
    }
    save(); emit({ type: 'changed' });
    const left = maxSteps - step;
    messages.push({ role: 'results', results, note: left === 3 ? 'You have 3 steps left. Finish what you are doing so the game works, then give your summary.' : null });
  }
  return { text: (said ? said + '\n\n' : '') + `I stopped at the ${maxSteps}-step limit to protect your AI credit. Say "keep going" to continue.`, finished: false };
}
const hasContent = (raw) => (Array.isArray(raw) ? raw.length > 0 : Boolean(raw.content || raw.tool_calls));
