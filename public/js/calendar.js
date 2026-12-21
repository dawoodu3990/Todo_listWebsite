import { h, icon, api, state, CATEGORIES, toast, time, dayStart, addDays, sameDay, calm, isLate, DAY } from './lib.js';
import { taskDialog } from './tasks.js';

const view = { mode: innerWidth < 720 ? 'day' : 'month', date: dayStart(new Date()), google: [], range: '', dir: 0 };
const HOUR = 48;
const weekStart = (d) => addDays(dayStart(d), -((d.getDay() + 6) % 7)); // Monday first

function range() {
  if (view.mode === 'day') return [view.date, addDays(view.date, 1)];
  if (view.mode === 'week') { const a = weekStart(view.date); return [a, addDays(a, 7)]; }
  const a = weekStart(new Date(view.date.getFullYear(), view.date.getMonth(), 1)), last = new Date(view.date.getFullYear(), view.date.getMonth() + 1, 0);
  return [a, addDays(weekStart(last), 7)];
}
function title() {
  if (view.mode === 'day') return view.date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  if (view.mode === 'month') return view.date.toLocaleDateString([], { month: 'long', year: 'numeric' });
  const a = weekStart(view.date), b = addDays(a, 6), f = (d) => d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  return `${f(a)} to ${f(b)}`;
}
async function loadGoogle() {
  if (!state.user.google.connected || state.user.google.needsReconnect) { view.google = []; return; }
  const [a, b] = range(), key = a.toISOString() + b.toISOString();
  if (key === view.range) return;
  view.range = key;
  try {
    const { events } = await api('GET', `/google/events?from=${encodeURIComponent(a.toISOString())}&to=${encodeURIComponent(b.toISOString())}`);
    if (view.range !== key) return;
    const local = (s) => new Date(s.length === 10 ? s + 'T00:00:00' : s);
    view.google = events.map((e) => ({ ...e, start: local(e.start), end: local(e.end || e.start) }));
    if (location.hash === '#/calendar') state.render();
  } catch (e) { view.range = ''; toast(e.message); }
}
const eventsOn = (d) => view.google.filter((e) => e.start < addDays(d, 1) && (e.end > d || sameDay(e.start, d)));
const tasksOn = (d) => state.tasks.filter((t) => sameDay(t.dueAt, d));
const cls = (t) => 'chip' + (t.completedAt ? ' done' : isLate(t) ? ' late' : '');
const googleChip = (e, style) => h(e.link ? 'a' : 'div', { class: 'chip google', href: e.link, target: e.link && '_blank', rel: 'noopener', title: `${e.title} (Google Calendar)`, style }, h('span', null, e.title));

function go(change, dir) { change(); view.dir = dir; state.render(); view.dir = 0; }
const step = (n) => go(() => { const d = view.date; view.date = view.mode === 'month' ? new Date(d.getFullYear(), d.getMonth() + n, 1) : addDays(d, n * (view.mode === 'week' ? 7 : 1)); }, n);
const openDay = (d) => go(() => { view.mode = 'day'; view.date = d; }, 0);

async function moveTo(id, day) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t || sameDay(t.dueAt, day)) return;
  const due = new Date(t.dueAt), old = t.dueAt; due.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
  const save = async (dueAt) => { Object.assign(t, (await api('PUT', `/tasks/${t.id}`, { ...t, dueAt })).task); state.tasks.sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt)); state.render(); };
  try { await save(due.toISOString()); toast(`Moved to ${day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}`, { label: 'Undo', run: () => save(old).catch((e) => toast(e.message)) }); } catch (e) { toast(e.message); }
}

function month() {
  const [a, b] = range(), days = Math.round((b - a) / DAY), now = new Date();
  return h('div', { class: 'month' },
    Array.from({ length: 7 }, (_, i) => h('div', { class: 'dow' }, addDays(a, i).toLocaleDateString([], { weekday: 'short' }))),
    Array.from({ length: days }, (_, i) => {
      const d = addDays(a, i), list = [...tasksOn(d).map((t) => h('button', { class: cls(t), draggable: 'true', style: { '--c': CATEGORIES[t.category].color }, title: `${t.title}, ${time(t.dueAt)}`, 'data-fk': `chip-${t.id}`, 'data-flip': `chip-${t.id}`, onclick: () => taskDialog(t), ondragstart: (e) => { e.dataTransfer.setData('text/plain', String(t.id)); e.dataTransfer.effectAllowed = 'move'; } }, h('span', null, t.title))), ...eventsOn(d).map((e) => googleChip(e))];
      const cell = h('div', { class: 'cell' + (d.getMonth() !== view.date.getMonth() ? ' out' : '') + (sameDay(d, now) ? ' now' : ''),
        ondragover: (e) => { e.preventDefault(); cell.classList.add('over'); }, ondragleave: () => cell.classList.remove('over'), ondrop: (e) => { e.preventDefault(); cell.classList.remove('over'); moveTo(Number(e.dataTransfer.getData('text/plain')), d); } },
        h('button', { class: 'num', 'aria-label': `Open ${d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}, ${list.length} items`, onclick: () => openDay(d) }, String(d.getDate())),
        list.slice(0, 3), list.length > 3 && h('button', { class: 'more', onclick: () => openDay(d) }, `${list.length - 3} more`));
      return cell;
    }));
}

