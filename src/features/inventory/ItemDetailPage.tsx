import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Archive, ArchiveRestore, HandCoins, Loader2, Pencil, ShieldAlert, ShieldCheck, Trash2, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Attachments } from '@/components/common/Attachments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { KeyValue, Money, StatusBadge } from '@/components/common/display'
import { ErrorState, LoadingState, PageLoading } from '@/components/common/states'
import { EntityTimeline, type Describe } from '@/components/common/Timeline'
import { useAuth } from '@/hooks/useAuth'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDate, formatDateTime } from '@/lib/dates'
import type { InventoryItem, IssueCategory } from '@/lib/types'
import { Field, OptionSelect } from '@/features/finance/forms'
import { PRIORITY_OPTIONS, useHouseRpc } from '@/features/chores/api'
import { ISSUE_CATEGORY_OPTIONS, RESPONSIBILITY_OPTIONS } from '@/features/house/api'
import { IssueStatusBadge } from '@/features/maintenance/MaintenancePage'
import { CONDITIONS, ITEM_CATEGORIES, OWNERSHIP, useInventoryItem, useItemIssues, warrantyDays } from './api'
import { ItemIcon, WarrantyText } from './InventoryPage'
import { ItemForm } from './ItemForm'

const ISSUE_FOR: Partial<Record<InventoryItem['category'], IssueCategory>> = { appliance: 'appliance', kitchen: 'appliance', electronics: 'appliance', furniture: 'furniture', bathroom: 'plumbing' }

