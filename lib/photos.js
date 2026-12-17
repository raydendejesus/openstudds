// Pictures in a chat: the ones a person attaches and the ones the AI takes. Kept as files beside the games.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { HOME } from './store.js';

const DIR = path.join(HOME, 'photos');
export const MOST = 4;
const LARGEST = 4 * 1024 * 1024;
const NAME = /^p[a-f0-9]{24}\.(jpg|png|webp|gif)$/;
export const TYPE_OF = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

/** What kind of picture these bytes really are, whatever they claim to be. */
function kindOf(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** Checks the pictures sent with a message. Returns { list: [{ ext, bytes }] } or { error }. */
export function readPhotos(input) {
  if (input === undefined || input === null) return { list: [] };
  if (!Array.isArray(input)) return { error: 'Those photos could not be read.' };
  if (input.length > MOST) return { error: `Send up to ${MOST} photos at a time.` };
  const list = [];
  for (const p of input) {
    const bytes = Buffer.from(typeof p?.data === 'string' ? p.data : '', 'base64'), ext = kindOf(bytes);
    if (!ext) return { error: 'Only JPG, PNG, WebP and GIF pictures can be sent.' };
    if (bytes.length > LARGEST) return { error: 'One of those photos is too large.' };
    list.push({ ext, bytes });
  }
  return { list };
}

export function savePhoto({ ext, bytes }) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const name = `p${crypto.randomBytes(12).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(DIR, name), bytes, { mode: 0o600 });
  return name;
}

export const photoFile = (name) => (NAME.test(name) && fs.existsSync(path.join(DIR, name)) ? path.join(DIR, name) : null);

/** Saved pictures in the shape the AI takes them. Ones that are gone are skipped. */
export const loadPhotos = (names) => names.map(photoFile).filter(Boolean).map((file) => ({ data: fs.readFileSync(file).toString('base64'), type: TYPE_OF[file.split('.').at(-1)] }));

const namesIn = (games) => new Set(games.flatMap((g) => g.chat.flatMap((m) => [...(m.photos || []), ...(m.seen || [])])));
/** Removes the pictures of a deleted game, leaving any that another game still shows. */
export function forgetPhotos(gone, others) {
  const kept = namesIn(others);
  for (const name of namesIn([gone])) if (!kept.has(name) && NAME.test(name)) fs.rmSync(path.join(DIR, name), { force: true });
}
