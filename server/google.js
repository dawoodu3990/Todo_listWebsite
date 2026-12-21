import crypto from 'node:crypto';
import express from 'express';
import { APP_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, googleEnabled, isProd } from './config.js';
import { query, one } from './db.js';
import { HttpError, wrap, encrypt, decrypt, randomToken, safeEqual } from './util.js';
import { readCookie } from './auth.js';

export const google = express.Router();
const REDIRECT = `${APP_URL}/api/google/callback`;
const SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const accessTokens = new Map(); // userId -> { token, expires }

const call = (url, options = {}) => fetch(url, { ...options, signal: AbortSignal.timeout(15000) });

google.get('/google/connect', (req, res) => {
  if (!googleEnabled) throw new HttpError(404, 'Google Calendar is not set up on this site yet.');
  const state = randomToken();
  res.cookie('daydial_google', state, { httpOnly: true, sameSite: 'lax', secure: isProd, path: '/api/google', maxAge: 600000 });
  res.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, redirect_uri: REDIRECT, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent', state,
  }));
});

google.get('/google/callback', wrap(async (req, res) => {
  const expected = readCookie(req, 'daydial_google');
  res.clearCookie('daydial_google', { path: '/api/google' });
  const back = (result) => res.redirect(`/?google=${result}#/settings`);
  if (!expected || !safeEqual(req.query.state, expected) || typeof req.query.code !== 'string') return back('failed');
  const r = await call('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
    code: req.query.code, client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET, redirect_uri: REDIRECT, grant_type: 'authorization_code',
  }) });
  const token = await r.json().catch(() => ({}));
  // People can untick the calendar permission on Google's page.
  if (!r.ok || !token.refresh_token || !String(token.scope).includes('calendar.events')) return back('failed');
  await query(`INSERT INTO google_accounts (user_id, refresh_token) VALUES ($1,$2)
    ON CONFLICT (user_id) DO UPDATE SET refresh_token=$2, needs_reconnect=FALSE`, [req.user.id, encrypt(token.refresh_token)]);
  accessTokens.delete(req.user.id);
  // Only open tasks go to Google on a first connection, not the whole history.
  await query('UPDATE tasks SET google_dirty = (completed_at IS NULL) WHERE user_id=$1', [req.user.id]);
  syncSoon(req.user.id);
  back('connected');
}));

export async function disconnectGoogle(userId) {
  const row = await one('DELETE FROM google_accounts WHERE user_id=$1 RETURNING refresh_token', [userId]);
  accessTokens.delete(userId);
  await query('DELETE FROM google_deletes WHERE user_id=$1', [userId]);
  if (row) await call('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: decrypt(row.refresh_token) }) });
}
google.delete('/google', wrap(async (req, res) => {
  await disconnectGoogle(req.user.id).catch((e) => console.error('Google revoke failed:', e.message));
  res.json({ ok: true });
}));

async function accessToken(userId) {
  const cached = accessTokens.get(userId);
  if (cached && cached.expires > Date.now()) return cached.token;
  const row = await one('SELECT * FROM google_accounts WHERE user_id=$1 AND NOT needs_reconnect', [userId]);
  if (!row) return null;
  const r = await call('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET, refresh_token: decrypt(row.refresh_token), grant_type: 'refresh_token',
  }) });
  const data = await r.json().catch(() => ({}));
  if (data.error === 'invalid_grant') { await query('UPDATE google_accounts SET needs_reconnect=TRUE WHERE user_id=$1', [userId]); return null; }
  if (!r.ok) throw new Error(`token refresh ${r.status}`);
  accessTokens.set(userId, { token: data.access_token, expires: Date.now() + (data.expires_in - 120) * 1000 });
  return data.access_token;
}
async function api(token, url, method = 'GET', body) {
  const r = await call(url, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, ok: r.ok, data: r.status === 204 ? null : await r.json().catch(() => null) };
}

