import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Ban, CalendarClock, Check, ChevronDown, Hammer, HandCoins, Hourglass, Loader2, MessagesSquare, Package, Pencil, Phone, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Attachments } from '@/components/common/Attachments'
import { CommentThread } from '@/components/common/Comments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { KeyValue, Money } from '@/components/common/display'
import { ErrorState, PageLoading } from '@/components/common/states'
import { EntityTimeline, type Describe } from '@/components/common/Timeline'
import { useHousehold } from '@/hooks/useHousehold'
import { newIdempotencyKey, rpc, useMut } from '@/hooks/useData'
import { useOnline } from '@/hooks/useOnline'
import { formatDateTime, todayISO } from '@/lib/dates'
import { formatMoney, isValidMoneyInput, parseMoneyInput, toCents } from '@/lib/money'
import type { IssueStatus, MaintenanceIssue } from '@/lib/types'
import { priorityLabel, useHouseKey, useHouseRpc } from '@/features/chores/api'
import { useCategories, useFinanceKey } from '@/features/finance/api'
import { CategorySelect, Field, MemberSelect, MoneyInput } from '@/features/finance/forms'
import { SplitEditor, buildSplitPayload, initialSplitState, type SplitState } from '@/features/finance/SplitEditor'
import { ISSUE_CATEGORIES, ISSUE_STATUS_LABEL, RESPONSIBILITY, isIssueOpen, useIssue } from '@/features/house/api'
import { IssueIcon, IssueStatusBadge } from './MaintenancePage'
import { IssueForm } from './IssueForm'

