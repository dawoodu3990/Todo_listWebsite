import * as webpush from 'web-push';
import { APP_URL } from './config.js';
import { query, one } from './db.js';
import { HttpError } from './util.js';

export const sender = { send: webpush.sendNotification }; // replaced in the tests
let publicKey;
export async function initPush() {
  let row = await one(`SELECT value FROM app_config WHERE key='vapid'`);
  if (!row) {
    await query(`INSERT INTO app_config (key, value) VALUES ('vapid', $1) ON CONFLICT DO NOTHING`, [JSON.stringify(webpush.generateVAPIDKeys())]);
    row = await one(`SELECT value FROM app_config WHERE key='vapid'`);
  }
  const keys = JSON.parse(row.value);
  publicKey = keys.publicKey;
  const subject = process.env.VAPID_CONTACT || (APP_URL.startsWith('https://') ? APP_URL : 'mailto:admin@example.com');
  webpush.setVapidDetails(subject, keys.publicKey, keys.privateKey);
}
export const getPublicKey = () => publicKey;

// Endpoints come from the browser, so only accept the real push services.
const HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/];
export async function saveSubscription(userId, sub) {
  let url;
  try { url = new URL(sub?.endpoint); } catch { throw new HttpError(400, 'This browser sent an unusable notification address.'); }
  if (url.protocol !== 'https:' || url.port || !HOSTS.some((h) => h.test(url.hostname))) throw new HttpError(400, 'This browser uses a notification service Daydial does not support.');
  const { p256dh, auth } = sub.keys || {};
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100) throw new HttpError(400, 'This browser sent incomplete notification keys.');
  await query(`INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth) VALUES ($1,$2,$3,$4)
    ON CONFLICT (endpoint) DO UPDATE SET user_id=$2, p256dh=$3, auth=$4`, [url.href, userId, p256dh, auth]);
}

export async function pushToUser(userId, payload) {
  const subs = await query('SELECT * FROM push_subscriptions WHERE user_id=$1', [userId]);
  const results = await Promise.all(subs.map(async (s) => {
    try {
      await sender.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 3600, urgency: 'high', timeout: 10000 });
      return true;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await query('DELETE FROM push_subscriptions WHERE endpoint=$1', [s.endpoint]);
      else console.error('Browser notification failed:', e.statusCode || e.message);
      return false;
    }
  }));
  return results.filter(Boolean).length;
}