function eventFor(t) {
  const end = t.due_at, start = new Date(end.getTime() - (t.time_limit_min || 30) * 60000);
  return {
    summary: (t.completed_at ? 'Done: ' : '') + t.title, description: t.notes, status: 'confirmed', transparency: t.completed_at ? 'transparent' : 'opaque',
    start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() },
    reminders: { useDefault: false }, // Daydial already sends the reminders
    extendedProperties: { private: { daydial: String(t.id) } },
  };
}

const running = new Map(), waitUntil = new Map();
async function sync(userId) {
  const token = await accessToken(userId);
  if (!token) return;
  for (const d of await query('SELECT event_id FROM google_deletes WHERE user_id=$1 LIMIT 50', [userId])) {
    const r = await api(token, `${EVENTS}/${d.event_id}`, 'DELETE');
    if (!r.ok && r.status !== 404 && r.status !== 410) throw new Error(`delete ${r.status}`);
    await query('DELETE FROM google_deletes WHERE event_id=$1', [d.event_id]);
  }
  for (const t of await query('SELECT * FROM tasks WHERE user_id=$1 AND google_dirty ORDER BY due_at LIMIT 100', [userId])) {
    // The id is chosen and saved first, so a retry can never create a second event.
    const isNew = !t.google_event_id, eventId = t.google_event_id || 't' + crypto.randomBytes(16).toString('hex');
    if (isNew) await query('UPDATE tasks SET google_event_id=$1 WHERE id=$2', [eventId, t.id]);
    const body = eventFor(t);
    let r = isNew ? { status: 404 } : await api(token, `${EVENTS}/${eventId}`, 'PUT', body);
    if (r.status === 404) r = await api(token, EVENTS, 'POST', { id: eventId, ...body });
    if (!r.ok) throw new Error(`save ${r.status}`);
    await query('UPDATE tasks SET google_dirty=FALSE WHERE id=$1 AND version=$2', [t.id, t.version]);
  }
}
export function syncUser(userId) {
  if (!googleEnabled) return Promise.resolve();
  const next = (running.get(userId) || Promise.resolve()).then(() => sync(userId)).then(() => waitUntil.delete(userId)).catch((e) => {
    waitUntil.set(userId, Date.now() + 5 * 60000);
    console.error('Google sync will retry in 5 minutes:', e.message);
  }).finally(() => { if (running.get(userId) === next) running.delete(userId); });
  running.set(userId, next);
  return next;
}
export const syncSoon = (userId) => { syncUser(userId); };

// Called by the scheduler, to retry anything that did not reach Google.
export async function syncPending() {
  if (!googleEnabled) return;
  const users = await query(`SELECT g.user_id FROM google_accounts g WHERE NOT needs_reconnect AND (
    EXISTS (SELECT 1 FROM tasks t WHERE t.user_id=g.user_id AND t.google_dirty) OR EXISTS (SELECT 1 FROM google_deletes d WHERE d.user_id=g.user_id)) LIMIT 50`);
  for (const { user_id } of users) if (!running.has(user_id) && (waitUntil.get(user_id) || 0) < Date.now()) await syncUser(user_id);
}

google.get('/google/events', wrap(async (req, res) => {
  const from = new Date(req.query.from), to = new Date(req.query.to);
  if (isNaN(from) || isNaN(to) || to < from || to - from > 62 * 86400000) throw new HttpError(400, 'Choose a shorter date range.');
  if (!googleEnabled) return res.json({ events: [] });
  const token = await accessToken(req.user.id);
  if (!token) return res.json({ events: [] });
  const r = await api(token, `${EVENTS}?` + new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '500' }));
  if (!r.ok) throw new HttpError(502, 'Google Calendar did not answer. Your tasks are still here.');
  // Tasks that Daydial put there are already on the calendar.
  res.json({ events: (r.data.items || []).filter((e) => !e.extendedProperties?.private?.daydial && e.start).map((e) => ({
    title: e.summary || 'Busy', allDay: Boolean(e.start.date), start: e.start.dateTime || e.start.date, end: e.end?.dateTime || e.end?.date,
    link: /^https:\/\/([a-z]+\.)*google\.com\//.test(e.htmlLink || '') ? e.htmlLink : null,
  })) });
}));
