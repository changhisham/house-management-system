import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { CheckCircle2, ClipboardCheck, Loader2, MessagesSquare, Pencil, RotateCcw, Trash2, Wrench, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Attachments } from '@/components/common/Attachments'
import { CommentThread } from '@/components/common/Comments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { MemberAvatar } from '@/components/common/display'
import { ErrorState, PageLoading } from '@/components/common/states'
import { EntityTimeline, type Describe } from '@/components/common/Timeline'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDateTime } from '@/lib/dates'
import type { Remark } from '@/lib/types'
import { Field, OptionSelect } from '@/features/finance/forms'
import { CHORE_CATEGORY_OPTIONS, PRIORITY_OPTIONS, useHouseRpc } from '@/features/chores/api'
import { ISSUE_CATEGORY_OPTIONS, REMARK_KINDS, REMARK_STATUS_LABEL, RESPONSIBILITY_OPTIONS, useRemark } from '@/features/house/api'
import { KindBadge, RemarkStatusBadge } from './RemarksPage'
import { RemarkForm } from './RemarkForm'

function ConvertDialog({ open, onOpenChange, remark, to }: { open: boolean; onOpenChange: (o: boolean) => void; remark: Remark; to: 'chore' | 'maintenance' }) {
  const { members, memberName } = useHousehold()
  const navigate = useNavigate()
  const [v, setV] = useState({ title: '', assigned: '__none', due: '', category: 'other', priority: 'medium', location: '', responsibility: 'undecided' })
  const toChore = useHouseRpc<Record<string, unknown>, string>('convert_remark_to_chore', 'Turned into a chore', (id) => navigate(`/chores/${id}`))
  const toIssue = useHouseRpc<Record<string, unknown>, string>('convert_remark_to_issue', 'Reported as a repair', (id) => navigate(`/maintenance/${id}`))
  useEffect(() => {
    if (open) setV({ title: remark.title, assigned: '__none', due: '', category: to === 'chore' ? 'other' : 'other', priority: remark.kind === 'complaint' ? 'high' : 'medium', location: '', responsibility: 'undecided' })
  }, [open, remark.title, remark.kind, to])
  const busy = toChore.isPending || toIssue.isPending
  const submit = () =>
    (to === 'chore'
      ? toChore.mutateAsync({ p_remark: remark.id, p_title: v.title.trim(), p_assigned_member: v.assigned === '__none' ? null : v.assigned, p_due_date: v.due || null, p_category: v.category, p_priority: v.priority })
      : toIssue.mutateAsync({ p_remark: remark.id, p_title: v.title.trim(), p_category: v.category, p_location: v.location.trim() || null, p_priority: v.priority, p_responsibility: v.responsibility })
    ).then(() => onOpenChange(false)).catch(() => undefined)
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{to === 'chore' ? 'Turn into a chore' : 'Report as a repair'}</DialogTitle>
          <DialogDescription>The remark is marked resolved and links to the new {to === 'chore' ? 'chore' : 'repair'}. Its details are copied across.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={to === 'chore' ? 'Chore' : 'What needs fixing?'} className="sm:col-span-2">
            <Input value={v.title} maxLength={to === 'chore' ? 120 : 160} onChange={(e) => setV({ ...v, title: e.target.value })} autoFocus />
          </Field>
          <Field label={to === 'chore' ? 'Area' : 'Type'}>
            <OptionSelect options={to === 'chore' ? CHORE_CATEGORY_OPTIONS : ISSUE_CATEGORY_OPTIONS} value={v.category} onChange={(c) => setV({ ...v, category: c })} />
          </Field>
          <Field label="Priority">
            <OptionSelect options={PRIORITY_OPTIONS} value={v.priority} onChange={(p) => setV({ ...v, priority: p })} />
          </Field>
          {to === 'chore' ? (
            <>
              <Field label="Who does it?">
                <OptionSelect options={[{ value: '__none', label: 'Unassigned (anyone)' }, ...members.map((m) => ({ value: m.id, label: memberName(m.id) }))]} value={v.assigned} onChange={(a) => setV({ ...v, assigned: a })} />
              </Field>
              <Field label="Due (optional)"><Input type="date" value={v.due} onChange={(e) => setV({ ...v, due: e.target.value })} /></Field>
            </>
          ) : (
            <>
              <Field label="Where (optional)"><Input value={v.location} maxLength={80} placeholder="e.g. Common bathroom" onChange={(e) => setV({ ...v, location: e.target.value })} /></Field>
              <Field label="Who pays?"><OptionSelect options={RESPONSIBILITY_OPTIONS} value={v.responsibility} onChange={(r) => setV({ ...v, responsibility: r })} /></Field>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || !v.title.trim()}>{busy ? <Loader2 className="animate-spin" /> : to === 'chore' ? <ClipboardCheck /> : <Wrench />} {to === 'chore' ? 'Create chore' : 'Report repair'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const describe: Describe = (l, { who, before, after }) => {
  if (l.action === 'insert') return `${who} raised it as a ${REMARK_KINDS[after.kind as Remark['kind']]?.label.toLowerCase() ?? 'remark'}`
  if (after.converted_to_type && !before.converted_to_type) return `${who} turned it into a ${after.converted_to_type === 'chore' ? 'chore' : 'repair'}`
  if (l.action.startsWith('status:')) {
    const s = l.action.slice(7) as Remark['status']
    if (s === 'resolved') return `${who} marked it resolved: “${after.resolution}”`
    if (s === 'dismissed') return `${who} dismissed it${after.resolution ? `: “${after.resolution}”` : ''}`
    if (s === 'open') return `${who} reopened it`
    return `${who} marked it ${REMARK_STATUS_LABEL[s].toLowerCase()}`
  }
  if (l.action === 'update' && after.edited_at !== before.edited_at) return `${who} edited it`
  return null
}

export default function RemarkDetailPage() {
  const { id = '' } = useParams()
  const remark = useRemark(id)
  const navigate = useNavigate()
  const online = useOnline()
  const { householdId, me, isOwner, memberName, member } = useHousehold()
  const [editing, setEditing] = useState(false)
  const [resolving, setResolving] = useState(false)
  const [dismissing, setDismissing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [convert, setConvert] = useState<'chore' | 'maintenance' | null>(null)
  const status = useHouseRpc<Record<string, unknown>>('set_remark_status', (_r, v) => ({ resolved: 'Marked resolved', dismissed: 'Dismissed', open: 'Reopened', discussing: 'Marked as being discussed' })[v.p_status as string] ?? 'Updated')
  const remove = useHouseRpc('delete_remark', 'Remark deleted', () => navigate('/remarks', { replace: true }))

  if (remark.isLoading) return <PageLoading />
  if (remark.error || !remark.data) return <ErrorState error={remark.error ?? 'Remark not found'} onRetry={() => remark.refetch()} />
  const r = remark.data
  const mine = r.author_member_id === me?.id
  const open = r.status === 'open' || r.status === 'discussing'

  return (
    <>
      <PageHeader
        back={{ to: '/remarks', label: 'Remarks' }}
        title={r.title}
        badge={<><KindBadge kind={r.kind} /><RemarkStatusBadge r={r} /></>}
        actions={
          open ? (
            <>
              {r.status === 'open' && <Button variant="outline" onClick={() => status.mutate({ p_remark: r.id, p_status: 'discussing' })} disabled={!online || status.isPending}><MessagesSquare /> Discussing</Button>}
              <Button onClick={() => setResolving(true)} disabled={!online}><CheckCircle2 /> Resolve</Button>
            </>
          ) : (
            !r.converted_to_type && <Button variant="outline" onClick={() => status.mutate({ p_remark: r.id, p_status: 'open' })} disabled={!online || status.isPending}><RotateCcw /> Reopen</Button>
          )
        }
      />
      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Card className="gap-4 p-5">
            <div className="flex items-center gap-2.5">
              <MemberAvatar name={memberName(r.author_member_id)} color={member(r.author_member_id)?.color} />
              <div>
                <p className="text-sm font-medium">{memberName(r.author_member_id)}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(r.created_at)}{r.edited_at && ' · edited'}</p>
              </div>
            </div>
            {r.body ? <p className="whitespace-pre-wrap break-words">{r.body}</p> : <p className="text-sm text-muted-foreground">No details given.</p>}
            {(r.status === 'resolved' || r.status === 'dismissed') && (
              <div className={r.status === 'resolved' ? 'rounded-lg border border-success/30 bg-success/5 p-3 text-sm' : 'rounded-lg border bg-muted/40 p-3 text-sm'}>
                <p className="font-medium">{r.status === 'resolved' ? 'What we agreed' : 'Dismissed'}</p>
                {r.resolution && <p className="mt-0.5 whitespace-pre-wrap">{r.resolution}</p>}
                <p className="mt-1 text-xs text-muted-foreground">{memberName(r.resolved_by_member_id)} · {formatDateTime(r.resolved_at)}</p>
                {r.converted_to_type && r.converted_to_id && (
                  <Link to={r.converted_to_type === 'chore' ? `/chores/${r.converted_to_id}` : `/maintenance/${r.converted_to_id}`} className="mt-2 inline-flex items-center gap-1 text-primary hover:underline">
                    {r.converted_to_type === 'chore' ? <ClipboardCheck className="size-4" /> : <Wrench className="size-4" />} Open the {r.converted_to_type === 'chore' ? 'chore' : 'repair'}
                  </Link>
                )}
              </div>
            )}
            {open && (
              <div className="flex flex-wrap gap-2 border-t pt-4">
                <Button size="sm" variant="outline" onClick={() => setConvert('chore')} disabled={!online}><ClipboardCheck /> Turn into a chore</Button>
                <Button size="sm" variant="outline" onClick={() => setConvert('maintenance')} disabled={!online}><Wrench /> Report as a repair</Button>
                {mine && <Button size="sm" variant="ghost" onClick={() => setEditing(true)} disabled={!online}><Pencil /> Edit</Button>}
                {(mine || isOwner) && <Button size="sm" variant="ghost" onClick={() => setDismissing(true)} disabled={!online}><X /> Dismiss</Button>}
              </div>
            )}
            {(mine || isOwner) && !open && (
              <div className="border-t pt-4">
                <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDeleting(true)} disabled={!online}><Trash2 /> Delete</Button>
              </div>
            )}
          </Card>
          <Card className="p-5">
            <CommentThread targetType="remark" targetId={r.id} title="Discussion" />
          </Card>
        </div>
        <div className="space-y-5">
          <Card className="gap-0 p-4">
            <Attachments householdId={householdId} entityType="remark" entityId={r.id} accept="image/*,application/pdf" canEdit={online && open} label="Photos & files" />
          </Card>
          <Card className="gap-3 p-4">
            <h3 className="text-sm font-semibold">History</h3>
            <EntityTimeline entityId={r.id} describe={describe} />
          </Card>
        </div>
      </div>
      <RemarkForm open={editing} onOpenChange={setEditing} remark={r} />
      {convert && <ConvertDialog open onOpenChange={(o) => !o && setConvert(null)} remark={r} to={convert} />}
      <ConfirmDialog open={resolving} onOpenChange={setResolving} title="Mark as resolved" description="Write down what you agreed so everyone can look it up later." confirmLabel="Resolve" requireReason reasonLabel="What was agreed?" onConfirm={(reason) => status.mutateAsync({ p_remark: r.id, p_status: 'resolved', p_resolution: reason })} />
      <ConfirmDialog open={dismissing} onOpenChange={setDismissing} title="Dismiss this remark?" description="It moves to Resolved as dismissed. It can be reopened later." confirmLabel="Dismiss" requireReason reasonLabel="Why? (shown to housemates)" onConfirm={(reason) => status.mutateAsync({ p_remark: r.id, p_status: 'dismissed', p_resolution: reason })} />
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title="Delete this remark?" description="It disappears for everyone, along with its discussion. Keeping it resolved is usually better." confirmLabel="Delete" destructive onConfirm={() => remove.mutateAsync({ p_remark: r.id })} />
    </>
  )
}
