import { h, api, state, field, onSubmit, options, zones, REMIND, toast } from './lib.js';
import { demoDial } from './dial.js';
import { resetGoogle } from './calendar.js';

const input = (name, props) => h('input', { name, ...props });
const error = () => h('p', { class: 'form-error', role: 'alert' });
const enter = async (user, fresh = false) => { state.user = user; state.tasks = (await api('GET', '/tasks')).tasks; history.replaceState(null, '', '/#/today'); state.render(true); reminderSetup(user, fresh); };

function birthday(iso = '') {
  const [year, month, day] = iso.split('-');
  return input('dateOfBirth', {
    type: 'text', inputmode: 'numeric', placeholder: 'MM/DD/YYYY',
    value: iso ? [month, day, year].join('/') : '',
    oninput: ({ target, inputType }) => {
      if (target.value.endsWith('/') || inputType?.startsWith('delete') || target.selectionStart !== target.value.length) return;
      const digits = target.value.replaceAll('/', '');
      if (!/^\d{3,8}$/.test(digits) || /^\d\/|^\d\d\/\d\//.test(target.value)) return;
      target.value = [digits.slice(0,2), digits.slice(2,4), digits.slice(4)].filter(Boolean).join('/');
    }
  });
}

function profileData({ dateOfBirth, ...rest }) {
  const parts = dateOfBirth.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/) ||
    dateOfBirth.trim().match(/^(\d{2})(\d{2})(\d{4})$/);
  if (!parts) throw Object.assign(new Error('Use MM/DD/YYYY, for example 04/21/2000.'), { field: 'dateOfBirth' });
  const [, m, d, y] = parts;
  return { ...rest, dateOfBirth: [y, m.padStart(2,'0'), d.padStart(2,'0')].join('-') };
}