function StatusDialog({ issue, status, onOpenChange }: { issue: MaintenanceIssue; status: IssueStatus | null; onOpenChange: (o: boolean) => void }) {
  const [note, setNote] = useState('')
  const [cost, setCost] = useState('')
  const set = useHouseRpc('set_issue_status', (_r, v: Record<string, unknown>) => (v.p_status === 'resolved' ? 'Marked as fixed' : `Status: ${ISSUE_STATUS_LABEL[v.p_status as IssueStatus]}`))
  useEffect(() => {
    if (status) {
      setNote('')
      setCost(issue.actual_cost !== null ? String(issue.actual_cost) : '')
    }
  }, [status, issue.actual_cost])
  if (!status) return null
  const costLocked = Boolean(issue.expense_id && issue.expense_status === 'recorded')
  const costInvalid = Boolean(cost) && !isValidMoneyInput(cost)
  const titles: Record<IssueStatus, string> = { open: 'Reopen this repair', waiting: 'Waiting on someone', scheduled: 'Mark as scheduled', in_progress: 'Being fixed', resolved: 'Mark as fixed', cancelled: 'Cancel this repair' }
  return (
    <Dialog open onOpenChange={(o) => !set.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{titles[status]}</DialogTitle>
          <DialogDescription>{status === 'waiting' ? 'E.g. waiting for the landlord to reply, or for a part.' : status === 'resolved' ? 'Record what it cost, if anything.' : 'Add a short note for everyone (optional).'}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {status === 'resolved' && (
            <Field label="Actual cost (optional)" error={costInvalid ? 'Enter an amount like 150.00' : undefined} hint={costLocked ? 'Locked: already shared as a house expense' : issue.responsibility === 'landlord' ? 'Even if the landlord paid, recording it helps next time.' : undefined}>
              <MoneyInput value={cost} disabled={costLocked} onChange={(e) => setCost(e.target.value)} />
            </Field>
          )}
          <Field label={status === 'waiting' || status === 'cancelled' ? 'Note' : 'Note (optional)'}>
            <Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={status === 'waiting' ? 'Waiting for the landlord to approve the quote' : status === 'resolved' ? 'Replaced the tap cartridge' : ''} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={set.isPending}>Back</Button>
          <Button
            disabled={set.isPending || costInvalid || ((status === 'waiting' || status === 'cancelled') && !note.trim())}
            onClick={() => set.mutateAsync({ p_issue: issue.id, p_status: status, p_note: note.trim() || null, p_actual_cost: status === 'resolved' && cost && !costLocked ? cost : null }).then(() => onOpenChange(false)).catch(() => undefined)}
          >
            {set.isPending && <Loader2 className="animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ShareCostDialog({ issue, open, onOpenChange }: { issue: MaintenanceIssue; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { members, me, settings } = useHousehold()
  const categories = useCategories('expense')
  const houseKey = useHouseKey()
  const financeKey = useFinanceKey()
  const [amount, setAmount] = useState('')
  const [paidBy, setPaidBy] = useState('')
  const [date, setDate] = useState(todayISO())
  const [category, setCategory] = useState('')
  const [split, setSplit] = useState<SplitState>(() => initialSplitState(members))
  const [error, setError] = useState<string | null>(null)
  const [key, setKey] = useState(newIdempotencyKey)
  const share = useMut<Record<string, unknown>, string>((v) => rpc<string>('record_maintenance_expense', v), { invalidate: [houseKey, financeKey, ['activity']], success: 'Shared as a house expense: shares are now owed to the payer' })

  useEffect(() => {
    if (!open) return
    setAmount(issue.actual_cost !== null ? String(issue.actual_cost) : issue.estimated_cost !== null ? String(issue.estimated_cost) : '')
    setPaidBy(me?.id ?? '')
    setDate(issue.resolved_at ? issue.resolved_at.slice(0, 10) : todayISO())
    setSplit(initialSplitState(members, settings?.default_split_method ?? 'equal'))
    setError(null)
    setKey(newIdempotencyKey())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useEffect(() => {
    if (open && !category && categories.data?.length) setCategory((categories.data.find((c) => c.name === 'Repairs') ?? categories.data[0]).id)
  }, [open, category, categories.data])

  const totalCents = amount && isValidMoneyInput(amount) ? parseMoneyInput(amount) : null
  const submit = () => {
    if (!totalCents) return setError('Enter the amount paid')
    if (!paidBy) return setError('Who paid?')
    if (!category) return setError('Choose a category')
    const p = buildSplitPayload(totalCents, members, split)
    if (!p.ok) return setError(p.error)
    setError(null)
    share
      .mutateAsync({ p_issue: issue.id, p_category: category, p_paid_by: paidBy, p_amount: amount, p_spent_on: date, p_split_method: p.method, p_members: p.members, p_values: p.values, p_idempotency_key: key })
      .then(() => onOpenChange(false))
      .catch(() => undefined)
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !share.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Share the repair cost</DialogTitle>
          <DialogDescription>Records “Repair: {issue.title}” as a shared expense, so the others owe the payer their share. It shows up under Balances.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Amount paid"><MoneyInput value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
          <Field label="Paid by"><MemberSelect members={members} value={paidBy} onChange={setPaidBy} /></Field>
          <Field label="Date paid"><Input type="date" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Category"><CategorySelect categories={categories.data ?? []} value={category} onChange={setCategory} /></Field>
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Split between</h3>
          <SplitEditor members={members} totalCents={totalCents} state={split} onChange={setSplit} payerId={paidBy} />
        </div>
        {error && <p className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={share.isPending}>Cancel</Button>
          <Button onClick={submit} disabled={share.isPending}>{share.isPending ? <Loader2 className="animate-spin" /> : <HandCoins />} Share cost</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const money = (v: unknown) => (v === null || v === undefined ? '' : formatMoney(toCents(v as string)))

const describe: Describe = (l, { who, before, after }) => {
  if (l.action === 'insert') return after.source_remark_id ? `${who} reported it (from a remark)` : `${who} reported it`
  if (l.action.startsWith('status:')) {
    const s = l.action.slice(7) as IssueStatus
    const note = after.status_note && after.status_note !== before.status_note ? `: “${after.status_note}”` : ''
    if (s === 'resolved') return `${who} marked it fixed${after.actual_cost !== null ? ` (${money(after.actual_cost)})` : ''}${note}`
    if (s === 'open') return `${who} reopened it`
    return `${who} set it to ${ISSUE_STATUS_LABEL[s].toLowerCase()}${note}`
  }
  if (after.expense_id && after.expense_id !== before.expense_id) return `${who} shared the cost (${money(after.actual_cost)}) as a house expense`
  const changes: string[] = []
  if (after.assigned_member_id !== before.assigned_member_id) changes.push('who’s following it up')
  if (after.scheduled_for !== before.scheduled_for) changes.push(after.scheduled_for ? `the visit (${formatDateTime(after.scheduled_for as string)})` : 'the visit')
  if (after.contractor_name !== before.contractor_name || after.contractor_phone !== before.contractor_phone) changes.push('the contractor')
  if (after.estimated_cost !== before.estimated_cost) changes.push(`the estimate${after.estimated_cost !== null ? ` (${money(after.estimated_cost)})` : ''}`)
  if (after.responsibility !== before.responsibility) changes.push(`who pays (${RESPONSIBILITY[after.responsibility as keyof typeof RESPONSIBILITY]?.short})`)
  if (after.status_note !== before.status_note && after.status === before.status && after.status_note) changes.push(`the note: “${after.status_note}”`)
  if (!changes.length && (after.title !== before.title || after.description !== before.description || after.priority !== before.priority || after.location !== before.location || after.category !== before.category)) changes.push('the details')
  return changes.length ? `${who} updated ${changes.join(', ')}` : null
}

export default function MaintenanceDetailPage() {
  const { id = '' } = useParams()
  const issue = useIssue(id)
  const navigate = useNavigate()
  const online = useOnline()
  const { householdId, me, isOwner, memberName } = useHousehold()
  const [editing, setEditing] = useState(false)
  const [status, setStatus] = useState<IssueStatus | null>(null)
  const [sharing, setSharing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const remove = useHouseRpc('delete_issue', 'Repair deleted', () => navigate('/maintenance', { replace: true }))

  if (issue.isLoading) return <PageLoading />
  if (issue.error || !issue.data) return <ErrorState error={issue.error ?? 'Repair not found'} onRetry={() => issue.refetch()} />
  const i = issue.data
  const open = isIssueOpen(i)
  const shared = Boolean(i.expense_id && i.expense_status === 'recorded')
  const canShare = !shared && i.responsibility !== 'landlord'
  const canDelete = isOwner || i.reported_by_member_id === me?.id

  return (
    <>
      <PageHeader
        back={{ to: '/maintenance', label: 'Maintenance' }}
        title={i.title}
        badge={<IssueStatusBadge issue={i} />}
        description={[ISSUE_CATEGORIES[i.category].label, i.location].filter(Boolean).join(' · ')}
        actions={
          <>
            <Button variant="outline" onClick={() => setEditing(true)} disabled={!online}><Pencil /> Edit</Button>
            {open ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button disabled={!online}>Update status <ChevronDown className="opacity-70" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {i.status !== 'waiting' && <DropdownMenuItem onClick={() => setStatus('waiting')}><Hourglass /> Waiting on someone</DropdownMenuItem>}
                  {i.status !== 'scheduled' && <DropdownMenuItem onClick={() => (i.scheduled_for ? setStatus('scheduled') : setEditing(true))}><CalendarClock /> {i.scheduled_for ? 'Scheduled' : 'Book a visit…'}</DropdownMenuItem>}
                  {i.status !== 'in_progress' && <DropdownMenuItem onClick={() => setStatus('in_progress')}><Hammer /> Being fixed</DropdownMenuItem>}
                  <DropdownMenuItem onClick={() => setStatus('resolved')}><Check /> Fixed</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setStatus('cancelled')}><Ban /> Cancel repair</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button variant="outline" onClick={() => setStatus('open')} disabled={!online}><RotateCcw /> Reopen</Button>
            )}
          </>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card className="gap-5 p-5">
            <div className="flex items-center gap-3">
              <IssueIcon issue={i} className="size-10" />
              <div className="min-w-0 flex-1">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Who pays</p>
                <p className="font-semibold">{RESPONSIBILITY[i.responsibility].label}</p>
              </div>
              {i.actual_cost !== null ? (
                <div className="text-right"><p className="text-xs uppercase tracking-wide text-muted-foreground">Cost</p><Money value={i.actual_cost} className="text-lg font-semibold" /></div>
              ) : i.estimated_cost !== null ? (
                <div className="text-right"><p className="text-xs uppercase tracking-wide text-muted-foreground">Estimate</p><Money value={i.estimated_cost} className="text-lg font-semibold text-muted-foreground" /></div>
              ) : null}
            </div>
            {i.status_note && <p className="rounded-lg bg-muted/50 p-3 text-sm">“{i.status_note}”</p>}
            {i.description && <p className="whitespace-pre-wrap text-sm">{i.description}</p>}
            <KeyValue
              items={[
                ['Priority', priorityLabel(i.priority)],
                ['Following up', i.assigned_member_id ? memberName(i.assigned_member_id) : 'No one yet'],
                ['Visit', i.scheduled_for ? formatDateTime(i.scheduled_for) : 'Not booked'],
                ['Contractor', i.contractor_name ? (
                  <span key="c" className="inline-flex items-center gap-2">{i.contractor_name}{i.contractor_phone && <a href={`tel:${i.contractor_phone.replace(/[\s-]/g, '')}`} className="inline-flex items-center gap-1 text-primary hover:underline"><Phone className="size-3.5" /> {i.contractor_phone}</a>}</span>
                ) : i.contractor_phone ? <a key="p" href={`tel:${i.contractor_phone.replace(/[\s-]/g, '')}`} className="text-primary hover:underline">{i.contractor_phone}</a> : '—'],
                ['Reported', `${memberName(i.reported_by_member_id)} · ${formatDateTime(i.created_at)}`],
                ...(i.resolved_at ? ([['Fixed', formatDateTime(i.resolved_at)]] as Array<[string, React.ReactNode]>) : []),
                ...(i.inventory_item_id ? ([['Item', <Link key="it" to={`/inventory/${i.inventory_item_id}`} className="inline-flex items-center gap-1 text-primary hover:underline"><Package className="size-3.5" /> View item</Link>]] as Array<[string, React.ReactNode]>) : []),
                ...(i.source_remark_id ? ([['From', <Link key="r" to={`/remarks/${i.source_remark_id}`} className="inline-flex items-center gap-1 text-primary hover:underline"><MessagesSquare className="size-3.5" /> A remark</Link>]] as Array<[string, React.ReactNode]>) : []),
              ]}
            />
            <div className="flex flex-wrap items-center gap-2 border-t pt-4">
              {shared ? (
                <Link to={`/expenses/${i.expense_id}`} className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"><HandCoins className="size-4" /> Shared as a house expense</Link>
              ) : canShare ? (
                <Button size="sm" variant="outline" onClick={() => setSharing(true)} disabled={!online}><HandCoins /> Share the cost</Button>
              ) : (
                <span className="text-xs text-muted-foreground">The landlord is paying, so there’s nothing to split.</span>
              )}
              {canDelete && <Button size="sm" variant="ghost" className="ml-auto text-destructive hover:text-destructive" onClick={() => setDeleting(true)} disabled={!online}><Trash2 /> Delete</Button>}
            </div>
          </Card>
          <Card className="p-5">
            <CommentThread targetType="maintenance" targetId={i.id} title="Updates & discussion" />
          </Card>
        </div>
        <div className="space-y-5">
          <Card className="gap-0 p-4">
            <Attachments householdId={householdId} entityType="maintenance" entityId={i.id} category="photo" accept="image/*,application/pdf" canEdit={online} label="Photos, quotes & invoices" />
          </Card>
          <Card className="gap-3 p-4">
            <h3 className="text-sm font-semibold">History</h3>
            <EntityTimeline entityId={i.id} describe={describe} />
          </Card>
        </div>
      </div>
      <IssueForm open={editing} onOpenChange={setEditing} issue={i} />
      <StatusDialog issue={i} status={status} onOpenChange={(o) => !o && setStatus(null)} />
      <ShareCostDialog issue={i} open={sharing} onOpenChange={setSharing} />
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title="Delete this repair?" description="It disappears with its photos and updates. Cancelling keeps a record instead." confirmLabel="Delete" destructive onConfirm={() => remove.mutateAsync({ p_issue: i.id })} />
    </>
  )
}
