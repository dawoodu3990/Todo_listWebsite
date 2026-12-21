export const CATEGORIES = {
  homework: { label: 'Homework', color: 'var(--homework)' },
  personal: { label: 'Personal', color: 'var(--personal)' },
  work: { label: 'Work', color: 'var(--work)' },
  physical: { label: 'Physical', color: 'var(--physical)' },
  family: { label: 'Family time', color: 'var(--family)' },
};
export const state = { user: null, tasks: [], render: () => {}, openTask: () => {} };
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const SVG = new Set(['svg', 'path', 'circle', 'line', 'text', 'g']);
export function h(tag, props, ...kids) {
  const el = SVG.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(9)) if (kid != null && kid !== false) el.append(kid);
  if (props?.value != null && tag === 'select') el.value = props.value;
  return el;
}
const ICONS = {
  check: 'M5 12.5l4.5 4.5L19 7.5', plus: 'M12 5v14M5 12h14', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', close: 'M6 6l12 12M18 6L6 18',
  today: 'M12 3a9 9 0 1 0 9 9M12 7v5l3 2', list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01', calendar: 'M4 9h16M8 3v4M16 3v4M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20c1-4 4-5.5 7.500-5.500s6.500 1.500 7.500 5.500', play: 'M8 5.500v13l10.500-6.500z', stop: 'M7 7h10v10H7z',
};
export const icon = (name) => h('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, h('path', { d: ICONS[name] }));

export async function api(method, path, body) {
  let r;
  try {
    r = await fetch('/api' + path, { method, headers: { 'x-daydial': '1', ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  } catch { throw new Error('Daydial cannot be reached. Check your connection and try again.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && state.user) { state.user = null; state.tasks = []; location.hash = '#/login'; state.render(); }
    throw Object.assign(new Error(data.error || 'Something broke on the server. Try again in a moment.'), { field: data.field });
  }
  return data;
}

export function toast(message, action) {
  const el = h('div', { class: 'toast' }, h('span', null, message), action && h('button', { class: 'link', onclick: () => { el.remove(); action.run(); } }, action.label));
  const box = document.getElementById('toasts');
  box.append(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(async () => { if (!calm()) await el.animate({ opacity: 0, transform: 'translateY(12px)' }, 200).finished.catch(() => {}); el.remove(); }, action ? 6000 : 4000);
}

/* Dates */
export const DAY = 86400000;
export const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const sameDay = (a, b) => dayStart(a).getTime() === dayStart(b).getTime();
export const time = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const dateInput = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const timeInput = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
export function dayName(d) {
  const now = new Date();
  if (sameDay(d, now)) return 'today';
  if (sameDay(d, addDays(now, 1))) return 'tomorrow';
  if (sameDay(d, addDays(now, -1))) return 'yesterday';
  return new Date(d).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', ...(new Date(d).getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
}
export function span(min) {
  if (min < 60) return `${min} min`;
  const hr = Math.floor(min / 60), m = min % 60;
  return `${hr} hr${m ? ` ${m} min` : ''}`;
}
export function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000)), pad = (n) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}
export const timeLeft = (t) => new Date(t.startedAt).getTime() + t.timeLimit * 60000 - Date.now();
export const isLate = (t) => !t.completedAt && new Date(t.dueAt) <= Date.now();

/* Forms */
export function field(label, control, hint) {
  const id = control.id || (control.id = 'f-' + control.name);
  const note = h('span', { class: 'hint', id: id + '-note' }, hint);
  control.setAttribute('aria-describedby', note.id);
  note.dataset.hint = hint || '';
  return h('div', { class: 'field' }, h('label', { for: id }, label), control, note);
}
export function showError(form, error) {
  for (const n of form.querySelectorAll('.hint')) { n.textContent = n.dataset.hint; n.classList.remove('bad'); }
  for (const n of form.querySelectorAll('[aria-invalid]')) n.removeAttribute('aria-invalid');
  const box = form.querySelector('.form-error');
  box.textContent = '';
  if (!error) return;
  const control = error.field && form.elements[error.field], note = control?.id && document.getElementById(control.id + '-note');
  if (note) { note.textContent = error.message; note.classList.add('bad'); control.setAttribute('aria-invalid', 'true'); control.focus(); } else box.textContent = error.message;
  if (!calm()) (note?.parentElement || box).animate({ transform: ['none', 'translateX(-6px)', 'translateX(5px)', 'translateX(-3px)', 'none'] }, 260);
}
export function onSubmit(run) {
  return async (e) => {
    e.preventDefault();
    const form = e.currentTarget, button = e.submitter || form.querySelector('[type=submit]');
    showError(form); button.disabled = true; form.classList.add('busy');
    try { await run(Object.fromEntries(new FormData(form)), form); } catch (error) { showError(form, error); } finally { button.disabled = false; form.classList.remove('busy'); }
  };
}
export const options = (list) => list.map(([value, label]) => h('option', { value }, label));
export const zones = () => {
  const all = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];
  const mine = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return [...new Set([mine, state.user?.timezone, ...all, 'UTC'].filter(Boolean))].sort().map((z) => [z, z.replaceAll('_', ' ')]);
};
export const REMIND = [[10, '10 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [1440, '1 day before'], [0, 'Only at the deadline']];

/* Motion */
export function flip(root, change) {
  const items = () => [...root.querySelectorAll('[data-flip]')];
  const before = new Map(items().map((el) => [el.dataset.flip, el.getBoundingClientRect()]));
  change();
  if (calm() || !before.size) return;
  for (const el of items()) {
    const a = before.get(el.dataset.flip), b = el.getBoundingClientRect();
    if (!a) el.animate({ opacity: [0, 1], transform: ['scale(.94)', 'none'] }, { duration: 320, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
    else if (a.top !== b.top || a.left !== b.left) el.animate({ transform: [`translate(${a.left - b.left}px, ${a.top - b.top}px)`, 'none'] }, { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
}
export function burst(el, color) {
  if (calm()) return;
  const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2, far = i % 2 ? 46 : 30;
    const p = h('i', { class: 'spark', style: { left: x + 'px', top: y + 'px', background: color } });
    document.body.append(p);
    p.animate({ transform: [`rotate(${a}rad) translateX(10px) scaleX(1)`, `rotate(${a}rad) translateX(${far}px) scaleX(.1)`], opacity: [1, 0] }, { duration: 520 + (i % 3) * 90, easing: 'cubic-bezier(.1,.8,.3,1)' }).finished.finally(() => p.remove());
  }
}
