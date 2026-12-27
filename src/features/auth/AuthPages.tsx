import { useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2, Lock, Mail, MailCheck, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Logo } from '@/components/layout/Logo'
import { useAuth } from '@/hooks/useAuth'
import { friendlyError } from '@/lib/errors'
import { supabase } from '@/lib/supabase'
import { breachCount, breachMessage } from '@/lib/pwned'

export function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* The house itself: the logo's shapes at wall size. */}
      <div className="relative hidden overflow-hidden bg-[#1f5d45] p-12 text-[#eef5ef] lg:block" aria-hidden="true">
        <p className="title max-w-[15ch] text-[2.75rem] leading-[1.08]">Rent, bills and chores, square between housemates.</p>
        <svg viewBox="0 0 400 260" className="absolute inset-x-0 bottom-0 w-full" preserveAspectRatio="xMidYMax meet">
          <path d="M40 130 200 20l160 110v130H40z" fill="#eef5ef" />
          <path d="M165 260v-78a35 35 0 0 1 70 0v78z" fill="#e0a03a" />
          <circle cx="222" cy="222" r="4" fill="#1f5d45" />
        </svg>
      </div>
      <div className="flex flex-col px-5 py-8 sm:px-10 lg:justify-center lg:px-20">
        <div className="mx-auto w-full max-w-sm">
          <Logo className="mb-12" />
          <h1 className="title text-[1.625rem] leading-tight">{title}</h1>
          {subtitle && <div className="mt-1.5 text-sm text-muted-foreground">{subtitle}</div>}
          <div className="mt-7">{children}</div>
          {footer && <div className="mt-8 border-t pt-5 text-sm text-muted-foreground">{footer}</div>}
        </div>
      </div>
    </div>
  )
}

function FieldError({ msg }: { msg?: string }) {
  return msg ? <p className="text-xs text-destructive">{msg}</p> : null
}

function IconInput({ icon: Icon, id, ...props }: { icon: typeof Mail; id: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="relative">
      <Icon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input id={id} className="h-10 pl-8" {...props} />
    </div>
  )
}

/** Only allow in-app return paths, never an external URL. */
function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/'
}

const passwordRules = z
  .string()
  .min(8, 'Use at least 8 characters')
  .regex(/[A-Za-z]/, 'Include a letter')
  .regex(/\d/, 'Include a number')

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
})

export function LoginPage() {
  const { session, loading } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const form = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema), defaultValues: { email: params.get('email') ?? '', password: '' } })
  const [error, setError] = useState<string | null>(null)

  if (!loading && session) return <Navigate to={next} replace />

  const submit = form.handleSubmit(async (v) => {
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email: v.email, password: v.password })
    if (error) {
      setError(friendlyError(error))
      return
    }
    navigate(next, { replace: true })
  })

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to your shared house."
      footer={
        <>
          New here?{' '}
          <Link to={`/signup${params.toString() ? `?${params}` : ''}`} className="font-medium text-primary hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <IconInput icon={Mail} id="email" type="email" autoComplete="email" {...form.register('email')} />
          <FieldError msg={form.formState.errors.email?.message} />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link to="/auth/reset" className="text-xs text-primary hover:underline">
              Forgot password?
            </Link>
          </div>
          <IconInput icon={Lock} id="password" type="password" autoComplete="current-password" {...form.register('password')} />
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

const signupSchema = z
  .object({
    full_name: z.string().trim().min(1, 'Your name is required').max(120),
    email: z.string().trim().email('Enter a valid email'),
    password: passwordRules,
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] })

