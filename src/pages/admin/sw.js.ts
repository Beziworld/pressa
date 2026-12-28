import type { APIRoute } from 'astro';
import { siteUrl } from '@/core/render';
import { t } from '@/core/i18n';

/** The worker shows notifications, and a sentence instead of an error of the browser when there is no connection. It keeps no screens, because they would grow old. */
export const GET: APIRoute = () =>
  new Response(
    `const words = ${JSON.stringify({ title: t('Brak połączenia'), text: t('Panel wróci, gdy wróci internet. Tekst, który piszesz w otwartym edytorze, jest bezpieczny.'), again: t('Spróbuj ponownie') }).replace(/</g, '\\u003c')};
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>' + words.title + '</title><body style="font:17px/1.6 system-ui;max-width:32rem;margin:18vh auto;padding:0 20px"><h1>' + words.title + '</h1><p>' + words.text + '</p><button onclick="location.reload()" style="font:inherit;padding:10px 18px">' + words.again + '</button></body>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data.json(); } catch { /* A message that cannot be read still has to show something. */ }
  event.waitUntil(self.registration.showNotification(data.title || 'Pressa', { body: data.body || '', tag: data.tag || undefined, icon: 'admin/app-icon?size=192', badge: 'admin/app-icon?size=192', data: { url: data.url || '/admin' } }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = self.registration.scope + event.notification.data.url.replace(/^\\/admin/, '');
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => { const open = list.find((client) => client.url === url); return open ? open.focus() : self.clients.openWindow(url); }));
});
`,
    {
      headers: {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Service-Worker-Allowed': new URL(siteUrl('/admin')).pathname,
      },
    },
  );