function profileFields(u = {}) {
  return [
    h('div', { class: 'cols' }, field('Full name', input('fullName', { autocomplete: 'name', value: u.fullName || '' })), field('Username', input('username', { autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', value: u.username || '' }))),
    h('div', { class: 'cols' }, field('Date of birth', birthday(u.dateOfBirth), 'MM / DD / YYYY'), field('Occupation', input('occupation', { autocomplete: 'organization-title', value: u.occupation || '' }))),
    h('div', { class: 'cols' }, field('City', input('city', { autocomplete: 'address-level2', value: u.city || '' })), field('Time zone', h('select', { name: 'timezone', value: u.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone }, options(zones())))),
  ];
}

const pages = {
  login: () => ({ title: 'Sign in', body: h('form', { novalidate: true, onsubmit: onSubmit(async (v) => enter((await api('POST', '/auth/login', v)).user)) },
    field('Email or username', input('login', { autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' })), field('Password', input('password', { type: 'password', autocomplete: 'current-password' })), error(),
    h('footer', null, h('button', { class: 'primary', type: 'submit' }, 'Sign in'), h('a', { href: '#/forgot' }, 'Forgot password'))), other: ['New here?', '#/signup', 'Create an account'] }),
  signup: () => ({ title: 'Create your account', body: h('form', { novalidate: true, onsubmit: onSubmit(async (v) => { await enter((await api('POST', '/auth/signup', profileData(v))).user, true); }) },
    profileFields(), h('div', { class: 'cols' }, field('Email', input('email', { type: 'email', autocomplete: 'email' })), field('Password', input('password', { type: 'password', autocomplete: 'new-password' }), 'At least 8 characters')), error(),
    h('footer', null, h('button', { class: 'primary', type: 'submit' }, 'Create account'))), other: ['Already have an account?', '#/login', 'Sign in'] }),
  forgot: () => ({ title: 'Reset your password', body: h('form', { novalidate: true, onsubmit: onSubmit(async (v, form) => { await api('POST', '/auth/forgot', v); form.replaceChildren(h('p', null, `If ${v.email} has an account, a reset link is on its way. It works for one hour.`)); }) },
    field('Email', input('email', { type: 'email', autocomplete: 'email' })), error(), h('footer', null, h('button', { class: 'primary', type: 'submit' }, 'Send reset link'))), other: ['Remembered it?', '#/login', 'Sign in'] }),
  reset: (token) => ({ title: 'Choose a new password', body: h('form', { novalidate: true, onsubmit: onSubmit(async (v) => { await enter((await api('POST', '/auth/reset', { ...v, token })).user); toast('Password changed'); }) },
    field('New password', input('password', { type: 'password', autocomplete: 'new-password' }), 'At least 8 characters'), error(), h('footer', null, h('button', { class: 'primary', type: 'submit' }, 'Change password'))), other: ['Link expired?', '#/forgot', 'Ask for a new one'] }),
};
let dial;
export function authView(page, arg) {
  const p = (pages[page] || pages.login)(arg);
  if (!dial?.isConnected) dial = demoDial();
  return h('main', { class: 'auth' }, h('div', { class: 'auth-show' }, h('p', { class: 'wordmark' }, 'Daydial'), dial, h('p', { class: 'auth-line' }, 'See your whole day in one circle, and get reminded until it is done.')),
    h('section', { class: 'auth-form' }, h('h1', null, p.title), p.body, h('p', { class: 'auth-other' }, p.other[0], ' ', h('a', { href: p.other[1] }, p.other[2]))));
}

/* Notifications on this device */
const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const currentSubscription = async () => (canPush() ? (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null);
async function enablePush() {
  if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in your browser settings, then try again.');
  const { key } = await api('GET', '/push/key');
  const raw = Uint8Array.from(atob(key.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  const reg = await navigator.serviceWorker.ready;
  let sub;
  try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }); } catch {
    await (await reg.pushManager.getSubscription())?.unsubscribe();
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }).catch(() => { throw new Error('This browser could not turn on notifications. Check your connection, or try Chrome, Edge, Firefox or Safari.'); });
  }
  await api('POST', '/push', sub.toJSON());
}
function deviceRow() {
  const box = h('div', { class: 'device' });
  const draw = async () => {
    if (!canPush()) return box.replaceChildren(h('p', null, /iPhone|iPad/.test(navigator.userAgent) ? 'On iPhone and iPad, add Daydial to your Home Screen from the Share menu, then open it from there to turn on notifications.' : 'This browser does not support notifications.'));
    const on = Notification.permission === 'granted' && await currentSubscription();
    const run = (fn) => async (e) => { e.target.disabled = true; try { await fn(); } catch (x) { toast(x.message); } draw(); };
    box.replaceChildren(h('p', null, on ? 'Notifications are on for this device.' : 'Notifications are off on this device.'), h('div', { class: 'row' }, on
      ? [h('button', { type: 'button', class: 'quiet', onclick: run(async () => { await api('POST', '/push/test'); toast('Test notification sent'); }) }, 'Send a test'), h('button', { type: 'button', class: 'quiet', onclick: run(async () => { const s = await currentSubscription(); await api('DELETE', '/push', { endpoint: s.endpoint }); await s.unsubscribe(); }) }, 'Turn off on this device')]
      : h('button', { type: 'button', class: 'primary', onclick: run(async () => { await enablePush(); toast('Notifications are on'); }) }, 'Turn on notifications')));
  };
  draw();
  return box;
}

export async function signOut() {
  try {
    const sub = await currentSubscription();
    await api('POST', '/auth/logout', { endpoint: sub?.endpoint });
    await sub?.unsubscribe();
  } catch (e) { return toast(e.message); }
  state.user = null; state.tasks = []; resetGoogle(); location.hash = '#/login'; state.render();
}

const toggle = (name, label, on) => h('label', { class: 'toggle' }, h('input', { type: 'checkbox', name, checked: on }), h('i'), h('span', null, label));
function reminderForm(u, done, skip) {
  return h('form', { onsubmit: onSubmit(async (v) => {
    const result = await api('PATCH', '/me/reminders', {
      pushReminders: v.pushReminders === 'on', emailReminders: v.emailReminders === 'on',
      remindBefore: Number(v.remindBefore), overdueEvery: Number(v.overdueEvery)
    });
    done(result);
  }) },
    h('div', { class: 'cols', style: { 'grid-template-columns': 'repeat(auto-fit, minmax(min(100%, 13rem), 1fr))' } }, field('First reminder', h('select', { name: 'remindBefore', value: u.remindBefore }, options(REMIND))), field('If still overdue', h('select', { name: 'overdueEvery', value: u.overdueEvery }, options([[60, 'Every hour'], [180, 'Every 3 hours'], [720, 'Every 12 hours'], [1440, 'Every day']])), 'At the deadline, then repeats from 8 AM to 10 PM. Up to 5 alerts total.')),
    h('div', null, toggle('pushReminders', 'Browser notifications', u.pushReminders),
      skip && deviceRow()),
    h('div', null, toggle('emailReminders', 'Email reminders', u.emailReminders),
      skip && h('p', { class: 'hint', 'data-hint': u.emailVerified ? u.email : 'Requires a confirmed email address and email delivery.' },
        u.emailVerified ? u.email : 'Requires a confirmed email address and email delivery.')),
    error(), h('footer', null, h('button', { class: 'primary', type: 'submit' }, 'Save reminders'),
      skip && h('button', { class: 'quiet', type: 'button', onclick: skip }, 'Skip for now')));
}

function reminderSetup(u, fresh) {
  const key = 'daydial.reminders.v1.' + u.username;
  try { if (!fresh && localStorage.getItem(key)) return; } catch {}
  const dialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'setup-title' });
  const finish = ({ user }) => {
    state.user = user;
    try { localStorage.setItem(key, 'saved'); } catch {}
    dialog.close();
    toast('Reminders saved');
  };
  dialog.append(h('h2', { id: 'setup-title' }, 'When should we remind you?'),
    h('p', { style: { margin: '0.75rem 0 1.25rem', color: 'var(--grey)' } },
      'Choose a default for new tasks. You can change the first reminder for any task.'),
    reminderForm(u, finish, () => dialog.close()));
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

export function settingsView() {
  const u = state.user, g = u.google;
  const part = (title, ...body) => h('section', { class: 'part' }, h('h2', null, title), h('div', null, body));
  const saved = (message) => (r) => { state.user = r.user; toast(message); };
  return h('div', { class: 'settings' }, h('header', { class: 'set-head' }, h('h1', null, 'Settings'), h('button', { class: 'quiet', onclick: signOut }, 'Sign out')),
    part('Reminders', deviceRow(),
      !u.emailVerified && h('div', { class: 'device' }, h('p', null, `Confirm ${u.email} to get reminders by email.`), h('button', { type: 'button', class: 'quiet', onclick: async (e) => { e.target.disabled = true; try { await api('POST', '/auth/resend'); toast('Confirmation email sent'); } catch (x) { toast(x.message); } e.target.disabled = false; } }, 'Send the email again')),
      reminderForm(u, saved('Reminders saved'))),
    part('Google Calendar', !g.available ? h('p', null, 'Google Calendar is not set up on this site yet.')
      : g.connected && !g.needsReconnect ? [h('p', null, 'Connected. Your tasks appear in Google Calendar, and your Google events appear in the Daydial calendar.'), h('button', { class: 'quiet', onclick: async () => { try { await api('DELETE', '/google'); state.user.google.connected = false; resetGoogle(); state.render(); toast('Google Calendar disconnected'); } catch (e) { toast(e.message); } } }, 'Disconnect')]
        : [h('p', null, g.needsReconnect ? 'Google ended the connection. Connect again to keep syncing.' : 'Copy your tasks to Google Calendar and see your Google events here.'), h('a', { class: 'button primary', href: '/api/google/connect' }, 'Connect Google Calendar')]),
    part('Your details', h('form', { novalidate: true, onsubmit: onSubmit(async (v) => saved('Details saved')(await api('PATCH', '/me', profileData(v)))) }, profileFields(u), error(), h('footer', null, h('button', { class: 'primary', type: 'submit' }, 'Save details')))),
    part('Password', h('form', { novalidate: true, onsubmit: onSubmit(async (v, form) => { await api('POST', '/me/password', v); form.reset(); toast('Password changed. Other devices were signed out.'); }) },
      h('div', { class: 'cols' }, field('Current password', input('current', { type: 'password', autocomplete: 'current-password' })), field('New password', input('password', { type: 'password', id: 'new-pass', autocomplete: 'new-password' }), 'At least 8 characters')), error(), h('footer', null, h('button', { class: 'primary', type: 'submit' }, 'Change password')))),
    part('Delete account', h('p', null, 'This deletes your account and every task. It cannot be undone.'), h('form', { novalidate: true, onsubmit: onSubmit(async (v) => { await api('DELETE', '/me', v); state.user = null; state.tasks = []; location.hash = '#/signup'; state.render(); toast('Account deleted'); }) },
      h('div', { class: 'cols' }, field('Your password', input('password', { type: 'password', id: 'del-pass', autocomplete: 'current-password' }))), error(), h('footer', null, h('button', { class: 'danger', type: 'submit' }, 'Delete account')))));
}
