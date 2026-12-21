import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { ROOT, isProd, CRON_SECRET } from './config.js';
import { query } from './db.js';
import { HttpError, wrap, safeEqual } from './util.js';
import { auth, loadUser, requireUser } from './auth.js';
import { tasks } from './tasks.js';
import { google } from './google.js';
import { getPublicKey, saveSubscription, pushToUser } from './push.js';
import { tick } from './scheduler.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', isProd ? Number(process.env.TRUST_PROXY || 1) : false);
  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"],
      fontSrc: ["'self'"], objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"], workerSrc: ["'self'"], manifestSrc: ["'self'"],
    } },
    strictTransportSecurity: isProd,
    referrerPolicy: { policy: 'no-referrer' },
  }));
  app.get('/healthz', wrap(async (_req, res) => { await query('SELECT 1'); res.send('ok'); }));
  app.use(express.static(path.join(ROOT, 'public'), { maxAge: 0 }));

  const api = express.Router();
  api.use((_req, res, next) => { res.set('cache-control', 'no-store'); next(); });
  // Lets an outside timer trigger reminders on hosts that put idle apps to sleep.
  api.post('/cron/tick', wrap(async (req, res) => {
    if (!CRON_SECRET || !safeEqual(req.headers.authorization || '', `Bearer ${CRON_SECRET}`)) throw new HttpError(403, 'Not allowed.');
    res.json(await tick());
  }));
  // Other sites cannot add this header, so they cannot make changes as a signed-in person.
  api.use((req, _res, next) => next(req.method !== 'GET' && req.headers['x-daydial'] !== '1' ? new HttpError(403, 'Not allowed.') : undefined));
  api.use(express.json({ limit: '50kb' }));
  api.use((req, _res, next) => { req.body = req.body && typeof req.body === 'object' ? req.body : {}; next(); });
  api.use(loadUser, auth, requireUser, tasks, google);
  api.get('/push/key', (_req, res) => res.json({ key: getPublicKey() }));
  api.post('/push', wrap(async (req, res) => { await saveSubscription(req.user.id, req.body); res.json({ ok: true }); }));
  api.delete('/push', wrap(async (req, res) => { await query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2', [String(req.body.endpoint), req.user.id]); res.json({ ok: true }); }));
  api.post('/push/test', wrap(async (req, res) => {
    const sent = await pushToUser(req.user.id, { title: 'Notifications are on', body: 'Daydial will remind you here.', tag: 'test' });
    if (!sent) throw new HttpError(502, 'No notification went out. Turn notifications off and on again on this device.');
    res.json({ sent });
  }));
  api.use((_req, _res, next) => next(new HttpError(404, 'Not found.')));
  app.use('/api', api);
  app.use((_req, res) => res.redirect('/'));
  app.use((err, req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500 && !(err instanceof HttpError)) console.error(err);
    res.status(status).json({ error: err instanceof HttpError ? err.message : status < 500 ? 'That request could not be read.' : 'Something broke on the server. Try again in a moment.', field: err.field });
  });
  return app;
}
