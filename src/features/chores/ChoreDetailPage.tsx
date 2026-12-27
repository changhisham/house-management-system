import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Ban, Check, History, Pencil, Play, Repeat, RotateCcw, SkipForward, Trash2, UserRoundCog } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Attachments } from '@/components/common/Attachments'
import { CommentThread } from '@/components/common/Comments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { KeyValue, MemberAvatar } from '@/components/common/display'
import { ErrorState, LoadingState, PageLoading } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useHousehold } from '@/hooks/useHousehold'
import { useRows } from '@/hooks/useData'
import { useOnline } from '@/hooks/useOnline'
import { formatDate, formatDateTime, formatRelative } from '@/lib/dates'
import { supabase } from '@/lib/supabase'
import type { ActivityLog, Chore } from '@/lib/types'
import { WhatsAppReminder } from '@/features/reminders/WhatsAppReminder'
import { CHORE_CATEGORIES, CHORE_STATUS_LABEL, isOpen, priorityLabel, useChore, useHouseRpc, useHouseKey } from './api'
import { CategoryIcon, ChoreStatusBadge, CompleteDialog, DueText, ReassignDialog } from './ChoreParts'
import { ChoreForm } from './ChoreForm'

function useChoreHistory(id: string) {
  const key = useHouseKey()
  return useRows<ActivityLog>([...key, 'chore-history', id], () => supabase.from('activity_logs').select('*').eq('entity_id', id).order('created_at'), Boolean(id))
}

function Timeline({ chore }: { chore: Chore }) {
  const history = useChoreHistory(chore.id)
  const { memberName, allMembers } = useHousehold()
  const byUser = (uid: string | null) => {
    const m = allMembers.find((x) => x.user_id === uid)
    return m ? memberName(m.id) : null
  }
  if (history.isLoading) return <LoadingState rows={3} />
  const items = (history.data ?? []).flatMap((l) => {
    const a = (l.after ?? {}) as Partial<Chore>
    const b = (l.before ?? {}) as Partial<Chore>
    const who = byUser(l.actor_id)
    if (l.action === 'insert') return [{ id: l.id, at: l.created_at, text: a.rotation_id ? `Added by the rotation for ${memberName(a.rotation_member_id)}` : `${who ?? 'Someone'} added it` }]
    if (l.action.startsWith('status:')) {
      const s = l.action.slice(7) as Chore['status']
      const text = s === 'done' ? `${memberName(a.completed_by_member_id)} did it${who && who !== memberName(a.completed_by_member_id) ? ` (ticked by ${who})` : ''}` : s === 'todo' ? `${who ?? 'Someone'} reopened it` : `${who ?? 'Someone'} marked it ${CHORE_STATUS_LABEL[s].toLowerCase()}`
      return [{ id: l.id, at: l.created_at, text: a.status_note && s !== 'todo' ? `${text}: “${a.status_note}”` : text }]
    }
    if (l.action === 'update' && b.assigned_member_id !== a.assigned_member_id) {
      return [{ id: l.id, at: l.created_at, text: `${who ?? 'Someone'} reassigned it ${b.assigned_member_id ? `from ${memberName(b.assigned_member_id)} ` : ''}to ${a.assigned_member_id ? memberName(a.assigned_member_id) : 'anyone'}` }]
    }
    if (l.action === 'update' && (b.title !== a.title || b.due_date !== a.due_date || b.priority !== a.priority || b.description !== a.description)) {
      return [{ id: l.id, at: l.created_at, text: `${who ?? 'Someone'} edited the details` }]
    }
    return []
  })
  if (!items.length) return <p className="text-sm text-muted-foreground">No history yet.</p>
  return (
    <ol className="space-y-3 border-l pl-4">
      {items.map((i) => (
        <li key={i.id} className="relative text-sm">
          <span className="absolute -left-[21px] top-1.5 size-2 rounded-full bg-primary/60" aria-hidden="true" />
          {i.text}
          <span className="block text-xs text-muted-foreground" title={formatDateTime(i.at)}>{formatRelative(i.at)}</span>
        </li>
      ))}
    </ol>
  )
}

