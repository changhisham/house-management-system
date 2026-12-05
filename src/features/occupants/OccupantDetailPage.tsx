import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { BadgeMinus, CreditCard, HandCoins, LogIn, LogOut, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Attachments } from '@/components/common/Attachments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable, type Column } from '@/components/common/DataTable'
import { KeyValue, Money, StatCard, StatusBadge } from '@/components/common/display'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, QueryBoundary } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useMut, useRow, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { formatDate, todayISO } from '@/lib/dates'
import { titleCase } from '@/lib/format'
import { toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { BillCategory, ContributionRule, CreditEntry, FinancialAdjustment, Occupancy, Occupant, OccupantBalanceRow, PaymentSummary, Receivable } from '@/lib/types'
import { AdjustmentDialog, ApplyCreditDialog, RecordPaymentDialog, RefundDialog } from '../payments/dialogs'
import { ContributionRuleDialog, MoveInDialog, MoveOutDialog, OccupantFormDialog } from './forms'

export default function OccupantDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { propertyId } = useProperty()
  const { can } = useAuth()
  const [dialog, setDialog] = useState<null | 'edit' | 'pay' | 'adjust' | 'credit' | 'refund' | 'movein'>(null)
  const [moveOut, setMoveOut] = useState<Occupancy | null>(null)
  const [ruleFor, setRuleFor] = useState<string | null>(null)
  const [deleteRule, setDeleteRule] = useState<ContributionRule | null>(null)
  const canFinance = can('payments.view', propertyId)
  const today = todayISO()

  const occupant = useRow<Occupant>(['occupants', id], () => supabase.from('occupants').select('*').eq('id', id!).single())
  const occupancies = useRows<Occupancy & { rooms: { name: string } }>(['occupancies', 'occupant', id], () =>
    supabase.from('occupancies').select('*, rooms(name)').eq('occupant_id', id!).order('start_date', { ascending: false }))
  const rules = useRows<ContributionRule>(['contribution_rules', id], () =>
    supabase.from('occupant_contribution_rules').select('*, occupancies!inner(occupant_id)').eq('occupancies.occupant_id', id!))
  const categories = useRows<BillCategory>(['bill_categories'], () => supabase.from('bill_categories').select('*').eq('is_active', true).order('sort_order'))
  const balance = useRows<OccupantBalanceRow>(['balances', 'occupant', id], () => supabase.from('v_occupant_balances').select('*').eq('occupant_id', id!), canFinance)
  const receivables = useRows<Receivable>(['receivables', id, 'all'], () => supabase.from('v_receivables').select('*').eq('occupant_id', id!).order('due_date', { ascending: false }), canFinance)
  const payments = useRows<PaymentSummary>(['payments', 'occupant', id], () => supabase.from('v_payment_summary').select('*').eq('occupant_id', id!).order('paid_at', { ascending: false }), canFinance)
  const credit = useRows<CreditEntry>(['credit', 'entries', id], () => supabase.from('credit_balances').select('*').eq('occupant_id', id!).order('created_at', { ascending: false }), canFinance)
  const adjustments = useRows<FinancialAdjustment>(['adjustments', id], () => supabase.from('financial_adjustments').select('*').eq('occupant_id', id!).order('created_at', { ascending: false }), canFinance)

  const removeRule = useMut(async (r: ContributionRule) => {
    const { error } = await supabase.from('occupant_contribution_rules').delete().eq('id', r.id)
    if (error) throw error
  }, { invalidate: [['contribution_rules']], success: 'Arrangement removed' })

  const b = balance.data?.[0]
  const current = occupancies.data?.find((o) => !o.end_date || o.end_date >= today)
  const catName = (cid: string | null) => (cid ? (categories.data?.find((c) => c.id === cid)?.name ?? 'Category') : 'All categories')

  const recvCols: Column<Receivable>[] = [
    { key: 'desc', header: 'Item', primary: true, value: (r) => r.description, cell: (r) => (
      <div><p className="font-medium">{r.bill_id ? <Link to={`/bills/${r.bill_id}`} className="hover:underline">{r.description}</Link> : r.description}</p>
        <p className="text-xs text-muted-foreground">{r.category_name}</p></div>) },
    { key: 'due', header: 'Due', value: (r) => r.due_date, cell: (r) => <span className={toCents(r.outstanding) > 0 && r.due_date < today ? 'text-destructive' : ''}>{formatDate(r.due_date)}</span> },
    { key: 'charged', header: 'Charged', align: 'right', value: (r) => toCents(r.original_amount) + toCents(r.adjustments_total), cell: (r) => (
      <span><Money cents={toCents(r.original_amount) + toCents(r.adjustments_total)} />{toCents(r.adjustments_total) !== 0 && <span className="block text-xs text-muted-foreground">incl. <Money value={r.adjustments_total} sign /> adj.</span>}</span>) },
    { key: 'paid', header: 'Paid', align: 'right', value: (r) => toCents(r.paid_total), cell: (r) => <Money value={r.paid_total} muted /> },
    { key: 'outstanding', header: 'Outstanding', align: 'right', value: (r) => toCents(r.outstanding), cell: (r) => toCents(r.outstanding) === 0 ? <StatusBadge status="paid" /> : <Money value={r.outstanding} className="font-medium" /> },
  ]

  const payCols: Column<PaymentSummary>[] = [
    { key: 'receipt', header: 'Receipt', primary: true, value: (p) => p.receipt_number, cell: (p) => <Link to={`/payments/${p.id}`} className="font-medium hover:underline">{p.receipt_number}</Link> },
    { key: 'date', header: 'Date', value: (p) => p.paid_at, cell: (p) => formatDate(p.paid_at) },
    { key: 'kind', header: 'Type', value: (p) => p.kind, cell: (p) => <StatusBadge status={p.is_reversed ? 'reversed' : p.kind} /> },
    { key: 'method', header: 'Method', value: (p) => p.payment_method_name },
    { key: 'amount', header: 'Amount', align: 'right', value: (p) => toCents(p.amount), cell: (p) => <Money value={p.amount} className={toCents(p.amount) < 0 ? 'text-destructive' : ''} /> },
  ]

  return (
    <QueryBoundary query={occupant}>
      {(o) => (
        <div className="space-y-6">
          <PageHeader title={o.full_name} back={{ to: '/occupants', label: 'Occupants' }} badge={<StatusBadge status={o.status} />}
            description={current ? `${current.rooms.name} since ${formatDate(current.start_date)}` : 'No current room'}
            actions={<>
              {can('payments.manage', propertyId) && <Button size="sm" onClick={() => setDialog('pay')}><CreditCard /> Record payment</Button>}
              {can('allocations.finalize', propertyId) && <Button size="sm" variant="outline" onClick={() => setDialog('adjust')}><BadgeMinus /> Adjustment</Button>}
              {can('occupants.manage', propertyId) && <Button size="sm" variant="outline" onClick={() => setDialog('edit')}><Pencil /> Edit</Button>}
            </>} />

          {canFinance && b && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label="Outstanding" value={<Money value={b.outstanding} />} tone={toCents(b.overdue) > 0 ? 'red' : 'amber'}
                hint={toCents(b.overdue) > 0 ? <span className="text-destructive"><Money value={b.overdue} /> overdue</span> : 'Nothing overdue'} />
              <StatCard label="Credit" value={<Money value={b.credit_balance} />} tone="teal" hint={
                toCents(b.credit_balance) > 0 && can('payments.manage', propertyId) ? (
                  <span className="flex gap-2">
                    <button className="text-primary hover:underline" onClick={() => setDialog('credit')}>Apply</button>
                    <button className="text-primary hover:underline" onClick={() => setDialog('refund')}>Refund</button>
                  </span>) : 'From overpayments'} />
              <StatCard label="Total charged" value={<Money value={b.total_charged} />} tone="blue" />
              <StatCard label="Total paid" value={<Money value={b.total_paid} />} tone="green" />
            </div>
          )}

          <Tabs defaultValue={canFinance ? 'ledger' : 'profile'}>
            <TabsList className="w-full justify-start overflow-x-auto sm:w-auto">
              {canFinance && <TabsTrigger value="ledger">Balances</TabsTrigger>}
              {canFinance && <TabsTrigger value="payments">Payments</TabsTrigger>}
              <TabsTrigger value="occupancy">Occupancy</TabsTrigger>
              <TabsTrigger value="profile">Profile</TabsTrigger>
              <TabsTrigger value="documents">Documents</TabsTrigger>
            </TabsList>

            {canFinance && (
              <TabsContent value="ledger" className="mt-4 space-y-6">
                <DataTable data={receivables.data} isLoading={receivables.isLoading} error={receivables.error} columns={recvCols} rowKey={(r) => r.receivable_id}
                  searchPlaceholder="Search items…" initialSort={{ key: 'due', dir: 'desc' }}
                  filters={[{ key: 'state', label: 'Status', value: (r) => (toCents(r.outstanding) > 0 ? 'open' : 'settled'), options: [{ value: 'open', label: 'Open' }, { value: 'settled', label: 'Settled' }] }]}
                  empty={<EmptyState title="No charges yet" description="Charges appear when bill allocations are finalized." />} />
                <div className="grid gap-4 lg:grid-cols-2">
                  <Card className="gap-2 p-4">
                    <h3 className="text-sm font-semibold">Adjustments</h3>
                    {!adjustments.data?.length ? <p className="text-sm text-muted-foreground">No adjustments.</p> : (
                      <ul className="divide-y text-sm">
                        {adjustments.data.map((a) => (
                          <li key={a.id} className="flex justify-between gap-3 py-2">
                            <span className="min-w-0"><span className="font-medium">{titleCase(a.adjustment_type)}</span> · {a.description ?? a.reason}
                              <span className="block text-xs text-muted-foreground">{formatDate(a.created_at)} · {a.reason}</span></span>
                            <Money value={a.amount} sign />
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                  <Card className="gap-2 p-4">
                    <h3 className="text-sm font-semibold">Credit history</h3>
                    {!credit.data?.length ? <p className="text-sm text-muted-foreground">No credit activity.</p> : (
                      <ul className="divide-y text-sm">
                        {credit.data.map((c) => (
                          <li key={c.id} className="flex justify-between gap-3 py-2">
                            <span><StatusBadge status={c.entry_type} /> <span className="text-xs text-muted-foreground">{formatDate(c.created_at)} · {c.reason}</span></span>
                            <Money value={c.amount} sign />
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                </div>
              </TabsContent>
            )}

            {canFinance && (
              <TabsContent value="payments" className="mt-4">
                <DataTable data={payments.data} isLoading={payments.isLoading} error={payments.error} columns={payCols} rowKey={(p) => p.id}
                  initialSort={{ key: 'date', dir: 'desc' }} empty={<EmptyState icon={HandCoins} title="No payments recorded" />} />
              </TabsContent>
            )}

            <TabsContent value="occupancy" className="mt-4 space-y-4">
              <div className="flex justify-end">
                {can('occupants.manage', propertyId) && !current && <Button size="sm" onClick={() => setDialog('movein')}><LogIn /> Move in</Button>}
              </div>
              {!occupancies.data?.length ? <EmptyState title="No occupancies" description="Move this occupant into a room to start billing." /> : occupancies.data.map((oc) => {
                const ocRules = (rules.data ?? []).filter((r) => r.occupancy_id === oc.id)
                const active = !oc.end_date || oc.end_date >= today
                return (
                  <Card key={oc.id} className="gap-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-medium"><Link to={`/rooms/${oc.room_id}`} className="hover:underline">{oc.rooms.name}</Link> {active ? <StatusBadge status="active" /> : <StatusBadge status="former" label="Ended" />}</p>
                        <p className="text-sm text-muted-foreground">{formatDate(oc.start_date)} → {oc.end_date ? formatDate(oc.end_date) : 'present'}{oc.end_reason ? ` · ${oc.end_reason}` : ''}</p>
                      </div>
                      {can('occupants.manage', propertyId) && !oc.end_date && <Button size="sm" variant="outline" onClick={() => setMoveOut(oc)}><LogOut /> Move out</Button>}
                    </div>
                    <KeyValue className="sm:grid-cols-3" items={[
                      ['Rent', oc.rent_amount ? <Money value={oc.rent_amount} /> : null], ['Deposit', oc.deposit_amount ? <Money value={oc.deposit_amount} /> : null],
                      ['Bill share weight', String(oc.bill_share_weight)]]} />
                    <div className="rounded-lg border bg-muted/30 p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Custom contribution arrangements</p>
                        {can('occupants.manage', propertyId) && active && <Button size="xs" variant="ghost" onClick={() => setRuleFor(oc.id)}><Plus /> Add</Button>}
                      </div>
                      {!ocRules.length ? <p className="text-sm text-muted-foreground">Standard equal share.</p> : (
                        <ul className="space-y-1 text-sm">
                          {ocRules.map((r) => (
                            <li key={r.id} className="flex items-center justify-between gap-2">
                              <span><strong>{catName(r.bill_category_id)}</strong>: {r.mode === 'exempt' ? 'Exempt' : r.mode === 'weight' ? `${Number(r.value)} shares` : r.mode === 'percentage' ? `${Number(r.value)}%` : <Money value={r.value} />}
                                {r.notes && <span className="text-muted-foreground"> · {r.notes}</span>}</span>
                              {can('occupants.manage', propertyId) && <Button size="icon-xs" variant="ghost" onClick={() => setDeleteRule(r)} aria-label="Remove arrangement"><Trash2 /></Button>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </Card>
                )
              })}
            </TabsContent>

            <TabsContent value="profile" className="mt-4">
              <Card className="p-5">
                <KeyValue items={[
                  ['Preferred name', o.preferred_name], ['Email', o.email], ['Phone', o.phone], ['IC / Passport', o.id_number],
                  ['Occupation', o.occupation], ['Emergency contact', [o.emergency_contact_name, o.emergency_contact_phone].filter(Boolean).join(' · ') || null],
                  ['Added', formatDate(o.created_at)]]} />
                {o.notes && <p className="mt-4 whitespace-pre-wrap text-sm text-muted-foreground">{o.notes}</p>}
              </Card>
            </TabsContent>
            <TabsContent value="documents" className="mt-4">
              <Card className="p-5"><Attachments propertyId={propertyId} entityType="occupant" entityId={o.id} category="agreement" canEdit label="Agreements & documents" /></Card>
            </TabsContent>
          </Tabs>

          <OccupantFormDialog open={dialog === 'edit'} onOpenChange={(v) => setDialog(v ? 'edit' : null)} occupant={o} />
          <RecordPaymentDialog open={dialog === 'pay'} onOpenChange={(v) => setDialog(v ? 'pay' : null)} occupantId={o.id} />
          <AdjustmentDialog open={dialog === 'adjust'} onOpenChange={(v) => setDialog(v ? 'adjust' : null)} occupantId={o.id} />
          <ApplyCreditDialog open={dialog === 'credit'} onOpenChange={(v) => setDialog(v ? 'credit' : null)} occupantId={o.id} />
          <RefundDialog open={dialog === 'refund'} onOpenChange={(v) => setDialog(v ? 'refund' : null)} occupantId={o.id} />
          <MoveInDialog open={dialog === 'movein'} onOpenChange={(v) => setDialog(v ? 'movein' : null)} occupantId={o.id} />
          <MoveOutDialog open={Boolean(moveOut)} onOpenChange={(v) => !v && setMoveOut(null)} occupancy={moveOut} />
          <ContributionRuleDialog open={Boolean(ruleFor)} onOpenChange={(v) => !v && setRuleFor(null)} occupancyId={ruleFor ?? ''}
            categories={(categories.data ?? []).map((c) => ({ id: c.id, name: c.name }))} />
          <ConfirmDialog open={Boolean(deleteRule)} onOpenChange={(v) => !v && setDeleteRule(null)} title="Remove arrangement?"
            description="Future allocations will use the standard share. Finalized bills are not affected." confirmLabel="Remove" destructive
            onConfirm={() => removeRule.mutateAsync(deleteRule!)} />
        </div>
      )}
    </QueryBoundary>
  )
}
