// Families. The original family ("home") signs in with FAMILY_PIN / PARENT_PIN from the
// environment and receives mail at codes@. Every other family is created in Benefactor HQ
// and gets its own email address, Mooch Pass and Benefactor PIN, all stored in Redis.
import { randomInt } from 'node:crypto';
import { SERVICE_IDS } from './parse.js';
import { redis } from './store.js';
import { safeEqual } from './auth.js';

export const HOME = 'home';
export const MAIL_DOMAIN = 'moochtv.com';

const FAMILIES_KEY = 'families';
const familyKey = (id) => `family:${id}`;
const passKey = (role, pass) => `pass:${role}:${pass}`;

const HOME_ADDRESSES = ['codes', ...SERVICE_IDS];
const RESERVED = [...HOME_ADDRESSES, HOME, 'mooch', 'moochtv', 'admin', 'administrator', 'root', 'support', 'help',
  'info', 'mail', 'postmaster', 'hostmaster', 'webmaster', 'abuse', 'security', 'noreply', 'no-reply'];

export const addressFor = (id) => `${id === HOME ? 'codes' : id}@${MAIL_DOMAIN}`;

// "The Smiths" -> "thesmiths". Letters and digits only, because this gets typed on TV remotes.
export function slugify(name) {
  return String(name || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20);
}

const cleanPass = (v) => String(v ?? '').replace(/[\s-]/g, '');

export async function getFamily(id) {
  const raw = await redis(['GET', familyKey(id)]);
  return raw ? JSON.parse(raw) : null;
}

// role is 'kid' or 'parent'. Returns the family id the pass belongs to, or null.
export async function familyForPass(role, input) {
  const envPin = role === 'parent' ? process.env.PARENT_PIN : process.env.FAMILY_PIN;
  if (envPin && safeEqual(input, envPin)) return HOME;
  const pass = cleanPass(input);
  if (!/^\d{8}$/.test(pass)) return null;
  return (await redis(['GET', passKey(role, pass)])) || null;
}

// Which family an email belongs to, from the address it was sent to. Null means nobody's.
export async function familyForAddress(address) {
  if (!address) return HOME; // webhooks and the iPhone Shortcut carry no envelope address
  const local = String(address).trim().toLowerCase().replace(/^.*</, '').split('@')[0].split('+')[0];
  if (HOME_ADDRESSES.includes(local)) return HOME;
  if (!/^[a-z0-9]{1,20}$/.test(local)) return null;
  return (await getFamily(local)) ? local : null;
}

// --- Rented text numbers. One per family, so the number a text was sent to says whose it is. ---
const phoneKey = (phone) => `phone:${phone}`;
const phoneOfKey = (id) => `phoneof:${id}`;

// "+1 (901) 555-0123" -> "9015550123", or null if it isn't a US number.
export function normalizePhone(input) {
  const digits = String(input ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return /^[2-9]\d{9}$/.test(digits) ? digits : null;
}

export async function familyForPhone(input) {
  const phone = normalizePhone(input);
  return phone ? (await redis(['GET', phoneKey(phone)])) || null : null;
}

export async function getPhone(id) {
  return (await redis(['GET', phoneOfKey(id)])) || null;
}

// An empty input removes the number.
export async function setPhone(id, input) {
  if (id !== HOME && !(await getFamily(id))) return { error: 'No such family' };
  const phone = normalizePhone(input);
  if (!phone && String(input ?? '').trim()) return { error: 'Enter a 10-digit US number.' };
  const old = await getPhone(id);
  if (phone === old) return { phone };
  if (phone && !(await redis(['SET', phoneKey(phone), id, 'NX']))) return { error: 'Another family already uses that number.' };
  if (phone) await redis(['SET', phoneOfKey(id), phone]);
  else await redis(['DEL', phoneOfKey(id)]);
  if (old) await redis(['DEL', phoneKey(old)]);
  return { phone };
}

// Passes have to be unique across families, since the pass alone says whose codes to show.
async function reservePass(role, id) {
  for (let i = 0; i < 20; i++) {
    const pass = String(randomInt(10_000_000, 100_000_000));
    if (await redis(['SET', passKey(role, pass), id, 'NX'])) return pass;
  }
  throw new Error('Could not create a pass');
}

export async function createFamily(name) {
  const label = String(name || '').trim().slice(0, 40);
  const id = slugify(label);
  if (id.length < 2) return { error: 'Use a name with at least 2 letters.' };
  if (RESERVED.includes(id)) return { error: 'That name is reserved. Pick another.' };
  const kidPass = await reservePass('kid', id);
  const parentPin = await reservePass('parent', id);
  const family = { id, name: label, kidPass, parentPin, createdAt: Date.now() };
  if (!(await redis(['SET', familyKey(id), JSON.stringify(family), 'NX']))) {
    await redis(['DEL', passKey('kid', kidPass), passKey('parent', parentPin)]);
    return { error: `${addressFor(id)} is already taken. Pick another name.` };
  }
  await redis(['SADD', FAMILIES_KEY, id]);
  return { family };
}

export async function listFamilies() {
  const ids = (await redis(['SMEMBERS', FAMILIES_KEY])) || [];
  const families = (await Promise.all(ids.map(getFamily))).filter(Boolean);
  return families.sort((a, b) => a.createdAt - b.createdAt);
}

// Removes the family and everything stored for it.
export async function deleteFamily(id) {
  const family = id === HOME ? null : await getFamily(id);
  if (!family) return false;
  await setPhone(id, '');
  await redis(['DEL', familyKey(id), passKey('kid', family.kidPass), passKey('parent', family.parentPin),
    `f:${id}:mail:recent`, ...SERVICE_IDS.map((s) => `f:${id}:code:${s}`)]);
  await redis(['SREM', FAMILIES_KEY, id]);
  return true;
}
