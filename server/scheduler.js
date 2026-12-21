import { APP_URL } from './config.js';
import { query } from './db.js';
import { sendMail } from './mail.js';
import { pushToUser } from './push.js';
import { syncPending } from './google.js';
import { CATEGORIES } from './tasks.js';

const MAX_OVERDUE = 5; // stop nagging about one task after this many reminders
const USER = 'u.email, u.email_verified, u.email_reminders, u.push_reminders, u.timezone';

const when = (t) => new Intl.DateTimeFormat('en-GB', { timeZone: t.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(t.due_at);
const KINDS = {
  soon: { one: 'Due soon', many: (n) => `${n} tasks are due soon`, detail: (t) => `Due ${when(t)}` },
  late: { one: 'Not done yet', many: (n) => `${n} tasks are not done yet`, detail: (t) => `Was due ${when(t)}` },
  timeup: { one: 'Time is up', many: (n) => `Time is up on ${n} tasks`, detail: (t) => `You gave this ${t.time_limit_min} minutes` },
};

// Each UPDATE claims its tasks before anything is sent, so running more than one
// copy of the server never sends the same reminder twice.
async function claim() {
  const soon = await query(`UPDATE tasks t SET due_soon_sent_at=now() FROM users u
    WHERE u.id=t.user_id AND t.completed_at IS NULL AND t.due_soon_sent_at IS NULL AND t.due_at > now()
      AND COALESCE(t.remind_before_min, u.remind_before_min) > 0
      AND t.due_at - make_interval(mins => COALESCE(t.remind_before_min, u.remind_before_min)) <= now()
    RETURNING t.*, ${USER}`);
  // The first notice goes out at the deadline. Repeats wait for 8:00 to 22:00 local time.
  const late = await query(`UPDATE tasks t SET last_overdue_at=now(), overdue_count=t.overdue_count+1 FROM users u
    WHERE u.id=t.user_id AND t.completed_at IS NULL AND t.due_at <= now() AND t.overdue_count < ${MAX_OVERDUE}
      AND (t.overdue_count=0 OR (t.last_overdue_at + make_interval(mins => u.overdue_every_min) <= now()
        AND extract(hour FROM now() AT TIME ZONE u.timezone) BETWEEN 8 AND 21))
    RETURNING t.*, ${USER}`);
  const timeup = await query(`UPDATE tasks t SET time_up_sent_at=now() FROM users u
    WHERE u.id=t.user_id AND t.completed_at IS NULL AND t.time_up_sent_at IS NULL AND t.started_at IS NOT NULL AND t.time_limit_min IS NOT NULL
      AND t.started_at + make_interval(mins => t.time_limit_min) <= now()
    RETURNING t.*, ${USER}`);
  return { soon, late, timeup };
}

async function deliver(kind, items) {
  const k = KINDS[kind], t = items[0];
  const jobs = [];
  if (t.push_reminders) {
    if (items.length <= 3) for (const i of items) jobs.push(pushToUser(i.user_id, { title: `${k.one}: ${i.title}`, body: `${CATEGORIES[i.category].label}. ${k.detail(i)}`, tag: `task-${i.id}`, taskId: i.id }));
    else jobs.push(pushToUser(t.user_id, { title: k.many(items.length), body: items.slice(0, 4).map((i) => i.title).join(', '), tag: `group-${kind}` }));
  }
  if (t.email_reminders && t.email_verified) jobs.push(sendMail({
    to: t.email, subject: items.length === 1 ? `${k.one}: ${t.title}` : k.many(items.length),
    intro: items.length === 1 ? `${k.one}.` : `${k.many(items.length)}.`,
    rows: items.map((i) => ({ title: i.title, detail: `${CATEGORIES[i.category].label}. ${k.detail(i)}`, color: CATEGORIES[i.category].color })),
    button: { label: 'Open Daydial', url: APP_URL },
  }));
  for (const r of await Promise.allSettled(jobs)) if (r.status === 'rejected') console.error('Reminder failed:', r.reason?.message);
}

let busy = null;
export function tick() {
  busy ??= (async () => {
    const found = await claim();
    for (const kind of Object.keys(found)) {
      const byUser = Map.groupBy ? Map.groupBy(found[kind], (t) => t.user_id) : found[kind].reduce((m, t) => m.set(t.user_id, [...(m.get(t.user_id) || []), t]), new Map());
      for (const items of byUser.values()) await deliver(kind, items);
    }
    await syncPending();
    return { soon: found.soon.length, late: found.late.length, timeup: found.timeup.length };
  })().finally(() => { busy = null; });
  return busy;
}

export function startScheduler() {
  const safe = () => tick().catch((e) => console.error('Reminder check failed:', e.message));
  const clean = () => Promise.all([query('DELETE FROM sessions WHERE expires_at < now()'), query('DELETE FROM email_tokens WHERE expires_at < now()')]).catch(() => {});
  safe(); clean();
  setInterval(safe, 30000);
  setInterval(clean, 6 * 3600000);
}
