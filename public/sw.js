// Android Chrome installs the tracker as an app only when a service worker handles page loads.
// Nothing is cached: tasks and sessions always come from the server, and a page opened
// without a connection shows a short offline message instead of the browser's error page.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const offlinePage = `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="#17372f"><title>fabrIQ Setup Tracker</title></head>
<body style="margin:0;min-height:100dvh;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:16px;padding:24px;box-sizing:border-box;text-align:center;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f6f7f4;color:#23342e">
<h1 style="margin:0;font-size:28px;letter-spacing:-.04em">You’re offline.</h1>
<p style="margin:0;color:#768078">Connect to the internet to open the tracker.</p>
<a href="/" style="background:#173d32;color:#fff;border-radius:7px;padding:10px 14px;font-size:14px;text-decoration:none">Try again</a>
</body></html>`;

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.mode !== 'navigate' || new URL(request.url).pathname.startsWith('/api/')) return;
  event.respondWith(fetch(request).catch(() => new Response(offlinePage, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
