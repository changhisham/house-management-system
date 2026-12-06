import { useEffect, useState } from 'react'
import { BellOff, BellRing, Download, Loader2, Send, Share, Smartphone, SquarePlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { useHousehold } from '@/hooks/useHousehold'
import { rpc, useMut } from '@/hooks/useData'
import { useOnline } from '@/hooks/useOnline'
import { friendlyError } from '@/lib/errors'
import { promptInstall, useInstallState } from '@/lib/install'
import { currentSubscription, disablePush, enablePush, pushSupport } from '@/lib/push'
import type { NotificationCategory } from '@/lib/types'
import { CATEGORIES, CATEGORY_KEYS, useNotificationsKey } from './api'

export function IosInstallSteps({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Add HomeBase to your Home Screen</DialogTitle>
          <DialogDescription>On iPhone and iPad, installing is also what allows push notifications (iOS 16.4 or later).</DialogDescription>
        </DialogHeader>
        <ol className="space-y-3 text-sm">
          <li className="flex items-center gap-3"><span className="flex size-8 items-center justify-center rounded-lg bg-muted"><Share className="size-4" /></span> Open this page in <strong>Safari</strong> and tap <strong>Share</strong>.</li>
          <li className="flex items-center gap-3"><span className="flex size-8 items-center justify-center rounded-lg bg-muted"><SquarePlus className="size-4" /></span> Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
          <li className="flex items-center gap-3"><span className="flex size-8 items-center justify-center rounded-lg bg-muted"><Smartphone className="size-4" /></span> Open HomeBase from your Home Screen and turn on notifications here.</li>
        </ol>
      </DialogContent>
    </Dialog>
  )
}

export function InstallCard() {
  const state = useInstallState()
  const [ios, setIos] = useState(false)
  if (state === 'installed' || state === 'unavailable') return null
  return (
    <Card className="flex-row items-center gap-3 p-4">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Download className="size-4" /></span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">Install HomeBase</p>
        <p className="text-muted-foreground">Opens like an app, works offline for reading, and can get push notifications.</p>
      </div>
      <Button size="sm" onClick={() => (state === 'prompt' ? void promptInstall() : setIos(true))}>{state === 'ios' ? 'How' : 'Install'}</Button>
      <IosInstallSteps open={ios} onOpenChange={setIos} />
    </Card>
  )
}

function DevicePush() {
  const { householdId } = useHousehold()
  const online = useOnline()
  const [subscribed, setSubscribed] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [ios, setIos] = useState(false)
  const support = pushSupport()

  useEffect(() => {
    void currentSubscription().then((s) => setSubscribed(Boolean(s))).catch(() => setSubscribed(false))
  }, [])

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true)
    try {
      await fn()
      toast.success(ok)
      setSubscribed(Boolean(await currentSubscription()))
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  const message: Record<string, string> = {
    unconfigured: 'Push isn’t set up for this HomeBase yet. In-app notifications still work.',
    unsupported: 'This browser doesn’t support push notifications. In-app notifications still work.',
    denied: 'Notifications are blocked for this site. Allow them in your browser’s site settings, then come back.',
    'needs-install': 'On iPhone and iPad, push works once HomeBase is added to your Home Screen.',
  }

  return (
    <Card className="gap-3 p-5">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">{subscribed ? <BellRing className="size-4" /> : <BellOff className="size-4" />}</span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">Push on this device</h3>
          <p className="text-sm text-muted-foreground">
            {support !== 'supported' ? message[support] : subscribed ? 'This device gets push notifications, even when HomeBase is closed.' : 'Get notified on this device even when HomeBase is closed.'}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {support === 'supported' && (subscribed ? (
          <Button variant="outline" disabled={busy || !online} onClick={() => run(disablePush, 'Push turned off on this device')}>{busy ? <Loader2 className="animate-spin" /> : <BellOff />} Turn off on this device</Button>
        ) : (
          <Button disabled={busy || !online || subscribed === null} onClick={() => run(() => enablePush(householdId), 'Push turned on for this device')}>{busy ? <Loader2 className="animate-spin" /> : <BellRing />} Turn on push</Button>
        ))}
        {support === 'needs-install' && <Button variant="outline" onClick={() => setIos(true)}><SquarePlus /> How to add to Home Screen</Button>}
        <Button variant="ghost" disabled={busy || !online} onClick={() => run(() => rpc('send_test_notification', { p_household: householdId }).then(() => undefined), 'Test sent. Check the bell' + (subscribed ? ' and your device' : ''))}><Send /> Send a test</Button>
      </div>
      <IosInstallSteps open={ios} onOpenChange={setIos} />
    </Card>
  )
}

function Categories() {
  const { householdId, me, refetch } = useHousehold()
  const online = useOnline()
  const key = useNotificationsKey()
  const [muted, setMuted] = useState<NotificationCategory[]>([])
  const [pushOff, setPushOff] = useState<NotificationCategory[]>([])
  useEffect(() => {
    setMuted(me?.notification_prefs?.muted ?? [])
    setPushOff(me?.notification_prefs?.push_off ?? [])
  }, [me?.notification_prefs])
  const save = useMut<{ muted: NotificationCategory[]; pushOff: NotificationCategory[] }>(
    (v) => rpc('set_notification_prefs', { p_household: householdId, p_muted: v.muted, p_push_off: v.pushOff }),
    { invalidate: [['household'], key], success: 'Saved', onSuccess: refetch },
  )
  const toggle = (list: NotificationCategory[], c: NotificationCategory, on: boolean) => (on ? list.filter((x) => x !== c) : [...new Set([...list, c])])
  const change = (nextMuted: NotificationCategory[], nextPushOff: NotificationCategory[]) => {
    setMuted(nextMuted)
    setPushOff(nextPushOff)
    save.mutate({ muted: nextMuted, pushOff: nextPushOff })
  }

  return (
    <Card className="gap-0 overflow-hidden p-0">
      <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-6 border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground">
        <span>What to tell me about</span><span className="w-12 text-center">In app</span><span className="w-12 text-center">Push</span>
      </div>
      <ul className="divide-y">
        {CATEGORY_KEYS.map((c) => {
          const meta = CATEGORIES[c]
          const Icon = meta.icon
          const inApp = !muted.includes(c)
          return (
            <li key={c} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-6 px-4 py-3">
              <span className="flex min-w-0 items-start gap-3">
                <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0"><span className="block text-sm font-medium">{meta.label}</span><span className="block text-xs text-muted-foreground">{meta.hint}</span></span>
              </span>
              <span className="flex w-12 justify-center"><Switch aria-label={`${meta.label} in the app`} checked={inApp} disabled={!online || save.isPending} onCheckedChange={(on) => change(toggle(muted, c, on), pushOff)} /></span>
              <span className="flex w-12 justify-center"><Switch aria-label={`${meta.label} as push`} checked={inApp && !pushOff.includes(c)} disabled={!online || save.isPending || !inApp} onCheckedChange={(on) => change(muted, toggle(pushOff, c, on))} /></span>
            </li>
          )
        })}
      </ul>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">These are just for you. You’re never notified about things you did yourself.</p>
    </Card>
  )
}

export function NotificationSettings() {
  return (
    <div className="max-w-2xl space-y-4">
      <InstallCard />
      <DevicePush />
      <Categories />
    </div>
  )
}
