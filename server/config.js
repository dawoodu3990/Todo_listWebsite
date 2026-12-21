import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
export const isProd = env.NODE_ENV === 'production';
export const DATA_DIR = path.resolve(ROOT, env.DATA_DIR || 'data');
export const PORT = Number(env.PORT || 3000);
export const APP_URL = (env.APP_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
export const DATABASE_URL = env.DATABASE_URL || '';
export const SMTP_URL = env.SMTP_URL || '';
export const MAIL_FROM = env.MAIL_FROM || 'Daydial <no-reply@localhost>';
export const GOOGLE_CLIENT_ID = env.GOOGLE_CLIENT_ID || '';
export const GOOGLE_CLIENT_SECRET = env.GOOGLE_CLIENT_SECRET || '';
export const CRON_SECRET = env.CRON_SECRET || '';
export const MIN_AGE = Number(env.MIN_AGE || 13);
export const googleEnabled = Boolean(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET);

// APP_SECRET encrypts Google tokens. On a laptop one is created for you.
function loadSecret() {
  if (env.APP_SECRET) return env.APP_SECRET;
  if (isProd) throw new Error('Set APP_SECRET to a long random value before running in production.');
  const file = path.join(DATA_DIR, 'app-secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const value = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, value, { mode: 0o600 });
  return value;
}
export const APP_SECRET = loadSecret();

if (isProd) {
  if (!DATABASE_URL) throw new Error('Set DATABASE_URL to your Postgres database before running in production.');
  if (!env.APP_URL && !env.RENDER_EXTERNAL_URL) throw new Error('Set APP_URL to the public address of the site, for example https://tasks.example.com');
  if (!SMTP_URL) console.warn('SMTP_URL is not set, so no email will be sent.');
}