function ReportRepairDialog({ item, open, onOpenChange }: { item: InventoryItem; open: boolean; onOpenChange: (o: boolean) => void }) {
  const navigate = useNavigate()
  const w = warrantyDays(item)
  const [v, setV] = useState({ title: '', category: 'appliance', priority: 'medium', responsibility: 'undecided', description: '' })
  const report = useHouseRpc<Record<string, unknown>, string>('report_item_issue', 'Repair reported', (id) => navigate(`/maintenance/${id}`))
  useEffect(() => {
    if (open) setV({ title: `${item.name}: `, category: ISSUE_FOR[item.category] ?? 'other', priority: 'medium', responsibility: item.ownership === 'landlord' ? 'landlord' : item.ownership === 'shared' ? 'household' : 'undecided', description: '' })
  }, [open, item.name, item.category, item.ownership])
  return (
    <Dialog open={open} onOpenChange={(o) => !report.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Report a repair for {item.name}</DialogTitle>
          <DialogDescription>
            {w !== null && w >= 0 ? `Still under warranty until ${formatDate(item.warranty_until)}. Check the receipt and warranty card before paying for a repair.` : 'The repair is tracked under Maintenance and linked to this item.'}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="What’s wrong?" className="sm:col-span-2"><Input value={v.title} maxLength={160} autoFocus onChange={(e) => setV({ ...v, title: e.target.value })} /></Field>
          <Field label="Type"><OptionSelect options={ISSUE_CATEGORY_OPTIONS} value={v.category} onChange={(c) => setV({ ...v, category: c })} /></Field>
          <Field label="Priority"><OptionSelect options={PRIORITY_OPTIONS} value={v.priority} onChange={(p) => setV({ ...v, priority: p })} /></Field>
          <Field label="Who pays?" className="sm:col-span-2"><OptionSelect options={RESPONSIBILITY_OPTIONS} value={v.responsibility} onChange={(r) => setV({ ...v, responsibility: r })} /></Field>
          <Field label="Details (optional)" className="sm:col-span-2"><Textarea rows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={report.isPending}>Cancel</Button>
          <Button disabled={report.isPending || !v.title.trim() || v.title.trim() === `${item.name}:`} onClick={() => report.mutateAsync({ p_item: item.id, p_title: v.title.trim(), p_category: v.category, p_description: v.description.trim() || null, p_priority: v.priority, p_responsibility: v.responsibility }).then(() => onOpenChange(false)).catch(() => undefined)}>
            {report.isPending ? <Loader2 className="animate-spin" /> : <Wrench />} Report repair
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const describe: Describe = (l, { who, before, after }) => {
  if (l.action === 'insert') return `${who} added it`
  if (l.action === 'status:disposed') return `${who} marked it as gone${after.disposal_note ? `: “${after.disposal_note}”` : ''}`
  if (l.action === 'status:in_use') return `${who} put it back in the inventory`
  if (after.condition !== before.condition) return `${who} changed the condition to ${CONDITIONS[after.condition as InventoryItem['condition']]?.label.toLowerCase()}`
  if (l.action === 'update') return `${who} updated the details`
  return null
}

export default function ItemDetailPage() {
  const { id = '' } = useParams()
  const item = useInventoryItem(id)
  const issues = useItemIssues(id)
  const navigate = useNavigate()
  const online = useOnline()
  const { session } = useAuth()
  const { householdId, isOwner, memberName } = useHousehold()
  const [editing, setEditing] = useState(false)
  const [repair, setRepair] = useState(false)
  const [disposing, setDisposing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const dispose = useHouseRpc<Record<string, unknown>>('set_item_disposed', (_r, v) => (v.p_disposed ? 'Marked as gone' : 'Back in the inventory'))
  const remove = useHouseRpc('delete_inventory_item', 'Item deleted', () => navigate('/inventory', { replace: true }))

  if (item.isLoading) return <PageLoading />
  if (item.error || !item.data) return <ErrorState error={item.error ?? 'Item not found'} onRetry={() => item.refetch()} />
  const it = item.data
  const w = warrantyDays(it)
  const gone = it.status === 'disposed'

  return (
    <>
      <PageHeader
        back={{ to: '/inventory', label: 'Inventory' }}
        title={it.name}
        badge={gone ? <StatusBadge status="disposed" label="Gone" tone="gray" /> : <StatusBadge status={it.condition} label={CONDITIONS[it.condition].label} tone={CONDITIONS[it.condition].tone} />}
        description={[ITEM_CATEGORIES[it.category].label, it.location].filter(Boolean).join(' · ')}
        actions={
          <>
            {!gone && <Button variant="outline" onClick={() => setRepair(true)} disabled={!online}><Wrench /> Report repair</Button>}
            <Button variant="outline" onClick={() => setEditing(true)} disabled={!online}><Pencil /> Edit</Button>
          </>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card className="gap-5 p-5">
            <div className="flex items-center gap-3">
              <ItemIcon item={it} className="size-10" />
              <div className="min-w-0 flex-1">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Belongs to</p>
                <p className="font-semibold">{it.ownership === 'personal' ? memberName(it.owner_member_id) : OWNERSHIP[it.ownership].label}</p>
              </div>
              {it.purchase_price !== null && <div className="text-right"><p className="text-xs uppercase tracking-wide text-muted-foreground">Paid</p><Money value={it.purchase_price} className="text-lg font-semibold" /></div>}
            </div>
            {w !== null && (
              <div className={w < 0 ? 'flex items-center gap-2 rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground' : w <= 30 ? 'flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm' : 'flex items-center gap-2 rounded-lg border border-success/30 bg-success/5 p-3 text-sm'}>
                {w < 0 ? <ShieldAlert className="size-4" /> : <ShieldCheck className={w <= 30 ? 'size-4 text-warning' : 'size-4 text-success'} />}
                <span>Warranty: <WarrantyText item={it} /></span>
              </div>
            )}
            {gone && <p className="rounded-lg bg-muted/50 p-3 text-sm">Gone since {formatDateTime(it.disposed_at)}{it.disposal_note ? `: “${it.disposal_note}”` : ''}</p>}
            {it.notes && <p className="whitespace-pre-wrap text-sm">{it.notes}</p>}
            <KeyValue
              items={[
                ['Quantity', String(it.quantity)],
                ['Bought', it.purchase_date ? `${formatDate(it.purchase_date)}${it.purchased_from ? ` · ${it.purchased_from}` : ''}` : it.purchased_from ?? '—'],
                ['Model / serial', it.serial_number ?? '—'],
                ['Shared expense', it.expense_id ? <Link key="e" to={`/expenses/${it.expense_id}`} className="inline-flex items-center gap-1 text-primary hover:underline"><HandCoins className="size-3.5" /> View expense</Link> : '—'],
              ]}
            />
            <div className="flex flex-wrap gap-2 border-t pt-4">
              <Button size="sm" variant="ghost" onClick={() => (gone ? dispose.mutate({ p_item: it.id, p_disposed: false }) : setDisposing(true))} disabled={!online || dispose.isPending}>{gone ? <><ArchiveRestore /> Back in the house</> : <><Archive /> Mark as gone</>}</Button>
              {(isOwner || it.created_by === session?.user.id) && <Button size="sm" variant="ghost" className="ml-auto text-destructive hover:text-destructive" onClick={() => setDeleting(true)} disabled={!online}><Trash2 /> Delete</Button>}
            </div>
          </Card>
          <Card className="gap-3 p-5">
            <h3 className="flex items-center gap-2 text-sm font-semibold"><Wrench className="size-4 text-muted-foreground" /> Repairs</h3>
            {issues.isLoading ? <LoadingState rows={2} /> : !issues.data?.length ? (
              <p className="text-sm text-muted-foreground">No repairs so far.</p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {issues.data.map((i) => (
                  <li key={i.id}>
                    <Link to={`/maintenance/${i.id}`} className="flex items-center gap-3 px-3 py-2.5 text-sm hover:bg-muted/40">
                      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{i.title}</span><span className="text-xs text-muted-foreground">{formatDate(i.created_at)}</span></span>
                      {i.actual_cost !== null && <Money value={i.actual_cost} className="text-xs" />}
                      <IssueStatusBadge issue={i} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="space-y-5">
          <Card className="gap-0 p-4">
            <Attachments householdId={householdId} entityType="inventory" entityId={it.id} category="warranty" accept="image/*,application/pdf" canEdit={online} label="Receipt, warranty & manual" />
          </Card>
          <Card className="gap-3 p-4">
            <h3 className="text-sm font-semibold">History</h3>
            <EntityTimeline entityId={it.id} describe={describe} />
          </Card>
        </div>
      </div>
      <ItemForm open={editing} onOpenChange={setEditing} item={it} />
      <ReportRepairDialog item={it} open={repair} onOpenChange={setRepair} />
      <ConfirmDialog open={disposing} onOpenChange={setDisposing} title={`Mark ${it.name} as gone?`} description="It stays in the history (with its receipts and repairs) but drops off the active list." confirmLabel="Mark as gone" requireReason reasonLabel="What happened to it? e.g. sold, broke, someone took it when moving out" onConfirm={(note) => dispose.mutateAsync({ p_item: it.id, p_disposed: true, p_note: note })} />
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title={`Delete ${it.name}?`} description="It disappears with its files. Marking it as gone keeps a record instead." confirmLabel="Delete" destructive onConfirm={() => remove.mutateAsync({ p_item: it.id })} />
    </>
  )
}
