import { useEffect, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Loader2, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/hooks/useAuth'
import { friendlyError } from '@/lib/errors'
import { isSixDigits, listTotpFactors, verifyTotp } from '@/lib/mfa'
import { AuthLayout } from './AuthPages'

const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/')

/** Second sign-in step for people who turned on two-step login. */
export default function MfaPage() {
  const { session, loading, needsMfa, signOut } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const [code, setCode] = useState('')
  const [factorId, setFactorId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!session || !needsMfa) return
    listTotpFactors()
      .then((f) => setFactorId(f.find((x) => x.status === 'verified')?.id ?? null))
      .catch((e) => setError(friendlyError(e)))
  }, [session, needsMfa])

  if (loading) return null
  if (!session) return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />
  if (!needsMfa) return <Navigate to={next} replace />

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!factorId || !isSixDigits(code)) return setError('Enter the 6-digit code from your authenticator app.')
    setBusy(true)
    setError(null)
    try {
      await verifyTotp(factorId, code)
      navigate(next, { replace: true })
    } catch (err) {
      const msg = friendlyError(err)
      setError(/invalid|expired/i.test(msg) ? 'That code didn’t work. Check the time on your phone and try the newest code.' : msg)
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout title="Two-step login" subtitle="Open your authenticator app and enter the 6-digit code for HomeBase.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="flex justify-center"><span className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><ShieldCheck className="size-6" /></span></div>
        <div className="space-y-1.5">
          <Label htmlFor="mfa-code">Code</Label>
          <Input
            id="mfa-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={7}
            placeholder="123 456"
            className="h-12 text-center text-xl tracking-[0.4em] tabular"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))}
          />
        </div>
        {error && <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</p>}
        <Button type="submit" className="h-10 w-full" disabled={busy || !factorId}>{busy && <Loader2 className="animate-spin" />} Verify</Button>
        <Button type="button" variant="ghost" className="w-full" onClick={() => void signOut()}>Use a different account</Button>
        <p className="text-center text-xs text-muted-foreground">Lost your phone? Ask the person who manages HomeBase to reset your two-step login.</p>
      </form>
    </AuthLayout>
  )
}