// Places overlapping items side by side.
function lanes(items) {
  items.sort((a, b) => a.from - b.from || b.to - a.to);
  let group = [], end = -1;
  const finish = () => { const n = Math.max(0, ...group.map((g) => g.lane)) + 1; group.forEach((g) => { g.lanes = n; }); group = []; };
  for (const it of items) {
    if (it.from >= end) { finish(); end = -1; }
    const used = new Set(group.filter((g) => g.to > it.from).map((g) => g.lane));
    it.lane = 0; while (used.has(it.lane)) it.lane++;
    group.push(it); end = Math.max(end, it.to);
  }
  finish();
  return items;
}
function grid() {
  const [a, b] = range(), n = Math.round((b - a) / DAY), now = new Date(), days = Array.from({ length: n }, (_, i) => addDays(a, i));
  const minute = (x, d) => Math.max(0, Math.min(1440, (x - d) / 60000));
  const allDay = days.map((d) => eventsOn(d).filter((e) => e.allDay));
  return h('div', { class: 'times' + (n === 1 ? ' single' : ''), style: { '--n': n } },
    h('div', { class: 'times-head' }, h('i'), days.map((d, i) => h('div', { class: sameDay(d, now) ? 'now' : '' }, n > 1 && h('button', { onclick: () => openDay(d) }, d.toLocaleDateString([], { weekday: 'short' }), h('b', null, String(d.getDate()))), allDay[i].map((e) => googleChip(e))))),
    h('div', { class: 'times-body' }, h('div', { class: 'hours' }, Array.from({ length: 24 }, (_, i) => h('span', null, i ? new Date(2020, 0, 1, i).toLocaleTimeString([], { hour: 'numeric' }) : ''))),
      days.map((d) => {
        const items = lanes([
          ...tasksOn(d).map((t) => { const to = Math.max(26, minute(new Date(t.dueAt), d)); return { t, to, from: Math.max(0, to - Math.max(26, t.timeLimit || 30)) }; }),
          ...eventsOn(d).filter((e) => !e.allDay).map((e) => { const from = Math.min(1414, minute(e.start, d)); return { e, from, to: Math.max(from + 26, minute(e.end, d)) }; }),
        ]);
        return h('div', { class: 'col', onclick: (ev) => { if (ev.target !== ev.currentTarget) return; const m = Math.round(((ev.clientY - ev.currentTarget.getBoundingClientRect().top) / HOUR) * 2) * 30; const due = new Date(d); due.setMinutes(Math.min(1410, m)); taskDialog(null, due); } },
          items.map((it) => {
            const style = { top: (it.from / 60) * HOUR + 'px', height: ((it.to - it.from) / 60) * HOUR - 2 + 'px', left: (it.lane / it.lanes) * 100 + '%', width: 100 / it.lanes + '%' };
            return it.e ? googleChip(it.e, style) : h('button', { class: cls(it.t), style: { ...style, '--c': CATEGORIES[it.t.category].color }, 'data-fk': `chip-${it.t.id}`, title: `${it.t.title}, due ${time(it.t.dueAt)}`, onclick: () => taskDialog(it.t) }, h('span', null, it.t.title), it.to - it.from >= 45 && h('small', null, `due ${time(it.t.dueAt)}`));
          }), sameDay(d, now) && h('i', { class: 'now-line', style: { top: ((now - d) / 3600000) * HOUR + 'px' } }));
      })));
}

export function calendarView() {
  const body = view.mode === 'month' ? month() : grid(), dir = view.dir;
  loadGoogle();
  const el = h('section', { class: 'calendar' },
    h('header', { class: 'cal-head' }, h('h1', null, title()),
      h('div', { class: 'cal-nav' }, h('button', { class: 'round', 'aria-label': `Previous ${view.mode}`, 'data-fk': 'prev', onclick: () => step(-1) }, icon('left')), h('button', { class: 'quiet', onclick: () => go(() => { view.date = dayStart(new Date()); }, 0) }, 'Today'), h('button', { class: 'round', 'aria-label': `Next ${view.mode}`, 'data-fk': 'next', onclick: () => step(1) }, icon('right'))),
      h('div', { class: 'switch', role: 'group', 'aria-label': 'Calendar view' }, ['month', 'week', 'day'].map((m) => h('button', { 'aria-pressed': String(view.mode === m), 'data-fk': m, onclick: () => go(() => { view.mode = m; }, 0) }, m[0].toUpperCase() + m.slice(1))))),
    h('div', { class: 'cal-body' }, body));
  if (view.mode !== 'month') requestAnimationFrame(() => {
    const box = body, key = view.mode + view.date;
    if (calendarView.key !== key) calendarView.top = (Math.max(0, (range()[0] <= new Date() && range()[1] > new Date() ? new Date().getHours() : 10) - 3)) * HOUR;
    calendarView.key = key; box.scrollTop = calendarView.top; box.addEventListener('scroll', () => { calendarView.top = box.scrollTop; });
  });
  if (dir && !calm()) body.animate({ transform: [`translateX(${dir * 60}px)`, 'none'], opacity: [0, 1] }, { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' });
  return el;
}
export const resetGoogle = () => { view.range = ''; view.google = []; };