export default function ChoreDetailPage() {
  const { id = '' } = useParams()
  const chore = useChore(id)
  const navigate = useNavigate()
  const online = useOnline()
  const { session } = useAuth()
  const { householdId, member, memberName, isOwner, settings } = useHousehold()
  const [completing, setCompleting] = useState(false)
  const [reassigning, setReassigning] = useState(false)
  const [editing, setEditing] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const status = useHouseRpc<Record<string, unknown>>('set_chore_status', (_r, v) => (v.p_status === 'todo' ? 'Reopened' : v.p_status === 'in_progress' ? 'Marked in progress' : 'Updated'))
  const remove = useHouseRpc('delete_chore', 'Chore deleted', () => navigate('/chores', { replace: true }))

  if (chore.isLoading) return <PageLoading />
  if (chore.error || !chore.data) return <ErrorState error={chore.error ?? 'Chore not found'} onRetry={() => chore.refetch()} />
  const c = chore.data
  const open = isOpen(c)
  const isTurn = Boolean(c.rotation_id)
  const canDelete = isOwner || (!isTurn && c.created_by === session?.user.id)
  const assignee = member(c.assigned_member_id)
  const remind = c.remind_days_before ?? settings?.chore_reminder_days ?? 1

  return (
    <>
      <PageHeader
        back={{ to: '/chores', label: 'Chores' }}
        title={c.title}
        badge={<ChoreStatusBadge chore={c} />}
        description={<span className="inline-flex flex-wrap items-center gap-x-2"><span>{CHORE_CATEGORIES[c.category].label}</span>·<DueText chore={c} /></span>}
        actions={
          open ? (
            <>
              {c.status === 'todo' && <Button variant="outline" onClick={() => status.mutate({ p_chore: c.id, p_status: 'in_progress' })} disabled={!online || status.isPending}><Play /> Start</Button>}
              <Button variant="outline" onClick={() => setReassigning(true)} disabled={!online}><UserRoundCog /> Reassign</Button>
              <Button onClick={() => setCompleting(true)} disabled={!online}><Check /> Mark done</Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => status.mutate({ p_chore: c.id, p_status: 'todo' })} disabled={!online || status.isPending}><RotateCcw /> Reopen</Button>
          )
        }
      />
      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card className="gap-5 p-5">
            <div className="flex items-center gap-3">
              <CategoryIcon category={c.category} className="size-10" />
              <div className="min-w-0 flex-1">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">{open ? 'Who’s doing it' : c.status === 'done' ? 'Done by' : CHORE_STATUS_LABEL[c.status]}</p>
                {c.status === 'done' ? (
                  <p className="font-semibold">{memberName(c.completed_by_member_id)} <span className="text-sm font-normal text-muted-foreground">· {formatDateTime(c.completed_at)}</span></p>
                ) : assignee ? (
                  <p className="flex items-center gap-2 font-semibold"><MemberAvatar name={memberName(assignee.id)} color={assignee.color} size="sm" /> {memberName(assignee.id)}</p>
                ) : (
                  <p className="font-semibold text-muted-foreground">{open ? 'Unassigned: anyone can pick it up' : '—'}</p>
                )}
              </div>
              {open && assignee && <WhatsAppReminder memberId={assignee.id} text={`“${c.title}” is yours to do${c.due_date ? `, due ${formatDate(c.due_date, 'EEE d MMM')}` : ''}.`} />}
            </div>
            {c.status_note && <p className="rounded-lg bg-muted/50 p-3 text-sm">“{c.status_note}”</p>}
            {c.description && <p className="whitespace-pre-wrap text-sm">{c.description}</p>}
            <KeyValue
              items={[
                c.starts_on ? ['Turn', `${formatDate(c.starts_on, 'EEE d MMM')} – ${formatDate(c.due_date, 'EEE d MMM yyyy')}`] : ['Due', formatDate(c.due_date)],
                ['Priority', priorityLabel(c.priority)],
                ['Reminder', c.due_date ? (remind === 0 ? 'On the day' : `${remind} day${remind === 1 ? '' : 's'} before`) : 'No due date'],
                ...(isTurn
                  ? ([
                      ['Rotation', <Link key="r" to="/chores?tab=rotations" className="inline-flex items-center gap-1 text-primary hover:underline"><Repeat className="size-3.5" /> Turn #{(c.occurrence_seq ?? 0) + 1}</Link>],
                      ['Whose turn', c.rotation_member_id !== c.assigned_member_id && c.assigned_member_id ? `${memberName(c.rotation_member_id)} · covered by ${memberName(c.assigned_member_id)}` : memberName(c.rotation_member_id)],
                    ] as Array<[string, React.ReactNode]>)
                  : []),
                ['Added', formatDateTime(c.created_at)],
              ]}
            />
            {open && (
              <div className="flex flex-wrap gap-2 border-t pt-4">
                <Button size="sm" variant="ghost" onClick={() => setEditing(true)} disabled={!online}><Pencil /> Edit details</Button>
                <Button size="sm" variant="ghost" onClick={() => setStopping(true)} disabled={!online}>{isTurn ? <><SkipForward /> Skip this turn</> : <><Ban /> Cancel chore</>}</Button>
                {canDelete && <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDeleting(true)} disabled={!online}><Trash2 /> Delete</Button>}
              </div>
            )}
            {!open && canDelete && (
              <div className="border-t pt-4">
                <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDeleting(true)} disabled={!online}><Trash2 /> Delete from history</Button>
              </div>
            )}
          </Card>
          <Card className="p-5">
            <CommentThread targetType="chore" targetId={c.id} />
          </Card>
        </div>
        <div className="space-y-5">
          <Card className="gap-0 p-4">
            <Attachments householdId={householdId} entityType="chore" entityId={c.id} category="photo" accept="image/*" canEdit={online} label="Photos" />
          </Card>
          <Card className="gap-3 p-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold"><History className="size-4 text-muted-foreground" /> History</h3>
            <Timeline chore={c} />
          </Card>
        </div>
      </div>
      <CompleteDialog open={completing} onOpenChange={setCompleting} chore={c} />
      <ReassignDialog open={reassigning} onOpenChange={setReassigning} chore={c} />
      <ChoreForm open={editing} onOpenChange={setEditing} chore={c} />
      <ConfirmDialog
        open={stopping}
        onOpenChange={setStopping}
        title={isTurn ? 'Skip this turn?' : 'Cancel this chore?'}
        description={isTurn ? 'It stays in the history as skipped. The rotation is not affected: the next turn goes to whoever is next.' : 'It moves to the history as cancelled. You can reopen it later.'}
        confirmLabel={isTurn ? 'Skip turn' : 'Cancel chore'}
        requireReason
        reasonLabel="Why? (shown to housemates)"
        onConfirm={(reason) => status.mutateAsync({ p_chore: c.id, p_status: isTurn ? 'skipped' : 'cancelled', p_note: reason })}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this chore?"
        description="It disappears from the board and the history, along with its comments. Consider cancelling or skipping instead to keep a record."
        confirmLabel="Delete"
        destructive
        onConfirm={() => remove.mutateAsync({ p_chore: c.id })}
      />
    </>
  )
}
