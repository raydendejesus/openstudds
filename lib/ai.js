// Talks to the AI service the person picked, using their own key.
// Messages use one neutral shape: { role: 'user', text } | { role: 'assistant', raw, calls } | { role: 'results', results }

import net from 'node:net';

// Node gives up on each address after a quarter of a second unless told otherwise, which fails on
// Wi-Fi and slower links even though the internet is fine.
net.setDefaultAutoSelectFamilyAttemptTimeout?.(5000);

export const PROVIDERS = {
  anthropic: { label: 'Claude', url: 'https://api.anthropic.com', keyPage: 'https://platform.claude.com/settings/keys', prefer: ['claude-sonnet-5-5', 'claude-opus-5-5', 'sonnet'] },
  openai: { label: 'OpenAI', url: 'https://api.openai.com/v1', keyPage: 'https://platform.openai.com/api-keys', prefer: [] },
  gemini: { label: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai', keyPage: 'https://aistudio.google.com/apikey', prefer: [] },
  openrouter: { label: 'OpenRouter', url: 'https://openrouter.ai/api/v1', keyPage: 'https://openrouter.ai/settings/keys', prefer: ['anthropic/claude-sonnet'] },
  other: { label: 'Other', url: '', keyPage: '', prefer: [] },
};
if (process.env.OPENSTUDDS_ANTHROPIC_URL) PROVIDERS.anthropic.url = process.env.OPENSTUDDS_ANTHROPIC_URL;

export class AIError extends Error { constructor(m, status) { super(m); this.status = status; } }

const base = (ai) => (ai.provider === 'other' ? ai.url : PROVIDERS[ai.provider].url).replace(/\/+$/, '');
function headers(ai) {
  if (ai.provider === 'anthropic') return { 'x-api-key': ai.key, 'anthropic-version': '2023-06-01' };
  return ai.key ? { authorization: `Bearer ${ai.key}` } : {};
}
const label = (ai) => (ai.provider === 'other' ? 'The AI service' : PROVIDERS[ai.provider].label);

async function explain(ai, res) {
  let msg = ''; try { const t = await res.text(); try { const j = JSON.parse(t); const e = Array.isArray(j) ? j[0] : j; msg = e.error?.message || e.message || ''; } catch { msg = t.slice(0, 200); } } catch { /* no body */ }
  const who = label(ai), tail = msg ? ` It said: ${String(msg).slice(0, 300)}` : '';
  if (res.status === 401 || res.status === 403) return new AIError(`${who} did not accept this key. Check it in AI settings.${tail}`, res.status);
  if (res.status === 402 || /credit balance|insufficient_quota|billing/i.test(msg)) return new AIError(`Your ${who} account is out of credit. Add credit there, then try again.${tail}`, res.status);
  if (res.status === 404) return new AIError(`${who} could not find that model. Pick another in AI settings.${tail}`, 404);
  if (res.status === 429) return new AIError(`${who} is limiting how fast this key can be used. Wait a minute, then try again.${tail}`, 429);
  return new AIError(`${who} returned an error (${res.status}).${tail}`, res.status);
}
const pause = (ms, signal) => new Promise((ok, no) => {
  const stop = () => { clearTimeout(t); no(new DOMException('Stopped', 'AbortError')); };
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});
async function request(ai, path, init, signal) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try { res = await fetch(base(ai) + path, { ...init, headers: { ...headers(ai), ...(init?.headers || {}) }, signal, redirect: 'error' }); }
    catch (e) {
      if (signal?.aborted) throw e;
      // A dropped or slow connection is usually gone a moment later, so try again before giving up.
      if (attempt < 3) { await pause(2 ** attempt * 1000, signal); continue; }
      const why = e.cause?.code ? ` (${e.cause.code})` : '';
      throw new AIError(`Could not reach ${label(ai)}${why}. Check your internet connection${ai.provider === 'other' ? ' and the address' : ''}.`);
    }
    if (res.ok) return res;
    if ([429, 500, 502, 503, 529].includes(res.status) && attempt < 3) {
      const err = await explain(ai, res);
      if (/out of credit/.test(err.message)) throw err;
      const wait = Math.min(30, Number(res.headers.get('retry-after')) || 2 ** attempt * 2) * 1000;
      await pause(wait, signal);
      continue;
    }
    throw await explain(ai, res);
  }
}

