import { useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2, Lock, Mail, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Logo } from '@/components/layout/Logo'
import { useAuth } from '@/hooks/useAuth'
import { friendlyError } from '@/lib/errors'
import { supabase } from '@/lib/supabase'

function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="bg-grid relative flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,color-mix(in_oklch,var(--primary)_18%,transparent),transparent_60%)]" />
      <div className="relative w-full max-w-sm">
        <Logo className="mb-8 justify-center" />
        <Card className="glow-teal gap-0 p-6">
          <h1 className="text-lg font-semibold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-5">{children}</div>
        </Card>
        <p className="mt-6 flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
          <ShieldCheck className="size-3.5" /> Access is by administrator invitation only.
        </p>
      </div>
    </div>
  )
}

function FieldError({ msg }: { msg?: string }) {
  return msg ? <p className="text-xs text-destructive">{msg}</p> : null
}

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
})

export function LoginPage() {
  const { session, loading } = useAuth()
  const navigate = useNavigate()
  const form = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } })
  const [error, setError] = useState<string | null>(null)

  if (!loading && session) return <Navigate to="/" replace />

  const submit = form.handleSubmit(async (v) => {
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email: v.email, password: v.password })
    if (error) {
      setError(error.message === 'Invalid login credentials' ? 'Incorrect email or password.' : friendlyError(error))
      return
    }
    navigate('/', { replace: true })
  })

  return (
    <AuthLayout title="Sign in" subtitle="Manage your shared house in one place.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="email" type="email" autoComplete="email" className="h-10 pl-8" {...form.register('email')} />
          </div>
          <FieldError msg={form.formState.errors.email?.message} />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link to="/auth/reset" className="text-xs text-primary hover:underline">
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="password" type="password" autoComplete="current-password" className="h-10 pl-8" {...form.register('password')} />
          </div>
          <FieldError msg={form.formState.errors.password?.message} />
        </div>
        {error && (
          <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" className="h-10 w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Loader2 className="animate-spin" />} Sign in
        </Button>
      </form>
    </AuthLayout>
  )
}

export function ResetRequestPage() {
  const [sent, setSent] = useState(false)
  const form = useForm<{ email: string }>({ resolver: zodResolver(z.object({ email: z.string().trim().email('Enter a valid email') })), defaultValues: { email: '' } })
  const submit = form.handleSubmit(async ({ email }) => {
    // Always show the same message to avoid revealing which emails exist.
    await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/auth/update-password` })
    setSent(true)
  })
  return (
    <AuthLayout title="Reset password" subtitle="We’ll email you a secure link to choose a new password.">
      {sent ? (
        <div className="space-y-4 text-sm">
          <p>If an administrator account exists for that address, a reset link is on its way. The link expires after a short time.</p>
          <Button asChild variant="outline" className="w-full">
            <Link to="/login">Back to sign in</Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" autoComplete="email" className="h-10" {...form.register('email')} />
            <FieldError msg={form.formState.errors.email?.message} />
          </div>
          <Button type="submit" className="h-10 w-full" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting && <Loader2 className="animate-spin" />} Send reset link
          </Button>
          <Link to="/login" className="block text-center text-xs text-muted-foreground hover:text-foreground">
            Back to sign in
          </Link>
        </form>
      )}
    </AuthLayout>
  )
}

const passwordSchema = z
  .object({
    full_name: z.string().trim().max(120).optional(),
    password: z
      .string()
      .min(10, 'Use at least 10 characters')
      .regex(/[A-Za-z]/, 'Include a letter')
      .regex(/\d/, 'Include a number'),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] })

/** Used for both invite acceptance and password recovery. */
export function SetPasswordPage({ mode }: { mode: 'invite' | 'reset' }) {
  const { session, loading, profile, refresh } = useAuth()
  const navigate = useNavigate()
  const form = useForm<z.infer<typeof passwordSchema>>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { full_name: profile?.full_name ?? '', password: '', confirm: '' },
  })

  if (loading) return null
  if (!session) {
    return (
      <AuthLayout title="Link expired" subtitle="This link is invalid or has expired.">
        <Button asChild className="w-full">
          <Link to={mode === 'reset' ? '/auth/reset' : '/login'}>{mode === 'reset' ? 'Request a new link' : 'Go to sign in'}</Link>
        </Button>
      </AuthLayout>
    )
  }

  const submit = form.handleSubmit(async (v) => {
    const { error } = await supabase.auth.updateUser({ password: v.password })
    if (error) {
      toast.error(friendlyError(error))
      return
    }
    if (mode === 'invite') {
      const { error: actErr } = await supabase.rpc('activate_my_profile', { p_full_name: v.full_name || null })
      if (actErr) {
        toast.error(friendlyError(actErr))
        return
      }
    }
    refresh()
    toast.success(mode === 'invite' ? 'Welcome to HomeBase!' : 'Password updated')
    navigate('/', { replace: true })
  })

  return (
    <AuthLayout
      title={mode === 'invite' ? 'Set up your account' : 'Choose a new password'}
      subtitle={mode === 'invite' ? `You’ve been invited as an administrator (${session.user.email}).` : undefined}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {mode === 'invite' && (
          <div className="space-y-1.5">
            <Label htmlFor="full_name">Full name</Label>
            <Input id="full_name" autoComplete="name" className="h-10" {...form.register('full_name')} />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="password">New password</Label>
          <Input id="password" type="password" autoComplete="new-password" className="h-10" {...form.register('password')} />
          <FieldError msg={form.formState.errors.password?.message} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="confirm">Confirm password</Label>
          <Input id="confirm" type="password" autoComplete="new-password" className="h-10" {...form.register('confirm')} />
          <FieldError msg={form.formState.errors.confirm?.message} />
        </div>
        <Button type="submit" className="h-10 w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Loader2 className="animate-spin" />}
          {mode === 'invite' ? 'Activate account' : 'Update password'}
        </Button>
      </form>
    </AuthLayout>
  )
}

export function AccessDenied({ reason }: { reason: 'disabled' | 'no-role' }) {
  const { signOut, session } = useAuth()
  return (
    <AuthLayout
      title={reason === 'disabled' ? 'Account disabled' : 'No access yet'}
      subtitle={
        reason === 'disabled'
          ? 'Your administrator account has been disabled. Contact the house Owner.'
          : `${session?.user.email} has no role assigned. Ask the Owner to assign you a role.`
      }
    >
      <Button variant="outline" className="w-full" onClick={() => signOut()}>
        Sign out
      </Button>
    </AuthLayout>
  )
}

export function MissingConfig() {
  return (
    <AuthLayout title="Configuration required" subtitle="HomeBase can’t reach its backend yet.">
      <p className="text-sm text-muted-foreground">
        Set <code className="rounded bg-muted px-1">VITE_SUPABASE_URL</code> and <code className="rounded bg-muted px-1">VITE_SUPABASE_ANON_KEY</code> in{' '}
        <code className="rounded bg-muted px-1">.env.local</code> (see <code>.env.example</code>) and restart the dev server.
      </p>
    </AuthLayout>
  )
}
