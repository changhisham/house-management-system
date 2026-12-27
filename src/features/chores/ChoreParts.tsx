import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Loader2, Repeat, UserRoundX } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { MemberAvatar, StatusBadge } from '@/components/common/display'
import { useHousehold } from '@/hooks/useHousehold'
import { rpc } from '@/hooks/useData'
import { useOnline } from '@/hooks/useOnline'
import { daysUntil, formatDate } from '@/lib/dates'
import { friendlyError } from '@/lib/errors'
import { cn } from '@/lib/utils'
import type { Chore } from '@/lib/types'
import { Field, MemberSelect, OptionSelect } from '@/features/finance/forms'
import { CHORE_CATEGORIES, CHORE_STATUS_LABEL, choreDueIn, isOpen, priorityLabel, useHouseRpc } from './api'
import { useQueryClient } from '@tanstack/react-query'

export function CategoryIcon({ category, className }: { category: Chore['category']; className?: string }) {
  const c = CHORE_CATEGORIES[category] ?? CHORE_CATEGORIES.other
  const Icon = c.icon
  return (
    <span className={cn('inline-flex size-5 shrink-0 items-center justify-center text-muted-foreground', className)} title={c.label} aria-hidden="true">
      <Icon className="size-4.5" />
    </span>
  )
}

/** "This week" / "This month" for a whole-period turn, by its length. */
const turnWord = (start: string, end: string | null) => {
  const days = end ? Math.round((new Date(`${end}T00:00:00`).getTime() - new Date(`${start}T00:00:00`).getTime()) / 86_400_000) + 1 : 0
  return days <= 7 ? 'This week' : days <= 14 ? 'These two weeks' : days <= 31 ? 'This month' : 'This turn'
}

export function DueText({ chore, className }: { chore: Pick<Chore, 'status' | 'due_date' | 'completed_at'> & { starts_on?: string | null }; className?: string }) {
  if (chore.status === 'done') return <span className={cn('text-success', className)}>Done {formatDate(chore.completed_at, 'd MMM')}</span>
  if (!isOpen(chore)) return <span className={cn('text-muted-foreground', className)}>{CHORE_STATUS_LABEL[chore.status]}</span>
  const d = choreDueIn(chore)
  // Whole-week (or whole-month) turns: "This week · until Sun 14 Dec".
  if (chore.starts_on && d !== null && d >= 0) {
    const started = (daysUntil(chore.starts_on) ?? 0) <= 0
    if (!started) return <span className={cn('text-muted-foreground', className)}>Starts {formatDate(chore.starts_on, 'EEE d MMM')}</span>
    return <span className={cn(d === 0 ? 'font-medium text-warning' : 'text-info', className)}>{d === 0 ? 'Last day today' : `${turnWord(chore.starts_on, chore.due_date)}, until ${formatDate(chore.due_date, 'EEE d MMM')}`}</span>
  }
  if (d === null) return <span className={cn('text-muted-foreground', className)}>No due date</span>
  if (d < 0) return <span className={cn('font-medium text-destructive', className)}>Overdue {-d === 1 ? '1 day' : `${-d} days`}</span>
  if (d === 0) return <span className={cn('font-medium text-warning', className)}>Due today</span>
  if (d === 1) return <span className={cn('text-warning', className)}>Due tomorrow</span>
  return <span className={cn('text-muted-foreground', className)}>Due {formatDate(chore.due_date, d < 7 ? 'EEEE' : 'd MMM')}</span>
}

/** "Ben’s turn · covered by Chloe" when a rotation turn was reassigned. */
export function TurnNote({ chore }: { chore: Chore }) {
  const { memberName } = useHousehold()
  if (!chore.rotation_id || !chore.rotation_member_id || chore.rotation_member_id === chore.assigned_member_id) return null
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <Repeat className="size-3" /> {memberName(chore.rotation_member_id)}’s turn{chore.assigned_member_id ? `, covered by ${memberName(chore.assigned_member_id)}` : ''}
    </span>
  )
}

/** One-tap completion with an undo. */
export function useQuickDone() {
  const { me, householdId } = useHousehold()
  const qc = useQueryClient()
  const [pending, setPending] = useState<string | null>(null)
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['house', householdId] }), qc.invalidateQueries({ queryKey: ['activity'] })])
  const done = async (c: Chore) => {
    if (!navigator.onLine) return toast.error('You are offline. Changes cannot be saved until you reconnect.')
    setPending(c.id)
    try {
      await rpc('set_chore_status', { p_chore: c.id, p_status: 'done', p_completed_by: me?.id ?? null })
      await refresh()
      toast.success(`“${c.title}” done`, {
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              await rpc('set_chore_status', { p_chore: c.id, p_status: c.status })
              await refresh()
            } catch (e) {
              toast.error(friendlyError(e))
            }
          },
        },
      })
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setPending(null)
    }
  }
  return { done, pending }
}