export function SignupPage() {
  const { session, loading } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const [sentTo, setSentTo] = useState<string | null>(null)
  const form = useForm<z.infer<typeof signupSchema>>({
    resolver: zodResolver(signupSchema),
    defaultValues: { full_name: '', email: params.get('email') ?? '', password: '', confirm: '' },
  })

  if (!loading && session) return <Navigate to={next} replace />

  if (sentTo) {
    return (
      <AuthLayout title="Check your email" subtitle={<>We sent a confirmation link to <strong className="text-foreground">{sentTo}</strong>.</>}>
        <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3 text-sm">
          <MailCheck className="mt-0.5 size-5 shrink-0 text-primary" />
          <p>Open the link on this device to finish setting up. {next !== '/' && 'You’ll come straight back to your invitation.'}</p>
        </div>
        <Button asChild variant="outline" className="mt-4 w-full">
          <Link to={`/login?${params}`}>Back to sign in</Link>
        </Button>
      </AuthLayout>
    )
  }

  const submit = form.handleSubmit(async (v) => {
    const breaches = await breachCount(v.password)
    if (breaches) {
      form.setError('password', { message: breachMessage(breaches) })
      return
    }
    const { data, error } = await supabase.auth.signUp({
      email: v.email,
      password: v.password,
      options: { data: { full_name: v.full_name }, emailRedirectTo: `${window.location.origin}${next}` },
    })
    if (error) {
      toast.error(friendlyError(error))
      return
    }
    if (data.session) navigate(next, { replace: true })
    else setSentTo(v.email)
  })

  return (
    <AuthLayout
      title="Create your account"
      subtitle="One account per housemate. You’ll join or create your house next."
      footer={
        <>
          Already have an account?{' '}
          <Link to={`/login${params.toString() ? `?${params}` : ''}`} className="font-medium text-primary hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="full_name">Your name</Label>
          <IconInput icon={UserRound} id="full_name" autoComplete="name" {...form.register('full_name')} />
          <FieldError msg={form.formState.errors.full_name?.message} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <IconInput icon={Mail} id="email" type="email" autoComplete="email" {...form.register('email')} />
          <FieldError msg={form.formState.errors.email?.message} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <IconInput icon={Lock} id="password" type="password" autoComplete="new-password" {...form.register('password')} />
          <FieldError msg={form.formState.errors.password?.message ?? undefined} />
          {!form.formState.errors.password && <p className="text-xs text-muted-foreground">At least 8 characters, with a letter and a number.</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="confirm">Confirm password</Label>
          <IconInput icon={Lock} id="confirm" type="password" autoComplete="new-password" {...form.register('confirm')} />
          <FieldError msg={form.formState.errors.confirm?.message} />
        </div>
        <Button type="submit" className="h-10 w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Loader2 className="animate-spin" />} Create account
        </Button>
      </form>
    </AuthLayout>
  )
}

export function ResetRequestPage() {
  const [sent, setSent] = useState(false)
  const form = useForm<{ email: string }>({ resolver: zodResolver(z.object({ email: z.string().trim().email('Enter a valid email') })), defaultValues: { email: '' } })
  const submit = form.handleSubmit(async ({ email }) => {
    // Same message either way, so the page never reveals which emails have accounts.
    await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/auth/update-password` })
    setSent(true)
  })
  return (
    <AuthLayout title="Reset password" subtitle="We’ll email you a link to choose a new password.">
      {sent ? (
        <div className="space-y-4 text-sm">
          <p>If an account exists for that address, a reset link is on its way. It expires after a short time.</p>
          <Button asChild variant="outline" className="w-full">
            <Link to="/login">Back to sign in</Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <IconInput icon={Mail} id="email" type="email" autoComplete="email" {...form.register('email')} />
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

const newPasswordSchema = z
  .object({ password: passwordRules, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] })

export function UpdatePasswordPage() {
  const { session, loading, needsMfa } = useAuth()
  const navigate = useNavigate()
  const form = useForm<z.infer<typeof newPasswordSchema>>({ resolver: zodResolver(newPasswordSchema), defaultValues: { password: '', confirm: '' } })

  if (loading) return null
  // With two-step login on, Supabase only lets the password change after the code.
  if (session && needsMfa) return <Navigate to="/auth/mfa?next=%2Fauth%2Fupdate-password" replace />
  if (!session) {
    return (
      <AuthLayout title="Link expired" subtitle="This reset link is invalid or has expired.">
        <Button asChild className="w-full">
          <Link to="/auth/reset">Request a new link</Link>
        </Button>
      </AuthLayout>
    )
  }

  const submit = form.handleSubmit(async (v) => {
    const breaches = await breachCount(v.password)
    if (breaches) {
      form.setError('password', { message: breachMessage(breaches) })
      return
    }
    const { error } = await supabase.auth.updateUser({ password: v.password })
    if (error) {
      toast.error(friendlyError(error))
      return
    }
    toast.success('Password updated')
    navigate('/', { replace: true })
  })

  return (
    <AuthLayout title="Choose a new password">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="password">New password</Label>
          <IconInput icon={Lock} id="password" type="password" autoComplete="new-password" {...form.register('password')} />
          <FieldError msg={form.formState.errors.password?.message} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="confirm">Confirm password</Label>
          <IconInput icon={Lock} id="confirm" type="password" autoComplete="new-password" {...form.register('confirm')} />
          <FieldError msg={form.formState.errors.confirm?.message} />
        </div>
        <Button type="submit" className="h-10 w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Loader2 className="animate-spin" />} Update password
        </Button>
      </form>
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
