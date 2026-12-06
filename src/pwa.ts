/**
 * Service worker registration. The worker precaches only the static app
 * shell (HTML/JS/CSS/icons). Supabase API, auth and storage requests are
 * NetworkOnly, so financial and personal data is never written to the
 * Cache Storage. While offline the shell loads and React Query serves
 * whatever is already in memory; all writes are blocked (see useMut).
 */
import { registerSW } from 'virtual:pwa-register'
import { toast } from 'sonner'

const CHECK_EVERY_MS = 30 * 60_000

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return
  const update = registerSW({
    onNeedRefresh() {
      toast('A new version of HomeBase is available', {
        id: 'app-update',
        duration: Infinity,
        action: { label: 'Reload', onClick: () => update(true) },
      })
    },
    onOfflineReady() {
      toast.success('HomeBase is ready to open offline (read-only shell).')
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return
      // Installed apps (especially on iPhone) resume from the background without
      // reloading, so look for a new version when the app comes back and every 30 min.
      const check = () => {
        if (navigator.onLine && !registration.installing) void registration.update().catch(() => undefined)
      }
      setInterval(check, CHECK_EVERY_MS)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check()
      })
    },
  })
}