export function ChoreRow({ chore, onDone, pending, showAssignee = true }: { chore: Chore; onDone?: (c: Chore) => void; pending?: boolean; showAssignee?: boolean }) {
  const { member, memberName } = useHousehold()
  const online = useOnline()
  const assignee = member(chore.assigned_member_id)
  return (
    <li className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-muted">
      {onDone && isOpen(chore) ? (
        <button
          type="button"
          onClick={() => onDone(chore)}
          disabled={!online || pending}
          className="group relative flex size-5.5 shrink-0 items-center justify-center rounded-md border-[1.5px] border-muted-foreground/60 transition-colors outline-none after:absolute after:-inset-2.5 hover:border-success hover:bg-success/10 focus-visible:ring-3 focus-visible:ring-ring/40 disabled:opacity-50"
          aria-label={`Mark “${chore.title}” done`}
        >
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5 text-success opacity-0 transition-opacity group-hover:opacity-100" />}
        </button>
      ) : (
        <CategoryIcon category={chore.category} />
      )}
      <Link to={`/chores/${chore.id}`} className="min-w-0 flex-1">
        <p className={cn('truncate text-sm font-medium', chore.status === 'done' && 'text-muted-foreground line-through decoration-muted-foreground/50')}>{chore.title}</p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <DueText chore={chore} />
          {chore.status === 'in_progress' && <span className="text-info">In progress</span>}
          {(chore.priority === 'high' || chore.priority === 'urgent') && isOpen(chore) && <span className={chore.priority === 'urgent' ? 'text-destructive' : 'text-warning'}>{priorityLabel(chore.priority)} priority</span>}
          <TurnNote chore={chore} />
        </p>
      </Link>
      {showAssignee &&
        (assignee ? (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground" title={memberName(assignee.id)}>
            <MemberAvatar name={memberName(assignee.id)} color={assignee.color} size="sm" />
            <span className="hidden sm:inline">{memberName(assignee.id)}</span>
          </span>
        ) : (
          <span className="flex items-center gap-1 text-xs text-muted-foreground"><UserRoundX className="size-3.5" /> <span className="hidden sm:inline">Anyone</span></span>
        ))}
    </li>
  )
}

export function ChoreStatusBadge({ chore }: { chore: Chore }) {
  const d = choreDueIn(chore)
  if (d !== null && d < 0) return <StatusBadge status="overdue" label="Overdue" tone="red" />
  return <StatusBadge status={chore.status} label={CHORE_STATUS_LABEL[chore.status]} tone={chore.status === 'skipped' ? 'gray' : undefined} />
}

export function CompleteDialog({ open, onOpenChange, chore }: { open: boolean; onOpenChange: (o: boolean) => void; chore: Chore }) {
  const { members, me } = useHousehold()
  const [by, setBy] = useState('')
  const [note, setNote] = useState('')
  const complete = useHouseRpc('set_chore_status', 'Marked as done')
  useEffect(() => {
    if (open) {
      setBy(chore.assigned_member_id && members.some((m) => m.id === chore.assigned_member_id) ? chore.assigned_member_id : (me?.id ?? ''))
      setNote('')
    }
  }, [open, chore.assigned_member_id, members, me?.id])
  return (
    <Dialog open={open} onOpenChange={(o) => !complete.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mark “{chore.title}” done</DialogTitle>
          <DialogDescription>It goes into the completion history. You can add a photo afterwards.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="Who did it?">
            <MemberSelect members={members} value={by} onChange={setBy} />
          </Field>
          <Field label="Note (optional)">
            <Textarea rows={2} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Also wiped the fridge shelves" />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={complete.isPending}>Cancel</Button>
          <Button
            disabled={!by || complete.isPending}
            onClick={() => complete.mutateAsync({ p_chore: chore.id, p_status: 'done', p_note: note || null, p_completed_by: by }).then(() => onOpenChange(false)).catch(() => undefined)}
          >
            {complete.isPending ? <Loader2 className="animate-spin" /> : <Check />} Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ReassignDialog({ open, onOpenChange, chore }: { open: boolean; onOpenChange: (o: boolean) => void; chore: Chore }) {
  const { members, memberName } = useHousehold()
  const [to, setTo] = useState('')
  const assign = useHouseRpc('assign_chore', 'Reassigned')
  useEffect(() => {
    if (open) setTo(chore.assigned_member_id ?? '__none')
  }, [open, chore.assigned_member_id])
  return (
    <Dialog open={open} onOpenChange={(o) => !assign.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Who’s doing “{chore.title}”?</DialogTitle>
          <DialogDescription>
            {chore.rotation_id
              ? `This only changes this turn. The rotation carries on in its usual order, and the next turn still goes to whoever was next${chore.rotation_member_id ? ` after ${memberName(chore.rotation_member_id)}` : ''}.`
              : 'Pick a housemate, or leave it for anyone to pick up.'}
          </DialogDescription>
        </DialogHeader>
        <OptionSelect options={[{ value: '__none', label: 'Unassigned (anyone)' }, ...members.map((m) => ({ value: m.id, label: memberName(m.id) }))]} value={to} onChange={setTo} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={assign.isPending}>Cancel</Button>
          <Button
            disabled={assign.isPending || to === (chore.assigned_member_id ?? '__none')}
            onClick={() => assign.mutateAsync({ p_chore: chore.id, p_member: to === '__none' ? null : to }).then(() => onOpenChange(false)).catch(() => undefined)}
          >
            {assign.isPending && <Loader2 className="animate-spin" />} Reassign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
