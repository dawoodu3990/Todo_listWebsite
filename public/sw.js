self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* show the default text */ }
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || 'Daydial', {
      body: d.body || 'You have tasks waiting.', tag: d.tag, renotify: Boolean(d.tag), icon: '/icon-192.png', data: { taskId: d.taskId },
      actions: d.taskId ? [{ action: 'done', title: 'Mark done' }] : [],
    }),
    tellPages(),
  ]));
});

const tellPages = async () => { for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage('refresh'); };

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const id = e.notification.data?.taskId;
  e.waitUntil((async () => {
    if (e.action === 'done' && id) {
      const r = await fetch(`/api/tasks/${id}/done`, { method: 'POST', headers: { 'x-daydial': '1' } }).catch(() => null);
      if (r?.ok) return tellPages();
    }
    const url = id ? `/#/task/${id}` : '/';
    const [page] = await self.clients.matchAll({ type: 'window' });
    if (!page) return self.clients.openWindow(url);
    await page.focus();
    page.postMessage({ open: id });
  })());
});
