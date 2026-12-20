const prefix = 'epetacular:' + self.registration.scope + ':'
const version = prefix + '__VERSION__'
const assets = '__ASSETS__'
const base = self.registration.scope

self.addEventListener('install', event => {
  // Reload asset URLs even when the browser still has an older index or CPI snapshot.
  const files = assets.map(name => new Request(new URL(name, base), { cache: 'reload' }))
  event.waitUntil(caches.open(version).then(cache => cache.addAll(files)))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== version) await caches.delete(name)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  url.search = ''
  if (!url.href.startsWith(base)) return
  const name = url.href.slice(base.length) || 'index.html'
  if (!assets.includes(name)) return
  event.respondWith(caches.open(version).then(async cache =>
    await cache.match(new URL(name, base)) ?? fetch(event.request)))
})
