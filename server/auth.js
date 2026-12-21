import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { APP_URL, isProd, MIN_AGE, googleEnabled } from './config.js';
import { query, one } from './db.js';
import { HttpError, wrap, randomToken, sha256, hashPassword, checkPassword, text, oneOf, validTimezone } from './util.js';
import { sendMail } from './mail.js';
import { disconnectGoogle } from './google.js';

const COOKIE = 'daydial_session';
const DAYS = 30;
export const auth = express.Router();

const limiter = (limit, minutes) => rateLimit({
  windowMs: minutes * 60000, limit, standardHeaders: true, legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  handler: (_req, res) => res.status(429).json({ error: `Too many attempts. Try again in ${minutes} minutes.` }),
});
const signInLimit = limiter(20, 15), signUpLimit = limiter(10, 60), mailLimit = limiter(5, 60);

const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: isProd, path: '/' };
export const readCookie = (req, name) => {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
};
async function startSession(res, userId) {
  const token = randomToken();
  await query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2, now() + make_interval(days => $3))`, [sha256(token), userId, DAYS]);
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: DAYS * 86400000 });
}

export const loadUser = wrap(async (req, _res, next) => {
  const token = readCookie(req, COOKIE);
  if (token) req.user = await one(`SELECT u.*, u.date_of_birth::text AS dob FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at > now()`, [sha256(token)]);
  next();
});
export const requireUser = (req, _res, next) => next(req.user ? undefined : new HttpError(401, 'Sign in to continue.'));

async function emailToken(userId, purpose, hours) {
  const token = randomToken();
  await query('DELETE FROM email_tokens WHERE user_id=$1 AND purpose=$2', [userId, purpose]);
  await query(`INSERT INTO email_tokens VALUES ($1,$2,$3, now() + make_interval(hours => $4))`, [sha256(token), userId, purpose, hours]);
  return token;
}
const useToken = (token, purpose) => one(`DELETE FROM email_tokens WHERE token_hash=$1 AND purpose=$2 AND expires_at > now() RETURNING user_id`, [sha256(String(token || '')), purpose]);

async function sendVerification(user) {
  const token = await emailToken(user.id, 'verify', 48);
  await sendMail({ to: user.email, subject: 'Confirm your email for Daydial', intro: `Hi ${user.full_name}, confirm this address so Daydial can email your task reminders. The link works for 48 hours.`, button: { label: 'Confirm email', url: `${APP_URL}/api/auth/verify?token=${token}` } });
}
const background = (p) => p.catch((e) => console.error('Email failed:', e.message));

const username = (v) => {
  const s = text(v, { field: 'username', label: 'username', min: 3, max: 24 }).toLowerCase();
  if (!/^[a-z0-9_.]+$/.test(s)) throw new HttpError(400, 'Use only letters, numbers, dots and underscores.', 'username');
  return s;
};
const emailAddress = (v) => {
  const s = text(v, { field: 'email', label: 'your email', min: 1, max: 200 }).toLowerCase();
  if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(s)) throw new HttpError(400, 'Enter a full email address, like name@example.com.', 'email');
  return s;
};
const password = (v, field = 'password') => {
  if (typeof v !== 'string' || v.length < 8) throw new HttpError(400, 'Use at least 8 characters.', field);
  if (v.length > 200) throw new HttpError(400, 'Use fewer than 200 characters.', field);
  return v;
};
const birthDate = (v) => {
  const d = new Date(`${v}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '') || isNaN(d) || d.toISOString().slice(0, 10) !== v || d.getUTCFullYear() < 1900 || d > new Date()) throw new HttpError(400, 'Enter a real date of birth.', 'dateOfBirth');
  const limit = new Date(); limit.setUTCFullYear(limit.getUTCFullYear() - MIN_AGE);
  if (d > limit) throw new HttpError(400, `You need to be at least ${MIN_AGE} to have an account.`, 'dateOfBirth');
  return v;
};
const profileFields = async (b) => ({
  fullName: text(b.fullName, { field: 'fullName', label: 'your full name', min: 1, max: 100 }),
  username: username(b.username),
  dob: birthDate(b.dateOfBirth),
  occupation: text(b.occupation, { field: 'occupation', label: 'your occupation', min: 1, max: 100 }),
  city: text(b.city, { field: 'city', label: 'your city', min: 1, max: 100 }),
  timezone: await validTimezone(b.timezone),
});
const taken = (e) => {
  if (e.code !== '23505') throw e;
  const field = /username/.test(`${e.constraint} ${e.message} ${e.detail}`) ? 'username' : 'email';
  throw new HttpError(409, field === 'email' ? 'An account already uses this email. Sign in instead.' : 'That username is taken. Try another.', field);
};

export async function publicUser(u) {
  const g = await one('SELECT needs_reconnect FROM google_accounts WHERE user_id=$1', [u.id]);
  return {
    fullName: u.full_name, username: u.username, email: u.email, dateOfBirth: u.dob, occupation: u.occupation, city: u.city, timezone: u.timezone,
    emailVerified: u.email_verified, emailReminders: u.email_reminders, pushReminders: u.push_reminders, remindBefore: u.remind_before_min, overdueEvery: u.overdue_every_min,
    google: { available: googleEnabled, connected: Boolean(g), needsReconnect: Boolean(g?.needs_reconnect) },
  };
}
const fresh = (id) => one('SELECT *, date_of_birth::text AS dob FROM users WHERE id=$1', [id]);

