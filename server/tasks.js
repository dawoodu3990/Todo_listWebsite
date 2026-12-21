import express from 'express';
import { query, one } from './db.js';
import { HttpError, wrap, text, oneOf } from './util.js';
import { syncSoon } from './google.js';

export const CATEGORIES = {
  homework: { label: 'Homework', color: '#6ea8ff' },
  personal: { label: 'Personal', color: '#ff7ac6' },
  work: { label: 'Work', color: '#ffc247' },
  physical: { label: 'Physical', color: '#4fe08b' },
  family: { label: 'Family time', color: '#ff7a59' },
};
export const tasks = express.Router();

const shape = (t) => ({
  id: t.id, title: t.title, notes: t.notes, category: t.category, dueAt: t.due_at, timeLimit: t.time_limit_min,
  startedAt: t.started_at, completedAt: t.completed_at, remindBefore: t.remind_before_min, createdAt: t.created_at,
});
const id = (req) => {
  if (!/^\d{1,9}$/.test(req.params.id)) throw new HttpError(404, 'That task no longer exists.');
  return Number(req.params.id);
};
const own = async (req) => {
  const t = await one('SELECT * FROM tasks WHERE id=$1 AND user_id=$2', [id(req), req.user.id]);
  if (!t) throw new HttpError(404, 'That task no longer exists.');
  return t;
};
function parse(b) {
  const due = new Date(typeof b.dueAt === 'string' ? b.dueAt : NaN);
  if (isNaN(due) || due.getUTCFullYear() < 2000 || due.getUTCFullYear() > 2100) throw new HttpError(400, 'Choose a deadline date and time.', 'dueAt');
  const limit = b.timeLimit ?? null;
  if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 1440)) throw new HttpError(400, 'Set a time limit between 1 minute and 24 hours.', 'timeLimit');
  const remind = b.remindBefore ?? null;
  if (remind !== null) oneOf(remind, [0, 10, 30, 60, 1440], 'Choose a reminder time from the list.', 'remindBefore');
  return {
    title: text(b.title, { field: 'title', label: 'a task name', min: 1, max: 160 }),
    notes: text(b.notes, { field: 'notes', label: 'notes', max: 4000 }),
    category: oneOf(b.category, Object.keys(CATEGORIES), 'Choose a category.', 'category'), due, limit, remind,
  };
}

tasks.get('/tasks', wrap(async (req, res) => {
  const rows = await query('SELECT * FROM tasks WHERE user_id=$1 ORDER BY due_at, id', [req.user.id]);
  res.json({ tasks: rows.map(shape) });
}));

tasks.post('/tasks', wrap(async (req, res) => {
  const t = parse(req.body);
  const { n } = await one('SELECT count(*)::int AS n FROM tasks WHERE user_id=$1', [req.user.id]);
  if (n >= 5000) throw new HttpError(400, 'You have reached 5,000 tasks. Delete some old ones first.');
  const row = await one(`INSERT INTO tasks (user_id, title, notes, category, due_at, time_limit_min, remind_before_min)
    VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [req.user.id, t.title, t.notes, t.category, t.due, t.limit, t.remind]);
  syncSoon(req.user.id);
  res.status(201).json({ task: shape(row) });
}));

tasks.put('/tasks/:id', wrap(async (req, res) => {
  const old = await own(req), t = parse(req.body);
  // A new deadline starts the reminders again.
  const moved = old.due_at.getTime() !== t.due.getTime() || old.remind_before_min !== t.remind;
  const row = await one(`UPDATE tasks SET title=$3, notes=$4, category=$5, due_at=$6, time_limit_min=$7, remind_before_min=$8,
      due_soon_sent_at = CASE WHEN $9 THEN NULL ELSE due_soon_sent_at END,
      last_overdue_at = CASE WHEN $9 THEN NULL ELSE last_overdue_at END,
      overdue_count = CASE WHEN $9 THEN 0 ELSE overdue_count END,
      time_up_sent_at = CASE WHEN time_limit_min IS DISTINCT FROM $7 THEN NULL ELSE time_up_sent_at END,
      google_dirty=TRUE, version=version+1
    WHERE id=$1 AND user_id=$2 RETURNING *`, [old.id, req.user.id, t.title, t.notes, t.category, t.due, t.limit, t.remind, moved]);
  if (!row) throw new HttpError(404, 'That task no longer exists.');
  syncSoon(req.user.id);
  res.json({ task: shape(row) });
}));

const action = (path, sql, sync) => tasks.post(`/tasks/:id/${path}`, wrap(async (req, res) => {
  await own(req);
  const row = await one(`UPDATE tasks SET ${sql}, version=version+1 WHERE id=$1 AND user_id=$2 RETURNING *`, [id(req), req.user.id]);
  if (!row) throw new HttpError(404, 'That task no longer exists.');
  if (sync) syncSoon(req.user.id);
  res.json({ task: shape(row) });
}));
action('done', 'completed_at=COALESCE(completed_at, now()), started_at=NULL, google_dirty=TRUE', true);
action('reopen', 'completed_at=NULL, google_dirty=TRUE', true);
action('start', 'started_at=now(), time_up_sent_at=NULL');
action('stop', 'started_at=NULL, time_up_sent_at=NULL');

tasks.delete('/tasks/:id', wrap(async (req, res) => {
  const t = await own(req);
  if (t.google_event_id) await query('INSERT INTO google_deletes VALUES ($1,$2) ON CONFLICT DO NOTHING', [t.google_event_id, req.user.id]);
  await query('DELETE FROM tasks WHERE id=$1 AND user_id=$2', [t.id, req.user.id]);
  syncSoon(req.user.id);
  res.json({ ok: true });
}));
