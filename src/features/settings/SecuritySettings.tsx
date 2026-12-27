import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, KeyRound, Loader2, ShieldCheck, ShieldOff, Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { StatusBadge } from '@/components/common/display'
import { LoadingState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useOnline } from '@/hooks/useOnline'
import { formatDate } from '@/lib/dates'
import { friendlyError } from '@/lib/errors'
import { isSixDigits, listTotpFactors, removeTotp, startTotpSetup, verifyTotp } from '@/lib/mfa'

function SetupDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const [setup, setSetup] = useState<{ factorId: string; qrCode: string; secret: string } | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const reset = () => {
    setSetup(null)
    setCode('')
    setError(null)
    setCopied(false)
  }
  const start = async () => {
    setBusy(true)
    setError(null)
    try {
      setSetup(await startTotpSetup('HomeBase'))
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }
  const confirm = async () => {
    if (!setup || !isSixDigits(code)) return setError('Enter the 6-digit code shown in your app.')
    setBusy(true)
    setError(null)
    try {
      await verifyTotp(setup.factorId, code)
      toast.success('Two-step login is on. You’ll be asked for a code when you sign in.')
      onDone()
      onOpenChange(false)
      reset()
    } catch (e) {
      const msg = friendlyError(e)
      setError(/invalid|expired/i.test(msg) ? 'That code didn’t match. Use the newest code, and check your phone’s clock is set automatically.' : msg)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) { onOpenChange(o); if (!o) reset() } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Turn on two-step login</DialogTitle>
          <DialogDescription>You’ll need an authenticator app such as Google Authenticator, Microsoft Authenticator or Authy.</DialogDescription>
        </DialogHeader>
        {!setup ? (
          <div className="space-y-3 text-sm">
            <p className="flex gap-2"><Smartphone className="mt-0.5 size-4 shrink-0 text-primary" /> Each time you sign in, after your password you’ll enter a 6-digit code from the app.</p>
            <p className="flex gap-2"><KeyRound className="mt-0.5 size-4 shrink-0 text-primary" /> Turn on cloud backup in your authenticator app, so a new phone doesn’t lock you out.</p>
          </div>
        ) : (
          <div className="space-y-4">
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>In your authenticator app, add an account and scan this code.</li>
              <li>Enter the 6-digit code it shows.</li>
            </ol>
            <div className="flex justify-center rounded-xl bg-white p-3">
              <img src={setup.qrCode} alt="QR code for your authenticator app" className="size-44" />
            </div>
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">Can’t scan? Enter this key instead:</p>
              <div className="flex gap-2">
                <code className="flex-1 truncate rounded-md border bg-muted/40 px-2 py-1.5 text-xs tabular">{setup.secret}</code>
                <Button size="icon" variant="outline" className="size-8" aria-label="Copy key" onClick={() => { void navigator.clipboard.writeText(setup.secret); setCopied(true) }}>{copied ? <Check /> : <Copy />}</Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mfa-setup-code">6-digit code</Label>
              <Input id="mfa-setup-code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="123 456" className="text-center text-lg tracking-[0.3em] tabular" value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))} autoFocus />
            </div>
          </div>
        )}
        {error && <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => { onOpenChange(false); reset() }} disabled={busy}>Cancel</Button>
          {!setup ? (
            <Button onClick={start} disabled={busy}>{busy && <Loader2 className="animate-spin" />} Continue</Button>
          ) : (
            <Button onClick={confirm} disabled={busy || !isSixDigits(code)}>{busy && <Loader2 className="animate-spin" />} Turn on</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function SecuritySettings() {
  const { session } = useAuth()
  const online = useOnline()
  const qc = useQueryClient()
  const [setupOpen, setSetupOpen] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const key = ['mfa-factors', session?.user.id]
  const factors = useQuery({ queryKey: key, enabled: Boolean(session), queryFn: listTotpFactors })
  const verified = (factors.data ?? []).filter((f) => f.status === 'verified')
  const refresh = () => void qc.invalidateQueries({ queryKey: key })

  return (
    <div className="max-w-xl space-y-4">
      <Card className="gap-4 p-5">
        <div className="flex items-start gap-3">
          <span className={verified.length ? 'flex size-10 shrink-0 items-center justify-center rounded-xl bg-success/10 text-success' : 'flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground'}>
            {verified.length ? <ShieldCheck className="size-5" /> : <ShieldOff className="size-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-semibold">Two-step login</h3>
              <StatusBadge status={verified.length ? 'on' : 'off'} label={verified.length ? 'On' : 'Off'} tone={verified.length ? 'green' : 'gray'} />
            </div>
            <p className="text-sm text-muted-foreground">Optional. After your password, you also enter a code from an authenticator app, so a stolen password alone can’t open your account.</p>
          </div>
        </div>
        {factors.isLoading ? (
          <LoadingState rows={1} />
        ) : verified.length ? (
          <ul className="divide-y rounded-lg border">
            {verified.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                <Smartphone className="size-4 text-muted-foreground" />
                <span className="flex-1">Authenticator app <span className="block text-xs text-muted-foreground">Added {formatDate(f.created_at)}</span></span>
                <Button size="sm" variant="outline" disabled={!online} onClick={() => setRemoving(f.id)}>Turn off</Button>
              </li>
            ))}
          </ul>
        ) : (
          <Button className="self-start" disabled={!online} onClick={() => setSetupOpen(true)}><ShieldCheck /> Turn on two-step login</Button>
        )}
      </Card>
      <p className="px-1 text-xs text-muted-foreground">Lost the phone with your authenticator app? The person who manages HomeBase can remove your two-step login in the Supabase dashboard (Authentication → Users), and you can set it up again.</p>
      <SetupDialog open={setupOpen} onOpenChange={setSetupOpen} onDone={refresh} />
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Turn off two-step login?"
        description="Signing in will only need your password again."
        confirmLabel="Turn off"
        destructive
        onConfirm={async () => {
          try {
            await removeTotp(removing!)
            toast.success('Two-step login is off')
            refresh()
          } catch (e) {
            toast.error(friendlyError(e))
            throw e
          }
        }}
      />
    </div>
  )
}
