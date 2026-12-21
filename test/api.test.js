process.env.NODE_ENV = 'test';
// Runs in memory. Set TEST_DATABASE_URL to an EMPTY Postgres database to test there instead.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || '';
process.env.CRON_SECRET = 'cron';
process.env.GOOGLE_CLIENT_ID = 'id';
process.env.GOOGLE_CLIENT_SECRET = 'secret';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

const { initDb, closeDb, query, one } = await import('../server/db.js');
const { initPush, sender } = await import('../server/push.js');
const { createApp } = await import('../server/app.js');
const { tick } = await import('../server/scheduler.js');
const { outbox } = await import('../server/mail.js');
const { syncUser } = await import('../server/google.js');
const { encrypt } = await import('../server/util.js');
const webpush = await import('web-push');

let server, base;
before(async () => {
  await initDb({ memory: !process.env.TEST_DATABASE_URL }); await initPush();
  server = createApp().listen(0); base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); server.close(); await closeDb(); });

function client() {
  let cookie = '';
  return async (method, path, body, headers = { 'x-daydial': '1' }) => {
    const r = await fetch(base + '/api' + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', cookie, ...headers }, body: body && JSON.stringify(body) });
    const set = r.headers.getSetCookie().find((c) => c.startsWith('daydial_session')); if (set) cookie = set.split(';')[0];
    return { status: r.status, location: r.headers.get('location'), ...(await r.json().catch(() => ({}))) };
  };
}
const person = (n, extra) => ({ fullName: 'Test ' + n, username: 'user' + n, email: `u${n}@example.com`, password: 'password1', dateOfBirth: '1999-02-03', occupation: 'Student', city: 'Lahore', timezone: 'Asia/Karachi', ...extra });
const inMin = (m) => new Date(Date.now() + m * 60000).toISOString();
const task = (extra) => ({ title: 'Read chapter 4', notes: '', category: 'homework', dueAt: inMin(600), ...extra });

test('sign-up checks details and keeps usernames and emails unique', async () => {
  const c = client();
  assert.equal((await c('POST', '/auth/signup', person(1, { dateOfBirth: '1999-02-31' }))).field, 'dateOfBirth');
  assert.equal((await c('POST', '/auth/signup', person(1, { dateOfBirth: '2024-01-01' }))).field, 'dateOfBirth');
  assert.equal((await c('POST', '/auth/signup', person(1, { timezone: 'Mars/Base' }))).field, 'timezone');
  assert.equal((await c('POST', '/auth/signup', person(1, { occupation: '' }))).field, 'occupation');
  const ok = await c('POST', '/auth/signup', person(1));
  assert.equal(ok.status, 201); assert.equal(ok.user.dateOfBirth, '1999-02-03'); assert.equal(ok.user.password_hash, undefined);
  assert.equal((await client()('POST', '/auth/signup', person(1, { email: 'x@example.com' }))).field, 'username');
  assert.equal((await client()('POST', '/auth/signup', person(1, { username: 'other' }))).field, 'email');
  assert.notEqual((await one('SELECT password_hash FROM users')).password_hash, 'password1');
});

test('sign in, sign out, and password reset', async () => {
  const c = client();
  assert.equal((await c('POST', '/auth/login', { login: 'user1', password: 'wrong' })).status, 401);
  assert.equal((await c('GET', '/tasks')).status, 401);
  assert.equal((await c('POST', '/auth/login', { login: 'U1@example.com', password: 'password1' })).status, 200);
  assert.equal((await c('GET', '/tasks')).status, 200);
  await client()('POST', '/auth/forgot', { email: 'u1@example.com' });
  await new Promise((r) => setTimeout(r, 50));
  const token = outbox.findLast((m) => m.subject.startsWith('Reset')).plain.match(/reset\/(\S+)/)[1];
  const r = client();
  assert.equal((await r('POST', '/auth/reset', { token, password: 'newpassword' })).status, 200);
  assert.equal((await r('POST', '/auth/reset', { token, password: 'newpassword' })).status, 400);
  assert.equal((await c('GET', '/tasks')).status, 401, 'old sessions end');
  await r('POST', '/auth/logout', {});
  assert.equal((await r('GET', '/me')).user, null);
});

test('changes need the app header, and people only reach their own tasks', async () => {
  const a = client(), b = client();
  await a('POST', '/auth/signup', person(2)); await b('POST', '/auth/signup', person(3));
  assert.equal((await a('POST', '/tasks', task(), {})).status, 403);
  const { task: t } = await a('POST', '/tasks', task());
  assert.equal((await b('GET', '/tasks')).tasks.length, 0);
  for (const [m, p] of [['PUT', ''], ['DELETE', ''], ['POST', '/done'], ['POST', '/start']]) assert.equal((await b(m, `/tasks/${t.id}${p}`, task())).status, 404);
  assert.equal((await a('POST', '/tasks', task({ category: 'nope' }))).field, 'category');
  assert.equal((await a('POST', '/tasks', task({ timeLimit: 0 }))).field, 'timeLimit');
  assert.ok((await a('POST', `/tasks/${t.id}/done`)).task.completedAt);
  assert.equal((await a('POST', `/tasks/${t.id}/reopen`)).task.completedAt, null);
  assert.equal((await a('DELETE', `/tasks/${t.id}`)).status, 200);
});

test('reminders: due soon, overdue repeats, time limit, once each', async () => {
  const c = client(); await c('POST', '/auth/signup', person(4));
  const verify = outbox.findLast((m) => m.to === 'u4@example.com').plain.match(/verify\?token=(\S+)/)[1];
  const mails = () => outbox.filter((m) => m.to === 'u4@example.com' && !m.subject.startsWith('Confirm'));
  const { task: soon } = await c('POST', '/tasks', task({ title: 'Soon', dueAt: inMin(20) }));
  await tick(); assert.equal(mails().length, 0, 'nothing is emailed before the address is confirmed');
  assert.equal((await c('GET', `/auth/verify?token=${verify}`)).location, '/?email=confirmed');

  await c('PUT', `/tasks/${soon.id}`, task({ title: 'Soon', dueAt: inMin(25) }));
  await Promise.all([tick(), tick()]); await tick();
  assert.deepEqual(mails().map((m) => m.subject), ['Due soon: Soon']);
  await c('POST', '/tasks', task({ title: 'Quiet', dueAt: inMin(5), remindBefore: 0 }));
  await tick(); assert.equal(mails().length, 1);

  const { task: late } = await c('POST', '/tasks', task({ title: 'Late', dueAt: inMin(-5) }));
  await tick(); await tick(); assert.equal(mails().at(-1).subject, 'Not done yet: Late'); assert.equal(mails().length, 2);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', hour: 'numeric', hour12: false }).format());
  const daytime = hour >= 8 && hour < 22;
  await query(`UPDATE tasks SET last_overdue_at = now() - interval '4 hours' WHERE id=$1`, [late.id]);
  await tick(); assert.equal(mails().length, daytime ? 3 : 2);
  await query(`UPDATE tasks SET last_overdue_at = now() - interval '4 hours', overdue_count=5 WHERE id=$1`, [late.id]);
  const n = mails().length; await tick(); assert.equal(mails().length, n, 'stops after five');
  await c('POST', `/tasks/${late.id}/done`);

  const { task: timed } = await c('POST', '/tasks', task({ title: 'Timed', timeLimit: 25 }));
  await c('POST', `/tasks/${timed.id}/start`); await tick(); assert.equal(mails().length, n);
  await query(`UPDATE tasks SET started_at = now() - interval '26 minutes' WHERE id=$1`, [timed.id]);
  await tick(); await tick(); assert.equal(mails().at(-1).subject, 'Time is up: Timed'); assert.equal(mails().length, n + 1);
  const cron = await fetch(base + '/api/cron/tick', { method: 'POST' }); assert.equal(cron.status, 403);
  assert.equal((await fetch(base + '/api/cron/tick', { method: 'POST', headers: { authorization: 'Bearer cron' } })).status, 200);
});

test('browser notifications reach saved devices and drop dead ones', async () => {
  const c = client(); await c('POST', '/auth/signup', person(5));
  const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://evil.com/fcm.googleapis.com', 'x']) assert.equal((await c('POST', '/push', { endpoint, keys })).status, 400);
  assert.equal((await c('POST', '/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys })).status, 200);
  const details = webpush.generateRequestDetails({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys }, 'hello'); assert.ok(details.body.length);
  const real = sender.send, sent = [];
  sender.send = async (s, body) => { sent.push(JSON.parse(body)); };
  const { task: t } = await c('POST', '/tasks', task({ title: 'Gym', category: 'physical', dueAt: inMin(-1) })); await tick();
  assert.equal(sent.length, 1); assert.equal(sent[0].title, 'Not done yet: Gym'); assert.equal(sent[0].taskId, t.id);
  sender.send = async () => { throw Object.assign(new Error(), { statusCode: 410 }); };
  assert.equal((await c('POST', '/push/test')).status, 502);
  assert.equal((await query(`SELECT * FROM push_subscriptions WHERE endpoint LIKE '%abc'`)).length, 0);
  sender.send = real;
});

test('Google sync creates, updates, retries and deletes one event per task', async () => {
  const c = client(); await c('POST', '/auth/signup', person(6));
  const { id } = await one(`SELECT id FROM users WHERE username='user6'`);
  await query('INSERT INTO google_accounts (user_id, refresh_token) VALUES ($1,$2)', [id, encrypt('refresh')]);
  const events = new Map(), real = globalThis.fetch; let fail = false;
  const reply = (status, data) => new Response(status === 204 ? null : JSON.stringify(data || {}), { status });
  globalThis.fetch = async (url, o = {}) => {
    url = String(url); if (url.startsWith(base)) return real(url, o);
    if (url.includes('oauth2.googleapis.com')) { assert.equal(o.body.get('refresh_token') ?? 'refresh', 'refresh'); return reply(200, { access_token: 'a', expires_in: 3600 }); }
    if (fail) return reply(500);
    const eid = url.split('/events/')[1];
    if (o.method === 'POST') { const b = JSON.parse(o.body); assert.match(b.id, /^[a-v0-9]{5,1024}$/); if (events.has(b.id)) return reply(409); events.set(b.id, b); return reply(200, b); }
    if (o.method === 'PUT') { if (!events.has(eid)) return reply(404); events.set(eid, JSON.parse(o.body)); return reply(200); }
    if (o.method === 'DELETE') { events.delete(eid); return reply(204); }
    return reply(200, { items: [{ summary: 'Dentist', start: { dateTime: inMin(60) }, end: { dateTime: inMin(90) }, htmlLink: 'https://www.google.com/calendar/event?eid=1' }, ...[...events.values()]] });
  };
  try {
    const { task: t } = await c('POST', '/tasks', task({ title: 'Sync me', timeLimit: 45 })); await syncUser(id);
    assert.equal(events.size, 1); const e = [...events.values()][0];
    assert.equal(new Date(e.end.dateTime) - new Date(e.start.dateTime), 45 * 60000);
    fail = true; await c('POST', `/tasks/${t.id}/done`); await syncUser(id);
    fail = false; await syncUser(id);
    assert.deepEqual([...events.values()].map((x) => x.summary), ['Done: Sync me']);
    const list = await c('GET', `/google/events?from=${inMin(-1440)}&to=${inMin(1440)}`); assert.deepEqual(list.events.map((x) => x.title), ['Dentist']);
    await c('DELETE', `/tasks/${t.id}`); await syncUser(id); assert.equal(events.size, 0);
    const start = await c('GET', '/google/connect'); assert.match(start.location, /^https:\/\/accounts\.google\.com/);
    assert.match((await c('GET', '/google/callback?code=x&state=bad')).location, /google=failed/);
    assert.equal((await c('DELETE', '/me', { password: 'password1' })).status, 200);
    assert.equal(await one('SELECT 1 FROM users WHERE id=$1', [id]), undefined);
  } finally { globalThis.fetch = real; }
});
