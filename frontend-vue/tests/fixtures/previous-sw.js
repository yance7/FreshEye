const PREVIOUS_CACHE = 'fresheye-vue-v3'

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(PREVIOUS_CACHE)
    await cache.put(
      new URL('/private-user-image.jpg', self.registration.scope),
      new Response('fixture-only previous-cache entry', { headers: { 'Content-Type': 'image/jpeg' } })
    )
    await cache.put(
      new URL('/favicon.svg', self.registration.scope),
      new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { headers: { 'Content-Type': 'image/svg+xml' } })
    )
    await cache.put(
      new URL('/sample-report.html', self.registration.scope),
      new Response('<h1>Previous sample report</h1>', { headers: { 'Content-Type': 'text/html' } })
    )
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})