auth.post('/auth/signup', signUpLimit, wrap(async (req, res) => {
  const p = await profileFields(req.body), mail = emailAddress(req.body.email), pass = password(req.body.password);
  const row = await one(`INSERT INTO users (full_name, username, email, password_hash, date_of_birth, occupation, city, timezone)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [p.fullName, p.username, mail, await hashPassword(pass), p.dob, p.occupation, p.city, p.timezone]).catch(taken);
  const user = await fresh(row.id);
  background(sendVerification(user));
  await startSession(res, user.id);
  res.status(201).json({ user: await publicUser(user) });
}));

const decoy = hashPassword('not-a-real-password');
auth.post('/auth/login', signInLimit, wrap(async (req, res) => {
  const who = String(req.body.login || '').trim().toLowerCase();
  const user = await one('SELECT *, date_of_birth::text AS dob FROM users WHERE email=$1 OR username=$1', [who]);
  const ok = await checkPassword(String(req.body.password || '').slice(0, 200), user?.password_hash || await decoy);
  if (!user || !ok) throw new HttpError(401, 'That email or username and password do not match.');
  await startSession(res, user.id);
  res.json({ user: await publicUser(user) });
}));

auth.post('/auth/logout', wrap(async (req, res) => {
  const token = readCookie(req, COOKIE);
  if (token) await query('DELETE FROM sessions WHERE token_hash=$1', [sha256(token)]);
  if (req.user && typeof req.body.endpoint === 'string') await query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2', [req.body.endpoint, req.user.id]);
  res.clearCookie(COOKIE, cookieOptions).json({ ok: true });
}));

auth.post('/auth/forgot', mailLimit, wrap(async (req, res) => {
  const user = await one('SELECT * FROM users WHERE email=$1', [emailAddress(req.body.email)]);
  if (user) background((async () => {
    const token = await emailToken(user.id, 'reset', 1);
    await sendMail({ to: user.email, subject: 'Reset your Daydial password', intro: 'Use this link within one hour to choose a new password. If you did not ask for it, ignore this email.', button: { label: 'Choose a new password', url: `${APP_URL}/#/reset/${token}` } });
  })());
  res.json({ ok: true });
}));

auth.post('/auth/reset', signInLimit, wrap(async (req, res) => {
  const pass = password(req.body.password);
  const row = await useToken(req.body.token, 'reset');
  if (!row) throw new HttpError(400, 'This reset link has expired or was already used. Ask for a new one.');
  // Opening the link also proves that the address belongs to this person.
  await query('UPDATE users SET password_hash=$1, email_verified=TRUE WHERE id=$2', [await hashPassword(pass), row.user_id]);
  await query('DELETE FROM sessions WHERE user_id=$1', [row.user_id]);
  await startSession(res, row.user_id);
  res.json({ user: await publicUser(await fresh(row.user_id)) });
}));

auth.get('/auth/verify', wrap(async (req, res) => {
  const row = await useToken(req.query.token, 'verify');
  if (row) await query('UPDATE users SET email_verified=TRUE WHERE id=$1', [row.user_id]);
  res.redirect(row ? '/?email=confirmed' : '/?email=expired');
}));
auth.post('/auth/resend', requireUser, mailLimit, wrap(async (req, res) => {
  if (!req.user.email_verified) await sendVerification(req.user).catch(() => { throw new HttpError(502, 'The email could not be sent. Try again in a few minutes.'); });
  res.json({ ok: true });
}));

auth.get('/me', wrap(async (req, res) => res.json({ user: req.user ? await publicUser(req.user) : null })));

auth.patch('/me', requireUser, wrap(async (req, res) => {
  const p = await profileFields(req.body);
  await query('UPDATE users SET full_name=$1, username=$2, date_of_birth=$3, occupation=$4, city=$5, timezone=$6 WHERE id=$7', [p.fullName, p.username, p.dob, p.occupation, p.city, p.timezone, req.user.id]).catch(taken);
  res.json({ user: await publicUser(await fresh(req.user.id)) });
}));
auth.patch('/me/reminders', requireUser, wrap(async (req, res) => {
  const b = req.body;
  await query('UPDATE users SET email_reminders=$1, push_reminders=$2, remind_before_min=$3, overdue_every_min=$4 WHERE id=$5', [
    b.emailReminders === true, b.pushReminders === true,
    oneOf(b.remindBefore, [0, 10, 30, 60, 1440], 'Choose a reminder time from the list.', 'remindBefore'),
    oneOf(b.overdueEvery, [60, 180, 720, 1440], 'Choose a repeat time from the list.', 'overdueEvery'), req.user.id]);
  res.json({ user: await publicUser(await fresh(req.user.id)) });
}));
auth.post('/me/password', requireUser, signInLimit, wrap(async (req, res) => {
  if (!await checkPassword(req.body.current || '', req.user.password_hash)) throw new HttpError(400, 'Your current password is not right.', 'current');
  await query('UPDATE users SET password_hash=$1 WHERE id=$2', [await hashPassword(password(req.body.password)), req.user.id]);
  await query('DELETE FROM sessions WHERE user_id=$1', [req.user.id]);
  await startSession(res, req.user.id);
  res.json({ ok: true });
}));
auth.delete('/me', requireUser, signInLimit, wrap(async (req, res) => {
  if (!await checkPassword(req.body.password || '', req.user.password_hash)) throw new HttpError(400, 'That password is not right.', 'password');
  await disconnectGoogle(req.user.id).catch(() => {});
  await query('DELETE FROM users WHERE id=$1', [req.user.id]);
  res.clearCookie(COOKIE, cookieOptions).json({ ok: true });
}));
