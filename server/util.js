import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { APP_SECRET } from './config.js';
import { query } from './db.js';

const scrypt = promisify(crypto.scrypt);

export class HttpError extends Error {
  constructor(status, message, field) { super(message); this.status = status; this.field = field; }
}
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
export const randomToken = () => crypto.randomBytes(32).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export function safeEqual(a, b) {
  return crypto.timingSafeEqual(Buffer.from(sha256(String(a))), Buffer.from(sha256(String(b))));
}

const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, 32, SCRYPT);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}
export async function checkPassword(password, stored) {
  const [salt, key] = stored.split(':');
  const got = await scrypt(String(password).normalize('NFKC'), Buffer.from(salt, 'hex'), 32, SCRYPT);
  return crypto.timingSafeEqual(got, Buffer.from(key, 'hex'));
}

const aesKey = crypto.createHash('sha256').update('google-token:' + APP_SECRET).digest();
export function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function decrypt(packed) {
  const b = Buffer.from(packed, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', aesKey, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

export function text(value, { field, label, min = 0, max = 200 }) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (s.length < min) throw new HttpError(400, min <= 1 ? `Enter ${label}.` : `${label[0].toUpperCase() + label.slice(1)} needs at least ${min} characters.`, field);
  if (s.length > max) throw new HttpError(400, `Keep ${label} under ${max} characters.`, field);
  return s;
}
export function oneOf(value, allowed, message, field) {
  if (!allowed.includes(value)) throw new HttpError(400, message, field);
  return value;
}
// Checked against both JavaScript and the database, because reminders use both.
export async function validTimezone(tz) {
  try {
    if (typeof tz !== 'string' || !/^[A-Za-z0-9_+\-/]{1,60}$/.test(tz)) throw 0;
    new Intl.DateTimeFormat('en', { timeZone: tz });
    await query('SELECT now() AT TIME ZONE $1 AS t', [tz]);
    return tz;
  } catch { throw new HttpError(400, 'Choose a time zone from the list.', 'timezone'); }
}
