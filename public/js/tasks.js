import { h, icon, api, state, CATEGORIES, toast, time, dayName, span, clock, timeLeft, isLate, field, onSubmit, options, REMIND, dateInput, timeInput, burst, calm, sameDay } from './lib.js';

const put = (task) => { const i = state.tasks.findIndex((t) => t.id === task.id); if (i < 0) state.tasks.push(task); else state.tasks[i] = task; state.tasks.sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt)); };
export async function act(t, verb) {
  try { put((await api('POST', `/tasks/${t.id}/${verb}`)).task); state.render(); return true; } catch (e) { toast(e.message); state.render(); return false; }
}

async function toggle(t, row, button) {
  if (button.disabled) return;
  if (t.completedAt) return act(t, 'reopen');
  button.disabled = true;
  row.classList.add('finishing');
  burst(button, CATEGORIES[t.category].color);
  const [ok] = await Promise.all([api('POST', `/tasks/${t.id}/done`).catch((e) => { toast(e.message); }), new Promise((r) => setTimeout(r, calm() ? 0 : 520))]);
  if (ok) {
    put(ok.task);
    toast('Marked done', { label: 'Undo', run: () => act(t, 'reopen') });
  }
  state.render();
  if (ok && sameDay(t.dueAt, new Date()) && !state.tasks.some((x) => !x.completedAt && sameDay(x.dueAt, new Date()))) document.querySelector('.dial')?.celebrate?.();
}

export function taskRow(t) {
  const c = CATEGORIES[t.category], late = isLate(t), running = t.startedAt && t.timeLimit && !t.completedAt;
  const check = h('button', { class: 'check', 'data-fk': `check-${t.id}`, 'aria-label': t.completedAt ? `Mark "${t.title}" not done` : `Mark "${t.title}" done`, onclick: () => toggle(t, row, check) }, icon('check'));
  const row = h('li', { class: 'task' + (t.completedAt ? ' is-done' : '') + (late ? ' is-late' : ''), 'data-flip': t.id, style: { '--c': c.color } }, check,
    h('button', { class: 'task-main', 'data-fk': `open-${t.id}`, onclick: () => taskDialog(t) }, h('span', { class: 'task-title' }, t.title),
      h('span', { class: 'task-meta' }, h('b', null, c.label), t.completedAt ? ` done ${dayName(t.completedAt)}` : ` ${late ? 'was due' : 'due'} ${dayName(t.dueAt)} at ${time(t.dueAt)}`)));
  if (t.timeLimit && !t.completedAt) {
    const label = h('span'), button = h('button', { class: 'timer', 'data-fk': `timer-${t.id}`, 'aria-label': running ? `Stop the timer for ${t.title}` : `Start ${span(t.timeLimit)} for ${t.title}`, onclick: () => act(t, running ? 'stop' : 'start') }, icon(running ? 'stop' : 'play'), label);
    row.append(button);
    if (!running) label.textContent = span(t.timeLimit);
    else {
      const bar = h('i', { class: 'progress' });
      row.append(bar); row.classList.add('is-running');
      row.tick = () => { const left = timeLeft(t); label.textContent = left > 0 ? clock(left) : 'Time is up'; button.classList.toggle('over', left <= 0); bar.style.transform = `scaleX(${Math.max(0, Math.min(1, left / (t.timeLimit * 60000)))})`; };
      row.tick();
    }
  }
  return row;
}

export function taskDialog(t, preset) {
  let due = t ? new Date(t.dueAt) : preset;
  if (!due) { due = new Date(Date.now() + 2 * 3600000); due.setMinutes(0, 0, 0); }
  const dialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'sheet-title' });
  const close = async () => { if (!calm()) await dialog.animate({ opacity: 0, transform: 'translateY(16px)' }, 140).finished.catch(() => {}); dialog.close(); };
  const remove = async () => {
    try {
      await api('DELETE', `/tasks/${t.id}`);
      state.tasks = state.tasks.filter((x) => x.id !== t.id);
      await close(); state.render();
      const { title, notes, category, dueAt, timeLimit, remindBefore } = t;
      toast('Task deleted', { label: 'Undo', run: async () => { try { put((await api('POST', '/tasks', { title, notes, category, dueAt, timeLimit, remindBefore })).task); state.render(); } catch (e) { toast(e.message); } } });
    } catch (e) { toast(e.message); }
  };
  const form = h('form', { novalidate: true, onsubmit: onSubmit(async (v) => {
    const at = new Date(`${v.date}T${v.time}`);
    const body = { title: v.title, notes: v.notes, category: v.category, dueAt: isNaN(at) ? '' : at.toISOString(), timeLimit: v.timeLimit === '' ? null : Number(v.timeLimit), remindBefore: v.remindBefore === '' ? null : Number(v.remindBefore) };
    if (!body.dueAt) throw Object.assign(new Error('Choose a date and a time.'), { field: 'date' });
    const r = t ? await api('PUT', `/tasks/${t.id}`, body) : await api('POST', '/tasks', body);
    put(r.task); await close(); state.render(); toast(t ? 'Changes saved' : 'Task added');
  }) },
    h('header', null, h('h2', { id: 'sheet-title' }, t ? 'Edit task' : 'Add task'), h('button', { type: 'button', class: 'round', 'aria-label': 'Close', onclick: close }, icon('close'))),
    field('What do you need to do?', h('input', { name: 'title', id: 't-title', maxlength: 160, autocomplete: 'off', value: t?.title || '', autofocus: true })),
    h('fieldset', { class: 'pick' }, h('legend', null, 'Category'), Object.entries(CATEGORIES).map(([k, c]) => h('label', { style: { '--c': c.color } }, h('input', { type: 'radio', name: 'category', value: k, checked: (t?.category || 'personal') === k }), h('span', null, c.label)))),
    h('div', { class: 'cols' }, field('Deadline date', h('input', { type: 'date', name: 'date', id: 't-date', value: dateInput(due) })), field('Deadline time', h('input', { type: 'time', name: 'time', id: 't-time', value: timeInput(due) }))),
    h('div', { class: 'cols' }, field('Time limit in minutes', h('input', { type: 'number', name: 'timeLimit', id: 't-limit', min: 1, max: 1440, inputmode: 'numeric', value: t?.timeLimit ?? '' }), 'Optional. Starts a countdown when you begin.'),
      field('Remind me', h('select', { name: 'remindBefore', id: 't-remind', value: t?.remindBefore ?? '' }, options([['', 'My usual time'], ...REMIND])))),
    field('Notes', h('textarea', { name: 'notes', id: 't-notes', rows: 3, maxlength: 4000, value: t?.notes || '' })),
    h('p', { class: 'form-error', role: 'alert' }),
    h('footer', null, h('button', { type: 'submit', class: 'primary' }, t ? 'Save changes' : 'Add task'), t && h('button', { type: 'button', class: 'danger', onclick: remove }, 'Delete task')));
  dialog.append(form);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  document.body.append(dialog);
  dialog.showModal();
}
state.openTask = (id) => { const t = state.tasks.find((x) => x.id === Number(id)); if (t && !document.querySelector('dialog')) taskDialog(t); };
