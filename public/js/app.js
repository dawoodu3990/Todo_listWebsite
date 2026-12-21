import { h, icon, api, state, CATEGORIES, toast, flip, isLate, sameDay, addDays, dayStart, calm } from './lib.js';
import { dayDial } from './dial.js';
import { taskRow, taskDialog } from './tasks.js';
import { calendarView } from './calendar.js';
import { authView, settingsView, currentSubscription } from './account.js';

const app = document.getElementById('app');
const NAV = [['today', 'Today', 'today'], ['tasks', 'All tasks', 'list'], ['calendar', 'Calendar', 'calendar'], ['settings', 'Settings', 'person']];
const route = () => { const [page, arg] = location.hash.replace(/^#\//, '').split('/'); return { page, arg }; };
const group = (title, list, cls) => list.length > 0 && h('section', { class: 'group ' + (cls || '') }, h('h2', null, title), h('ul', null, list.map(taskRow)));

let showDial = true;
function todayView() {
  const now = new Date(), open = state.tasks.filter((t) => !t.completedAt);
  const late = open.filter(isLate), today = open.filter((t) => !isLate(t) && sameDay(t.dueAt, now));
  const next = open.filter((t) => new Date(t.dueAt) >= addDays(dayStart(now), 1)).slice(0, 6), done = state.tasks.filter((t) => t.completedAt && sameDay(t.completedAt, now));
  const left = late.length + today.length, name = state.user.fullName.split(' ')[0];
  const title = left ? `${left} ${left === 1 ? 'task' : 'tasks'} to finish` : done.length ? `All done, ${name}` : `Nothing due today, ${name}`;
  const dial = dayDial(state.tasks, (t) => taskDialog(t), showDial);
  showDial = false;
  return h('div', { class: 'today' }, h('div', { class: 'today-dial' }, dial, h('ul', { class: 'key' }, Object.values(CATEGORIES).map((c) => h('li', { style: { '--c': c.color } }, c.label)))),
    h('div', { class: 'today-list' }, h('h1', null, title),
      !state.tasks.length && h('div', { class: 'empty' }, h('p', null, 'Add your first task with a deadline. It shows up on the dial at the time it is due.'), h('button', { class: 'primary', onclick: () => taskDialog() }, 'Add task')),
      group('Not done yet', late, 'late'), group('Today', today), group('Coming up', next), group('Done today', done, 'done')));
}

const filter = { category: 'all', status: 'open', q: '' };
function tasksView() {
  const list = h('div');
  const draw = () => {
    const q = filter.q.trim().toLowerCase();
    const found = state.tasks.filter((t) => (filter.category === 'all' || t.category === filter.category) && (filter.status === 'done') === Boolean(t.completedAt) && (!q || `${t.title} ${t.notes}`.toLowerCase().includes(q)));
    if (filter.status === 'done') found.sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
    flip(list, () => list.replaceChildren(found.length ? h('ul', null, found.slice(0, 300).map(taskRow)) : h('p', { class: 'none' }, q ? `No tasks match "${filter.q.trim()}".` : filter.status === 'done' ? 'Tasks you finish will be listed here.' : 'No open tasks here. Use Add task to plan one.')));
    for (const b of bar.querySelectorAll('button')) b.setAttribute('aria-pressed', String(filter[b.dataset.k] === b.dataset.v));
  };
  const pick = (k, v, label, color) => h('button', { 'data-k': k, 'data-v': v, 'data-fk': `${k}-${v}`, style: color && { '--c': color }, onclick: () => { filter[k] = v; draw(); } }, label);
  const bar = h('div', { class: 'filters' }, h('div', { class: 'switch', role: 'group', 'aria-label': 'Status' }, pick('status', 'open', 'To do'), pick('status', 'done', 'Done')),
    h('div', { class: 'cats', role: 'group', 'aria-label': 'Category' }, pick('category', 'all', 'All'), Object.entries(CATEGORIES).map(([k, c]) => pick('category', k, c.label, c.color))),
    h('input', { type: 'search', placeholder: 'Search tasks', 'aria-label': 'Search tasks', 'data-fk': 'search', value: filter.q, oninput: (e) => { filter.q = e.target.value; draw(); } }));
  draw();
  return h('div', { class: 'all' }, h('h1', null, 'All tasks'), bar, list);
}

const VIEWS = { today: todayView, tasks: tasksView, calendar: calendarView, settings: settingsView };
let shownPage = null;
function paint() {
  const { page, arg } = route();
  if (!state.user) { document.body.className = 'signed-out'; app.replaceChildren(authView(page, arg)); shownPage = null; return; }
  const current = VIEWS[page] ? page : 'today';
  document.body.className = '';
  if (!app.querySelector('.shell')) {
    app.replaceChildren(h('div', { class: 'shell' }, h('header', { class: 'top' }, h('a', { class: 'wordmark', href: '#/today' }, 'Daydial'),
      h('nav', { 'aria-label': 'Main' }, NAV.map(([k, label, i]) => h('a', { href: `#/${k}`, 'data-nav': k }, icon(i), h('span', null, label)))),
      h('button', { class: 'primary add', onclick: () => taskDialog() }, icon('plus'), h('span', null, 'Add task'))), h('main', { id: 'view', tabindex: '-1' })));
  }
  for (const a of app.querySelectorAll('[data-nav]')) if (a.dataset.nav === current) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  const main = document.getElementById('view');
  if (shownPage !== current) { showDial = true; main.replaceChildren(VIEWS[current]()); scrollTo(0, 0); } else {
    const key = document.activeElement?.dataset?.fk;
    flip(main, () => main.replaceChildren(VIEWS[current]()));
    if (key) main.querySelector(`[data-fk="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }
  shownPage = current;
  if (page === 'task') { history.replaceState(null, '', '#/today'); state.openTask(arg); }
}
state.render = () => paint();

addEventListener('hashchange', () => {
  // Only page changes cross-fade; everything else moves on its own.
  if (document.startViewTransition && !calm() && !document.querySelector('dialog')) document.startViewTransition(paint); else paint();
});

async function refresh() {
  if (!state.user) return;
  try {
    const { tasks } = await api('GET', '/tasks');
    const changed = JSON.stringify(tasks) !== JSON.stringify(state.tasks);
    state.tasks = tasks;
    if (changed && shownPage !== 'settings' && !document.querySelector('dialog')) paint();
  } catch { /* the next refresh tries again */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

let minute = new Date().getMinutes();
setInterval(() => {
  if (document.hidden || !state.user) return;
  document.querySelector('.today .dial')?.update();
  for (const row of document.querySelectorAll('.task.is-running')) row.tick?.();
  const m = new Date().getMinutes();
  if (m !== minute) { minute = m; if (shownPage === 'today' && !document.querySelector('dialog') && !document.querySelector('.finishing')) paint(); }
}, 1000);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', async (e) => { await refresh(); if (e.data?.open) state.openTask(e.data.open); });
}

const notes = new URLSearchParams(location.search);
try {
  state.user = (await api('GET', '/me')).user;
  if (state.user) state.tasks = (await api('GET', '/tasks')).tasks;
  paint();
  const message = { confirmed: 'Email confirmed. Reminders will arrive there.', expired: 'That confirmation link has expired. Send a new one from Settings.' }[notes.get('email')] || { connected: 'Google Calendar connected', failed: 'Google Calendar was not connected. Try again and allow calendar access.' }[notes.get('google')];
  if (message) { toast(message); history.replaceState(null, '', '/' + location.hash); }
  const sub = state.user && await currentSubscription();
  if (sub) api('POST', '/push', sub.toJSON()).catch(() => {});
} catch (e) {
  if (!app.children.length) app.replaceChildren(h('main', { class: 'broken' }, h('p', null, e.message), h('button', { class: 'primary', onclick: () => location.reload() }, 'Try again')));
}
