import { useState } from 'react'
import { Check, Copy, Crown, Link2, Loader2, Mail, MessageCircle, MoreVertical, Pencil, Phone, Send, UserMinus, UserPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { MemberAvatar, Money, StatusBadge } from '@/components/common/display'
import { EmptyState, LoadingState } from '@/components/common/states'
import { memberDisplayName, useHousehold } from '@/hooks/useHousehold'
import { useMut, useRows, rpc } from '@/hooks/useData'
import { useOnline } from '@/hooks/useOnline'
import { formatDate, formatRelative } from '@/lib/dates'
import { fromCents, isValidMoneyInput, parseMoneyInput, toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { Invitation, Member } from '@/lib/types'
import { Field, MoneyInput } from '@/features/finance/forms'

const COLORS = ['#2dd4bf', '#a78bfa', '#fbbf24', '#f472b6', '#60a5fa', '#34d399', '#fb923c', '#f87171']

export default function MembersPage() {
  const { household, householdId, members, allMembers, me, isOwner, refetch } = useHousehold()
  const online = useOnline()
  const [inviteOpen, setInviteOpen] = useState(false)
  const [editing, setEditing] = useState<Member | null>(null)
  const [removing, setRemoving] = useState<Member | null>(null)
  const [promoting, setPromoting] = useState<Member | null>(null)
  const [reissue, setReissue] = useState<{ invitation: Invitation; mode: 'link' | 'email' } | null>(null)
  const invitations = useRows<Invitation>(['invitations', householdId], () =>
    supabase.from('household_invitations').select('id,household_id,email,role,expires_at,invited_by,accepted_at,revoked_at,created_at').eq('household_id', householdId).is('accepted_at', null).is('revoked_at', null).order('created_at', { ascending: false }),
    Boolean(householdId),
  )
  const opts = { invalidate: [['household'], ['invitations', householdId]], onSuccess: () => refetch() }
  const revoke = useMut((id: string) => rpc('revoke_invitation', { p_invitation: id }), { ...opts, success: 'Invitation cancelled' })
  const remove = useMut((id: string) => rpc('remove_member', { p_member: id }), { ...opts, success: 'Housemate removed. Their history is kept.' })
  const transfer = useMut((id: string) => rpc('transfer_ownership', { p_household: householdId, p_new_owner: id }), { ...opts, success: 'Ownership transferred' })
  const former = allMembers.filter((m) => m.status === 'left')
  const totalRent = members.reduce((a, m) => a + toCents(m.default_rent_contribution), 0)

  return (
    <>
      <PageHeader
        title="Housemates"
        description={`Everyone living at ${household?.name ?? 'your house'}. All housemates see shared records; the owner manages membership.`}
        actions={isOwner && <Button onClick={() => setInviteOpen(true)} disabled={!online}><UserPlus /> Invite housemate</Button>}
      />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {members.map((m) => (
          <Card key={m.id} className="gap-3 p-4">
            <div className="flex items-start gap-3">
              <MemberAvatar name={memberDisplayName(m)} color={m.color} size="lg" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 truncate font-semibold">
                  {memberDisplayName(m)} {m.id === me?.id && <span className="text-xs font-normal text-muted-foreground">(you)</span>}
                </p>
                {m.profile?.full_name && m.profile.display_name && <p className="truncate text-xs text-muted-foreground">{m.profile.full_name}</p>}
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <StatusBadge status={m.role} label={m.role === 'owner' ? 'Owner' : 'Housemate'} />
                </div>
              </div>
              {(isOwner || m.id === me?.id) && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-sm" variant="ghost" aria-label={`Options for ${memberDisplayName(m)}`} disabled={!online}><MoreVertical /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => setEditing(m)}><Pencil /> {isOwner ? 'Edit rent & colour' : 'Change colour'}</DropdownMenuItem>
                    {isOwner && m.role !== 'owner' && (
                      <>
                        <DropdownMenuItem onClick={() => setPromoting(m)}><Crown /> Make owner</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onClick={() => setRemoving(m)}><UserMinus /> Remove from house</DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            <dl className="grid gap-1.5 text-sm">
              <div className="flex items-center gap-2 text-muted-foreground"><Mail className="size-3.5" /> <a href={`mailto:${m.profile?.email}`} className="truncate hover:text-foreground">{m.profile?.email}</a></div>
              <div className="flex items-center gap-2 text-muted-foreground"><Phone className="size-3.5" /> {m.profile?.phone ? <a href={`tel:${m.profile.phone}`} className="hover:text-foreground">{m.profile.phone}</a> : <span>No phone added</span>}</div>
              <div className="flex justify-between border-t pt-2"><dt className="text-muted-foreground">Usual rent share</dt><dd><Money value={m.default_rent_contribution} muted /></dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Joined</dt><dd>{formatDate(m.joined_at)}</dd></div>
            </dl>
          </Card>
        ))}
      </div>
      {totalRent > 0 && <p className="mt-3 text-xs text-muted-foreground">Usual rent shares add up to <Money cents={totalRent} />. They pre-fill each new rent month; past months keep their own snapshot.</p>}

      {isOwner && (
        <Section title="Pending invitations" description="Links expire after 7 days and aren’t stored. Lost one? Get a new link. Wrong address? Change the email.">
          {invitations.isLoading ? (
            <LoadingState rows={1} />
          ) : !invitations.data?.length ? (
            <EmptyState icon={Send} title="No pending invitations" className="py-6" />
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {invitations.data.map((i) => {
                const expired = new Date(i.expires_at) < new Date()
                return (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
                    <Mail className="size-4 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{i.email}</p>
                      <p className="text-xs text-muted-foreground">Sent {formatRelative(i.created_at)} · {expired ? 'expired' : `expires ${formatDate(i.expires_at)}`}</p>
                    </div>
                    <StatusBadge status={expired ? 'expired' : 'pending'} />
                    <div className="flex flex-wrap gap-1">
                      <Button size="sm" variant="ghost" disabled={!online} onClick={() => setReissue({ invitation: i, mode: 'link' })}><Link2 /> Get new link</Button>
                      <Button size="sm" variant="ghost" disabled={!online} onClick={() => setReissue({ invitation: i, mode: 'email' })}><Pencil /> Change email</Button>
                      <Button size="sm" variant="ghost" disabled={!online || revoke.isPending} onClick={() => revoke.mutate(i.id)}><X /> Cancel</Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Section>
      )}

      {former.length > 0 && (
        <Section title="Former housemates" description="Kept so past bills and balances stay accurate.">
          <ul className="divide-y rounded-xl border bg-card">
            {former.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-3 py-2.5 text-sm opacity-75">
                <MemberAvatar name={memberDisplayName(m)} color={m.color} size="sm" />
                <span className="flex-1">{memberDisplayName(m)}</span>
                <span className="text-xs text-muted-foreground">Left {formatDate(m.left_at)}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} />
      <EditMemberDialog member={editing} onClose={() => setEditing(null)} canEditRent={isOwner} />
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing ? memberDisplayName(removing) : ''}?`}
        description="They’ll lose access to the house immediately. Their past bills, expenses and any balance they still owe or are owed stay in the records."
        confirmLabel="Remove"
        destructive
        onConfirm={() => remove.mutateAsync(removing!.id)}
      />
      <ConfirmDialog
        open={Boolean(promoting)}
        onOpenChange={(o) => !o && setPromoting(null)}
        title={`Make ${promoting ? memberDisplayName(promoting) : ''} the owner?`}
        description="There’s one owner per house. You’ll become a regular housemate and they’ll manage invitations, membership and settings."
        confirmLabel="Transfer ownership"
        onConfirm={() => transfer.mutateAsync(promoting!.id)}
      />
      <ReissueDialog invitation={reissue?.invitation ?? null} mode={reissue?.mode ?? 'link'} onClose={() => setReissue(null)} />
    </>
  )
}

/** The one-time view of an invite link, with copy / WhatsApp / email. */
function ShareInviteLink({ link, email }: { link: string; email: string }) {
  const { household } = useHousehold()
  const [copied, setCopied] = useState(false)
  const message = `Join our house "${household?.name}" on HomeBase: ${link}`
  const copy = async () => {
    await navigator.clipboard.writeText(link)
    setCopied(true)
    toast.success('Link copied')
  }
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Input readOnly value={link} onFocus={(e) => e.target.select()} className="font-mono text-xs" />
        <Button variant="outline" size="icon" onClick={copy} aria-label="Copy link">{copied ? <Check /> : <Copy />}</Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button asChild variant="outline"><a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer"><MessageCircle /> WhatsApp</a></Button>
        <Button asChild variant="outline"><a href={`mailto:${email}?subject=${encodeURIComponent(`Join ${household?.name} on HomeBase`)}&body=${encodeURIComponent(message)}`}><Mail /> Email</a></Button>
      </div>
    </div>
  )
}

/** New link for a pending invite, optionally to a corrected email. The old link stops working. */
function ReissueDialog({ invitation, mode, onClose }: { invitation: Invitation | null; mode: 'link' | 'email'; onClose: () => void }) {
  const { householdId } = useHousehold()
  const [email, setEmail] = useState('')
  const [lastId, setLastId] = useState<string | null>(null)
  const [result, setResult] = useState<{ link: string; email: string } | null>(null)
  if (invitation && invitation.id !== lastId) {
    setLastId(invitation.id)
    setEmail(invitation.email)
    setResult(null)
  }
  const reissue = useMut(
    async (e: string | null) => {
      const { data, error } = await supabase.rpc('reissue_invitation', { p_invitation: invitation!.id, p_email: e })
      if (error) throw error
      return (data as Array<{ token: string }>)[0]
    },
    { invalidate: [['invitations', householdId]] },
  )
  const close = () => {
    setLastId(null)
    setResult(null)
    onClose()
  }
  const target = email.trim().toLowerCase()
  const valid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(target)
  const changed = invitation ? target !== invitation.email.toLowerCase() : false
  const submit = async () => {
    if (mode === 'email' && (!valid || !changed)) return
    const r = await reissue.mutateAsync(mode === 'email' ? target : null)
    setResult({ link: `${window.location.origin}/invite/${r.token}`, email: mode === 'email' ? target : invitation!.email })
  }
  return (
    <Dialog open={Boolean(invitation)} onOpenChange={(o) => !o && !reissue.isPending && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{result ? 'Share the new link' : mode === 'email' ? 'Change the invite email' : 'Get a new invite link'}</DialogTitle>
          <DialogDescription>
            {result
              ? `Send it to ${result.email}. It works once, only for that email, and expires in 7 days. The old link no longer works.`
              : mode === 'email'
                ? `The invite to ${invitation?.email} is cancelled and a new link is made for the corrected email. Your housemate must sign in with that email to join.`
                : `Invite links aren’t stored, so the one you sent to ${invitation?.email} can’t be shown again. This makes a new link and cancels the old one.`}
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <ShareInviteLink link={result.link} email={result.email} />
        ) : mode === 'email' ? (
          <Field label="Correct email" error={email && !valid ? 'Enter a valid email address' : undefined}>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} autoFocus />
          </Field>
        ) : null}
        <DialogFooter>
          {result ? (
            <Button onClick={close}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={close} disabled={reissue.isPending}>Cancel</Button>
              <Button onClick={submit} disabled={reissue.isPending || (mode === 'email' && (!valid || !changed))}>
                {reissue.isPending && <Loader2 className="animate-spin" />} {mode === 'email' ? 'Change & create new link' : 'Create new link'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function InviteDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { householdId } = useHousehold()
  const [email, setEmail] = useState('')
  const [link, setLink] = useState<string | null>(null)
  const create = useMut(
    async (e: string) => {
      const { data, error } = await supabase.rpc('create_invitation', { p_household: householdId, p_email: e })
      if (error) throw error
      return (data as Array<{ token: string }>)[0]
    },
    { invalidate: [['invitations', householdId]] },
  )
  const close = (o: boolean) => {
    if (!o) {
      setEmail('')
      setLink(null)
    }
    onOpenChange(o)
  }
  const valid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())
  const submit = async () => {
    if (!valid) return
    const r = await create.mutateAsync(email.trim())
    setLink(`${window.location.origin}/invite/${r.token}`)
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !create.isPending && close(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{link ? 'Share this invite link' : 'Invite a housemate'}</DialogTitle>
          <DialogDescription>
            {link ? `Send it to ${email}. It works once, only for that email, and expires in 7 days. For your security it won’t be shown again.` : 'Enter their email. You’ll get a private link to send them on WhatsApp, Telegram or email.'}
          </DialogDescription>
        </DialogHeader>
        {!link ? (
          <Field label="Their email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder="friend@example.com" autoFocus />
          </Field>
        ) : (
          <ShareInviteLink link={link} email={email.trim()} />
        )}
        <DialogFooter>
          {!link ? (
            <>
              <Button variant="outline" onClick={() => close(false)} disabled={create.isPending}>Cancel</Button>
              <Button onClick={submit} disabled={!valid || create.isPending}>{create.isPending && <Loader2 className="animate-spin" />} Create invite link</Button>
            </>
          ) : (
            <Button onClick={() => close(false)}>Done</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EditMemberDialog({ member, onClose, canEditRent }: { member: Member | null; onClose: () => void; canEditRent: boolean }) {
  const { refetch } = useHousehold()
  const [rent, setRent] = useState('')
  const [color, setColor] = useState('')
  const [lastId, setLastId] = useState<string | null>(null)
  if (member && member.id !== lastId) {
    setLastId(member.id)
    setRent(fromCents(toCents(member.default_rent_contribution)))
    setColor(member.color)
  }
  const save = useMut(
    () => rpc('update_member', { p_member: member!.id, p_default_rent: canEditRent ? fromCents(parseMoneyInput(rent || '0')) : null, p_color: color }),
    { invalidate: [['household']], success: 'Saved', onSuccess: () => { refetch(); onClose() } },
  )
  const rentInvalid = canEditRent && !isValidMoneyInput(rent || '0')
  return (
    <Dialog open={Boolean(member)} onOpenChange={(o) => { if (!o) { setLastId(null); onClose() } }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{member ? memberDisplayName(member) : ''}</DialogTitle>
        </DialogHeader>
        {canEditRent && (
          <Field label="Usual monthly rent share" hint="Pre-fills new rent months. Past months are not changed." error={rentInvalid ? 'Enter a valid amount' : undefined}>
            <MoneyInput value={rent} onChange={(e) => setRent(e.target.value)} />
          </Field>
        )}
        <Field label="Colour">
          <div className="flex flex-wrap gap-2">
            {COLORS.map((c) => (
              <button key={c} type="button" onClick={() => setColor(c)} className="flex size-8 items-center justify-center rounded-full ring-offset-2 ring-offset-background" style={{ backgroundColor: c, boxShadow: color === c ? `0 0 0 2px var(--background), 0 0 0 4px ${c}` : undefined }} aria-label={`Colour ${c}`} aria-pressed={color === c}>
                {color === c && <Check className="size-4 text-black/70" />}
              </button>
            ))}
          </div>
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate(undefined)} disabled={save.isPending || rentInvalid}>{save.isPending && <Loader2 className="animate-spin" />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
