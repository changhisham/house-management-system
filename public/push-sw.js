/* HomeBase push handlers, imported into the generated service worker. */
/* eslint-disable no-restricted-globals */

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'HomeBase', body: event.data ? event.data.text() : '' }
  }
  const title = data.title || 'HomeBase'
  const options = {
    body: data.body || '',
    icon: '/pwa-192x192.png',
    badge: '/pwa-64x64.png',
    tag: data.tag || undefined,
    data: { url: data.url || '/' },
  }
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options)
      if (typeof data.unread === 'number' && self.navigator.setAppBadge) {
        await self.navigator.setAppBadge(data.unread).catch(() => undefined)
      }
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin)
  // Only ever open pages of this app.
  if (target.origin !== self.location.origin) return
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
          await client.focus()
          if ('navigate' in client) return client.navigate(target.href)
          return
        }
      }
      return self.clients.openWindow(target.href)
    })(),
  )
})
