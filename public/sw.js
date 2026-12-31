// Deliberately tiny: when a page can't be reached, show a calm message instead
// of the browser's own error page. It caches nothing — no app code (so a new
// deploy is picked up on the next load) and no care data (so nothing private
// or out of date is left on the device). It also shows reminders, which arrive
// here even when the app is closed.
const OFFLINE_HTML = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>You're offline · MaddieLog</title>
    <style>
      :root { color-scheme: light dark; }
      body {
        margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
        font: 16px/1.5 system-ui, sans-serif; background: #FBFAF6; color: #2B2A25;
      }
      main { max-width: 26rem; padding: 24px; }
      h1 { font-size: 1.75rem; line-height: 1.25; margin: 0 0 8px; }
      p { margin: 0 0 24px; }
      button {
        font: inherit; font-weight: 700; min-height: 44px; padding: 8px 24px;
        border: 0; border-radius: 8px; background: #4F7A5B; color: #FFFFFF;
      }
      @media (prefers-color-scheme: dark) {
        body { background: #1B1D18; color: #F3F1E9; }
        button { background: #7FAE8C; color: #000000; }
      }
    </style>
  </head>
  <body>
    <main>
      <h1>You're offline</h1>
      <p>MaddieLog needs a connection to show and save care records. Please check your connection and try again.</p>
      <button type="button" onclick="location.reload()">Try again</button>
    </main>
  </body>
</html>`;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response(OFFLINE_HTML, {
          status: 503,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })
    )
  );
});

// What the send-reminders function sends. Always shows something, because
// browsers withdraw permission from sites that receive a push and stay silent.
function describeReminder({ kind, dueAt, count = 1, names = [], person }) {
  const forWhom = person ? ` for ${person}` : '';
  const time = dueAt
    ? new Date(dueAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : null;
  const listed = names.join(', ');
  switch (kind) {
    case 'feed':
      return { title: `Feed due${forWhom}`, body: `Due at ${time}.` };
    case 'medication':
      return {
        title: `${count > 1 ? `${count} medications` : 'Medication'} due${forWhom}`,
        body: listed ? `${listed}. Due at ${time}.` : `Due at ${time}.`,
      };
    case 'appointment':
      return {
        title: `Upcoming appointment${forWhom}`,
        body: listed ? `${listed} at ${time}.` : `Starts at ${time}.`,
        path: '/appointments',
      };
    case 'test':
      return { title: 'Test reminder', body: 'Reminders are working on this device.' };
    default:
      return { title: 'MaddieLog reminder', body: 'Open MaddieLog to see what is due.' };
  }
}

self.addEventListener('push', (event) => {
  let reminder = {};
  try {
    reminder = event.data?.json() ?? {};
  } catch {
    // Falls through to the general wording.
  }
  const { title, body, path = '/today' } = describeReminder(reminder);
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icons/icon-192.png',
      // If the same reminder is ever delivered twice, the second replaces the first.
      tag: reminder.tag,
      data: { path },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Left on whatever screen it was showing, so nothing half-typed is lost.
      if (windows.length > 0) return windows[0].focus();
      return self.clients.openWindow(event.notification.data?.path ?? '/today');
    })()
  );
});
