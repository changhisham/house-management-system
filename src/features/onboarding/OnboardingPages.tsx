import { useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { Home, Link2, Loader2, LogOut, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/hooks/useAuth'
import { useHousehold } from '@/hooks/useHousehold'
import { formatDate } from '@/lib/dates'
import { friendlyError } from '@/lib/errors'
import { supabase } from '@/lib/supabase'
import { AuthLayout } from '@/features/auth/AuthPages'

const createSchema = z.object({
  name: z.string().trim().min(1, 'Give your house a name').max(80),
  address: z.string().trim().max(300).optional(),
})

/** Signed in but not in a household yet: create one, or wait for an invite link. */
export function WelcomePage() {
  const { profile, signOut, session } = useAuth()
  const { household, isLoading } = useHousehold()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [mode, setMode] = useState<'choose' | 'create'>('choose')
  const form = useForm<z.infer<typeof createSchema>>({ resolver: zodResolver(createSchema), defaultValues: { name: '', address: '' } })

  if (isLoading) return null
  if (household) return <Navigate to="/" replace />

  const submit = form.handleSubmit(async (v) => {
    const { error } = await supabase.rpc('create_household', { p_name: v.name, p_address: v.address || null })
    if (error) {
      toast.error(friendlyError(error))
      return
    }
    await qc.invalidateQueries({ queryKey: ['household'] })
    toast.success('Your house is ready. Invite your housemates next.')
    navigate('/members', { replace: true })
  })

  const firstName = profile?.full_name?.split(' ')[0]

  return (
    <AuthLayout
      title={firstName ? `Hi ${firstName} 👋` : 'Welcome to HomeBase'}
      subtitle="Let’s get your shared house set up."
      footer={
        <button type="button" onClick={() => signOut()} className="inline-flex items-center gap-1.5 hover:text-foreground">
          <LogOut className="size-3.5" /> Sign out of {session?.user.email}
        </button>
      }
    >
      {mode === 'choose' ? (
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setMode('create')}
            className="flex w-full items-start gap-3 rounded-xl border p-4 text-left transition-colors hover:border-primary/50 hover:bg-primary/5"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
              <Home className="size-4" />
            </span>
            <span>
              <span className="block font-medium">Set up our house</span>
              <span className="block text-sm text-muted-foreground">You’ll be the owner and can invite your housemates.</span>
            </span>
          </button>
          <div className="flex items-start gap-3 rounded-xl border border-dashed p-4">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Link2 className="size-4" />
            </span>
            <span>
              <span className="block font-medium">Joining a housemate?</span>
              <span className="block text-sm text-muted-foreground">
                Ask them for your invite link from <em>Housemates → Invite</em>, then open it while signed in as {profile?.email}.
              </span>
            </span>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="name">House name</Label>
            <Input id="name" placeholder="e.g. Taman Desa House" className="h-10" autoFocus {...form.register('name')} />
            {form.formState.errors.name && <p className="text-xs text-destructive">{form.formState.errors.name.message}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="address">Address (optional)</Label>
            <Input id="address" className="h-10" {...form.register('address')} />
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="h-10" onClick={() => setMode('choose')}>
              Back
            </Button>
            <Button type="submit" className="h-10 flex-1" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Loader2 className="animate-spin" />} Create house
            </Button>
          </div>
        </form>
      )}
    </AuthLayout>
  )
}

interface Preview {
  household_name: string
  invited_by_name: string
  email: string
  expires_at: string
  status: 'pending' | 'accepted' | 'expired' | 'revoked'
}

export function AcceptInvitePage() {
  const { token = '' } = useParams()
  const { session, loading, profile } = useAuth()
  const { household } = useHousehold()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)

  const preview = useQuery({
    queryKey: ['invite-preview', token],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('invitation_preview', { p_token: token })
      if (error) throw error
      return ((data as Preview[]) ?? [])[0] ?? null
    },
  })

  if (loading || preview.isLoading) {
    return (
      <AuthLayout title="Checking your invitation…">
        <Loader2 className="mx-auto size-6 animate-spin text-primary" />
      </AuthLayout>
    )
  }

  const p = preview.data
  if (!p || p.status !== 'pending') {
    const msg = !p
      ? 'This link isn’t valid. Check you copied all of it.'
      : p.status === 'accepted'
        ? 'This invitation has already been used.'
        : p.status === 'expired'
          ? 'This invitation has expired. Ask your housemate for a new link.'
          : 'This invitation was cancelled. Ask your housemate for a new link.'
    return (
      <AuthLayout title="Invitation unavailable" subtitle={msg}>
        <Button asChild className="w-full">
          <Link to="/">Go to HomeBase</Link>
        </Button>
      </AuthLayout>
    )
  }

  const next = `/invite/${token}`
  const wrongAccount = session && profile && profile.email !== p.email

  const accept = async () => {
    setBusy(true)
    const { error } = await supabase.rpc('accept_invitation', { p_token: token })
    setBusy(false)
    if (error) {
      toast.error(friendlyError(error))
      return
    }
    await qc.invalidateQueries({ queryKey: ['household'] })
    toast.success(`Welcome to ${p.household_name}!`)
    navigate('/', { replace: true })
  }

  return (
    <AuthLayout
      title={`Join ${p.household_name}`}
      subtitle={
        <>
          {p.invited_by_name} invited <strong className="text-foreground">{p.email}</strong>. Expires {formatDate(p.expires_at)}.
        </>
      }
    >
      <div className="mb-4 flex items-center gap-3 rounded-xl border bg-muted/30 p-3">
        <span className="flex size-9 items-center justify-center rounded-lg bg-primary/12 text-primary">
          <Users className="size-4" />
        </span>
        <p className="text-sm">Share bills, rent, chores and house updates with your housemates.</p>
      </div>
      {!session ? (
        <div className="grid gap-2">
          <Button asChild className="h-10">
            <Link to={`/signup?next=${encodeURIComponent(next)}&email=${encodeURIComponent(p.email)}`}>Create account to join</Link>
          </Button>
          <Button asChild variant="outline" className="h-10">
            <Link to={`/login?next=${encodeURIComponent(next)}&email=${encodeURIComponent(p.email)}`}>I already have an account</Link>
          </Button>
        </div>
      ) : wrongAccount ? (
        <div className="space-y-3 text-sm">
          <p className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-warning">
            You’re signed in as {profile?.email}. This invitation is for {p.email}.
          </p>
          <Button variant="outline" className="w-full" onClick={() => supabase.auth.signOut()}>
            Sign out and switch account
          </Button>
        </div>
      ) : household ? (
        <p className="text-sm text-muted-foreground">You already belong to {household.name}. Leave it in Settings before joining another house.</p>
      ) : (
        <Button className="h-10 w-full" onClick={accept} disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Join {p.household_name}
        </Button>
      )}
    </AuthLayout>
  )
}
