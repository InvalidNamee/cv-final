// Only the acceptance page is controlled. Local services work; external requests are blocked.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', event => {
  const host = new URL(event.request.url).hostname
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) event.respondWith(Promise.resolve(new Response('验收期间禁止外网请求', { status: 503 })))
})
