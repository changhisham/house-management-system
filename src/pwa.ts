/**
 * Service worker registration. The worker precaches only the static app
 * shell (HTML/JS/CSS/icons). Supabase API, auth and storage requests are
 * NetworkOnly, so financial and personal data is never written to the
 * Cache Storage. While offline the shell loads and React Query serves
 * whatever is already in memory; all writes are blocked (see useMut).
 */
import { registerSW } from 'virtual:pwa-register'
import { toast } from 'sonner'

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return
  const update = registerSW({
    onNeedRefresh() {
      toast('A new version of HomeBase is available', {
        duration: Infinity,
        action: { label: 'Reload', onClick: () => update(true) },
      })
    },
    onOfflineReady() {
      toast.success('HomeBase is ready to open offline (read-only shell).')
    },
  })
}