/** Lists the models this key can use. Also how a key is checked. */
export async function listModels(ai) {
  const j = await (await request(ai, ai.provider === 'anthropic' ? '/v1/models?limit=100' : '/models', {}, AbortSignal.timeout(20000))).json();
  let list = (j.data || j.models || []).map((m) => ({ id: String(m.id || m.name).replace(/^models\//, ''), name: m.display_name || m.name || m.id, max: m.max_tokens || m.top_provider?.max_completion_tokens || null, tools: m.supported_parameters ? m.supported_parameters.includes('tools') : true }));
  list = list.filter((m) => m.tools && !/embed|whisper|tts|dall-e|image|audio|realtime|moderation|transcribe|veo|imagen|sora|aqa|lyria/i.test(m.id));
  if (!list.length) throw new AIError('This key works, but it has no models that can build games.');
  const prefer = PROVIDERS[ai.provider].prefer;
  let pick = null; for (const p of prefer) { pick = list.find((m) => m.id === p) || list.find((m) => m.id.includes(p)); if (pick) break; }
  return { models: list.map(({ id, name, max }) => ({ id, name: String(name).replace(/^models\//, ''), max })), suggested: pick?.id || null };
}

async function* sse(res) {
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true }); let i;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
      const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (data && data !== '[DONE]') yield JSON.parse(data);
    }
  }
}
const parseArgs = (s) => { if (!s || !s.trim()) return {}; try { return JSON.parse(s); } catch { return null; } };

/** One turn. Returns { raw, text, calls: [{id,name,args}], usage, cut }. args is null when the AI's output was cut short. */
export async function turn(ai, { system, messages, tools, onText, onTool, signal }) {
  return ai.provider === 'anthropic' ? anthropicTurn(ai, { system, messages, tools, onText, onTool, signal }) : openaiTurn(ai, { system, messages, tools, onText, onTool, signal });
}

async function anthropicTurn(ai, { system, messages, tools, onText, onTool, signal }) {
  const picture = (data, type = 'image/png') => ({ type: 'image', source: { type: 'base64', media_type: type, data } });
  const msgs = messages.map((m) => m.role === 'user' ? { role: 'user', content: [{ type: 'text', text: m.text }, ...(m.image ? [picture(m.image)] : []), ...(m.images || []).map((x) => picture(x.data, x.type))] }
    : m.role === 'assistant' ? { role: 'assistant', content: m.raw }
      : { role: 'user', content: [...m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.image || r.pictures?.length ? [{ type: 'text', text: r.text }, ...(r.image ? [picture(r.image)] : []), ...(r.pictures || []).map((x) => picture(x.data, x.type))] : r.text, ...(r.error ? { is_error: true } : {}) })), ...(m.note ? [{ type: 'text', text: m.note }] : [])] });
  const last = msgs.at(-1).content; last[last.length - 1] = { ...last.at(-1), cache_control: { type: 'ephemeral' } };
  const res = await request(ai, '/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    model: ai.model, max_tokens: Math.min(32000, ai.maxOutput || 32000), stream: true,
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })), messages: msgs,
  }) }, signal);
  const blocks = [], partial = {}; let stop = null; const usage = { input: 0, output: 0 };
  for await (const e of sse(res)) {
    if (e.type === 'message_start') { const u = e.message.usage || {}; usage.input = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); usage.output = u.output_tokens || 0; }
    else if (e.type === 'content_block_start') { blocks[e.index] = { ...e.content_block }; if (e.content_block.type === 'tool_use') { partial[e.index] = ''; onTool?.(e.content_block.name); } }
    else if (e.type === 'content_block_delta') {
      const b = blocks[e.index], d = e.delta;
      if (d.type === 'text_delta') { b.text += d.text; onText?.(d.text); }
      else if (d.type === 'input_json_delta') partial[e.index] += d.partial_json;
      else if (d.type === 'thinking_delta') b.thinking = (b.thinking || '') + d.thinking;
      else if (d.type === 'signature_delta') b.signature = (b.signature || '') + d.signature;
    } else if (e.type === 'message_delta') { stop = e.delta.stop_reason || stop; if (e.usage?.output_tokens) usage.output = e.usage.output_tokens; }
    else if (e.type === 'error') throw new AIError(`Claude stopped with an error: ${e.error?.message || 'unknown'}`);
  }
  if (!stop) throw new AIError('The connection to Claude dropped. Try again.');
  if (stop === 'refusal') throw new AIError('Claude declined this request. Try describing the game differently.');
  const calls = [];
  blocks.forEach((b, i) => { if (b?.type === 'tool_use') { const args = parseArgs(partial[i]); b.input = args || {}; calls.push({ id: b.id, name: b.name, args }); } });
  const raw = blocks.filter((b) => b && !(b.type === 'text' && !b.text));
  return { raw, text: raw.filter((b) => b.type === 'text').map((b) => b.text).join('\n'), calls, usage, cut: stop === 'max_tokens' };
}

