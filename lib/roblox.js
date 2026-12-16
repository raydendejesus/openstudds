// Roblox sign-in (OAuth 2.0 with PKCE) and publishing through Open Cloud.
import crypto from 'node:crypto';
import { getSettings, saveSettings } from './store.js';

const API = (process.env.OPENSTUDDS_ROBLOX_URL || 'https://apis.roblox.com').replace(/\/$/, '');
const TEMPLATE_PLACE = 95206881; // Roblox's own Baseplate template
export const DEFAULT_SCOPES = 'openid profile asset:write universe:publish';
export class RobloxError extends Error {}

const rb = () => getSettings().roblox;
const pending = new Map();
const b64u = (b) => Buffer.from(b).toString('base64url');

export function status() {
  const r = rb();
  return { app: r.clientId ? { clientId: r.clientId, scopes: r.scopes } : null, user: r.tokens ? r.user : null, granted: r.tokens?.scope || null, apiKey: Boolean(r.apiKey), connected: Boolean(r.tokens || r.apiKey) };
}
export function startSignIn(redirect) {
  const r = rb(); if (!r.clientId) throw new RobloxError('Add your Roblox app details first.');
  for (const [k, v] of pending) if (Date.now() - v.at > 600000) pending.delete(k);
  const state = b64u(crypto.randomBytes(24)), verifier = b64u(crypto.randomBytes(48));
  pending.set(state, { verifier, at: Date.now() });
  const q = new URLSearchParams({ client_id: r.clientId, redirect_uri: redirect, scope: r.scopes || DEFAULT_SCOPES, response_type: 'code', state, code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256' });
  return `${API}/oauth/v1/authorize?${q}`;
}
async function oauth(path, form) {
  const r = rb(); let res;
  try { res = await fetch(`${API}/oauth/v1/${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...form, client_id: r.clientId, client_secret: r.clientSecret }), signal: AbortSignal.timeout(20000) }); }
  catch { throw new RobloxError('Could not reach Roblox. Check your internet connection.'); }
  const t = await res.text(); let j = {}; try { j = t ? JSON.parse(t) : {}; } catch { /* not JSON */ }
  if (!res.ok) throw new RobloxError(`Roblox did not accept the sign-in: ${j.error_description || j.error || res.status}`);
  return j;
}
const keep = (j) => { rb().tokens = { access: j.access_token, refresh: j.refresh_token, expires: Date.now() + (j.expires_in || 900) * 1000, scope: j.scope || '' }; };

export async function finishSignIn(params) {
  const p = pending.get(params.get('state')); pending.delete(params.get('state'));
  if (!p || Date.now() - p.at > 600000) throw new RobloxError('That sign-in link has expired. Start again from OpenStudds.');
  if (params.get('error')) throw new RobloxError(params.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : `Roblox said: ${params.get('error_description') || params.get('error')}`);
  keep(await oauth('token', { grant_type: 'authorization_code', code: params.get('code') || '', code_verifier: p.verifier }));
  const res = await fetch(`${API}/oauth/v1/userinfo`, { headers: { authorization: `Bearer ${rb().tokens.access}` }, signal: AbortSignal.timeout(20000) });
  const u = res.ok ? await res.json() : {};
  rb().user = { id: u.sub || null, name: u.preferred_username || u.nickname || u.name || 'Roblox user', picture: /^https:\/\/[a-z0-9.-]+\.rbxcdn\.com\//.test(u.picture || '') ? u.picture : null };
  saveSettings();
}
let refreshing = null;
async function accessToken() {
  const r = rb(); if (!r.tokens) return null;
  if (Date.now() < r.tokens.expires - 60000) return r.tokens.access;
  refreshing ??= oauth('token', { grant_type: 'refresh_token', refresh_token: r.tokens.refresh })
    .then((j) => { keep(j); saveSettings(); })
    .catch((e) => { if (/did not accept/.test(e.message)) { r.tokens = null; saveSettings(); throw new RobloxError('Your Roblox sign-in has run out. Sign in again.'); } throw e; })
    .finally(() => { refreshing = null; });
  await refreshing; return r.tokens.access;
}
export async function signOut() {
  const r = rb(), t = r.tokens; r.tokens = null; r.user = null; saveSettings();
  if (t?.refresh) await oauth('token/revoke', { token: t.refresh }).catch(() => {});
}

// An API key is the route Roblox documents for publishing, so it is used first when there is one.
async function authHeaders() {
  const r = rb(); if (r.apiKey) return { 'x-api-key': r.apiKey };
  const t = await accessToken(); if (t) return { authorization: `Bearer ${t}` };
  throw new RobloxError('Connect your Roblox account first.');
}
async function call(path, init = {}, what = 'do that') {
  let res;
  try { res = await fetch(API + path, { ...init, headers: { ...(await authHeaders()), ...(init.headers || {}) }, signal: AbortSignal.timeout(120000) }); }
  catch (e) { if (e instanceof RobloxError) throw e; throw new RobloxError('Could not reach Roblox. Check your internet connection.'); }
  const t = await res.text(); let j = {}; try { j = t ? JSON.parse(t) : {}; } catch { /* not JSON */ }
  if (res.ok) return j;
  const said = j.message || j.errors?.[0]?.message || j.error?.message || (typeof j.error === 'string' ? j.error : '') || t.slice(0, 160), tail = said ? ` Roblox said: ${said}` : '';
  if (res.status === 401) throw new RobloxError(`Roblox did not accept your ${rb().apiKey ? 'API key. Check that it is active and not expired' : 'sign-in. Sign in again'}.${tail}`);
  if (res.status === 403) throw new RobloxError(`Your ${rb().apiKey ? 'API key' : 'sign-in'} is not allowed to ${what}. Check its permissions and that this game is included.${tail}`);
  if (res.status === 404) throw new RobloxError(`Roblox could not find that game. Check the link.${tail}`);
  if (res.status === 429) throw new RobloxError('Roblox is limiting requests. Wait a minute, then try again.');
  throw new RobloxError(`Roblox returned an error (${res.status}).${tail}`);
}
/** Accepts a place ID or any Roblox link that contains one. */
export function placeIdFrom(text) {
  const s = String(text || '').trim();
  const m = /^(\d{4,})$/.exec(s) || /\/places\/(\d+)/.exec(s) || /roblox\.com\/(?:[a-z-]+\/)?games\/(\d+)/i.exec(s) || /[?&]placeId=(\d+)/i.exec(s);
  if (!m) throw new RobloxError(/\/experiences\/\d+/.test(s) ? 'That link has the experience ID, not the place ID. Open the game page on Roblox and copy that link instead.' : 'Paste the link to your game page, such as https://www.roblox.com/games/123456789/My-Game.');
  return m[1];
}
export async function createPlace() {
  const j = await call('/universes/v1/universes/create', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ templatePlaceId: TEMPLATE_PLACE }) }, 'create new games');
  if (!j.rootPlaceId) throw new RobloxError('Roblox did not return a new game. Make an empty one at create.roblox.com and paste its link instead.');
  return String(j.rootPlaceId);
}
export async function publish(placeId, xml) {
  const form = new FormData();
  form.set('request', JSON.stringify({ assetId: Number(placeId), assetType: 'Place', published: true }));
  form.set('fileContent', new Blob([xml], { type: 'application/xml' }), 'game.rbxlx');
  let op = await call(`/assets/v1/assets/${placeId}`, { method: 'PATCH', body: form }, 'publish this game');
  const id = /operations\/([\w-]+)/.exec(op.path || '')?.[1] || op.operationId;
  if (!id && !op.done) throw new RobloxError('Roblox accepted the upload but did not say how to follow it. Check your game page.');
  for (let i = 0; !op.done && i < 60; i++) { await new Promise((ok) => setTimeout(ok, Math.min(3000, 600 + i * 200))); op = await call(`/assets/v1/operations/${id}`, {}, 'check on the upload'); }
  if (!op.done) throw new RobloxError('Roblox is still working on the upload. Check your game page in a few minutes.');
  if (op.error) throw new RobloxError(`Roblox could not publish it: ${op.error.message || 'no reason given'}`);
  return { version: op.response?.revisionId || null, live: op.response?.isPublished !== false, url: `https://www.roblox.com/games/${placeId}` };
}