async function openaiTurn(ai, { system, messages, tools, onText, onTool, signal }) {
  const hasPictures = messages.some((m) => m.image || m.images?.length || m.results?.some((r) => r.image || r.pictures?.length));
  const convert = () => {
    const seen = (text, image, more = []) => {
      const all = [...(image ? [{ data: image, type: 'image/png' }] : []), ...more];
      return all.length && !ai.blind ? [{ type: 'text', text }, ...all.map((x) => ({ type: 'image_url', image_url: { url: `data:${x.type};base64,${x.data}` } }))] : text;
    };
    const msgs = [{ role: 'system', content: system }];
    for (const m of messages) {
      if (m.role === 'user') msgs.push({ role: 'user', content: seen(m.text, m.image, m.images) });
      else if (m.role === 'assistant') msgs.push(m.raw);
      else {
        for (const r of m.results) msgs.push({ role: 'tool', tool_call_id: r.id, content: r.text });
        // Tool messages cannot carry pictures in this format, so they follow as a message of their own.
        for (const r of m.results) if ((r.image || r.pictures?.length) && !ai.blind) msgs.push({ role: 'user', content: seen('Here are the pictures.', r.image, r.pictures) });
        if (m.note) msgs.push({ role: 'user', content: m.note });
      }
    }
    return msgs;
  };
  const send = () => request(ai, '/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    model: ai.model, messages: convert(), stream: true, stream_options: { include_usage: true },
    tools: tools.map((t) => ({ type: 'function', function: t })),
  }) }, signal);
  let res;
  try { res = await send(); } catch (e) {
    // Some models cannot take pictures. Carry on without them rather than failing the build.
    if (!hasPictures || ai.blind || !(e instanceof AIError) || [401, 402, 403, 429].includes(e.status)) throw e;
    ai.blind = true; res = await send();
  }
  let text = '', stop = null; const calls = []; const usage = { input: 0, output: 0 };
  for await (const e of sse(res)) {
    if (e.error) throw new AIError(`${label(ai)} stopped with an error: ${e.error.message || 'unknown'}`);
    if (e.usage) { usage.input = e.usage.prompt_tokens || 0; usage.output = e.usage.completion_tokens || 0; }
    const ch = e.choices?.[0]; if (!ch) continue;
    const d = ch.delta || {};
    if (d.content) { text += d.content; onText?.(d.content); }
    for (const t of d.tool_calls || []) {
      let c = t.index != null ? calls[t.index] : calls.find((x) => x && x.id === t.id);
      if (!c) { c = { ...t, type: 'function', id: t.id || `call_${calls.length}_${Date.now()}`, function: { name: '', arguments: '' } }; delete c.index; calls[t.index ?? calls.length] = c; }
      else if (t.extra_content) c.extra_content = t.extra_content;
      if (t.function?.name && !c.function.name) { c.function.name = t.function.name; onTool?.(t.function.name); }
      if (t.function?.arguments) c.function.arguments += t.function.arguments;
    }
    if (ch.finish_reason) stop = ch.finish_reason;
  }
  if (!stop && !text && !calls.length) throw new AIError(`${label(ai)} sent back nothing. Try again, or pick another model.`);
  const list = calls.filter(Boolean), out = list.map((c) => ({ id: c.id, name: c.function.name, args: parseArgs(c.function.arguments) }));
  list.forEach((c, i) => { if (!out[i].args || !c.function.arguments) c.function.arguments = '{}'; });
  const raw = { role: 'assistant', content: text || null }; if (list.length) raw.tool_calls = list;
  return { raw, text, calls: out, usage, cut: stop === 'length' };
}
