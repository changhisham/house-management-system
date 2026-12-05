import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { z } from 'zod'
import { Ban, BadgeMinus, CheckCircle2, Lock, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Attachments } from '@/components/common/Attachments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { ColorDot, KeyValue, Money, StatusBadge } from '@/components/common/display'
import { FormDialog } from '@/components/common/FormDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { QueryBoundary } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { rpc, useLookups, useMut, useRow, useRows } from '@/hooks/useData'
import { formatDate, formatDateTime, formatPeriod, todayISO } from '@/lib/dates'
import { titleCase } from '@/lib/format'
import { toCents } from '@/lib/money'
import { supabase, unwrap } from '@/lib/supabase'
import type { BillAllocation, BillAllocationLine, BillSummary, Receivable } from '@/lib/types'
import { zDate } from '@/lib/validation'
import { AdjustmentDialog } from '../payments/dialogs'
import { AllocationEditor } from './AllocationEditor'
import { BillFormDialog } from './BillForm'

type AllocWithLines = BillAllocation & { bill_allocation_lines: BillAllocationLine[] }

const paidSchema = z.object({ provider_paid_date: zDate('Payment date'), provider_paid_method: z.string().min(1, 'Choose a method') })

export default function BillDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { can } = useAuth()
  const { occupantName, paymentMethods } = useLookups()
  const [dialog, setDialog] = useState<null | 'edit' | 'void' | 'paid' | 'unpaid'>(null)
  const [adjust, setAdjust] = useState<{ occupantId: string; lineId: string } | null>(null)

  const bill = useRow<BillSummary>(['bills', id], () => supabase.from('v_bill_summary').select('*').eq('id', id!).single())
  const allocations = useRows<AllocWithLines>(['allocation', id], () =>
    supabase.from('bill_allocations').select('*, bill_allocation_lines(*)').eq('bill_id', id!))
  const receivables = useRows<Receivable>(['receivables', 'bill', id], () => supabase.from('v_receivables').select('*').eq('bill_id', id!))

  const voidBill = useMut((reason: string) => rpc('void_bill', { p_bill_id: id, p_reason: reason }), { invalidate: [['bills'], ['allocation'], ['reports']], success: 'Bill voided' })
  const setProvider = useMut(async (v: { provider_payment_status: 'paid' | 'unpaid'; provider_paid_date: string | null; provider_paid_method: string | null }) => {
    unwrap(await supabase.from('bills').update(v).eq('id', id!).select().single())
  }, { invalidate: [['bills']], success: 'Provider payment updated' })

  return (
    <QueryBoundary query={bill}>
      {(b) => {
        const propertyId = b.property_id
        const finalized = allocations.data?.find((a) => a.status === 'finalized') ?? null
        const draft = allocations.data?.find((a) => a.status === 'draft') ?? null
        const canManage = can('bills.manage', propertyId)
        return (
          <div className="space-y-6">
            <PageHeader title={b.title} back={{ to: '/bills', label: 'Bills' }}
              badge={<><StatusBadge status={b.status === 'void' ? 'void' : b.allocation_status} label={b.status === 'void' ? 'Void' : b.allocation_status === 'none' ? 'Not allocated' : undefined} />
                {b.allocation_status === 'finalized' && <StatusBadge status={b.collection_status} />}</>}
              description={<span className="inline-flex items-center gap-1.5"><ColorDot color={b.category_color} /> {b.category_name} · {formatPeriod(b.period_start, b.period_end)}</span>}
              actions={canManage && b.status !== 'void' && <>
                {b.provider_payment_status === 'unpaid'
                  ? <Button size="sm" variant="outline" onClick={() => setDialog('paid')}><CheckCircle2 /> Mark paid to provider</Button>
                  : <Button size="sm" variant="ghost" onClick={() => setDialog('unpaid')}>Mark provider unpaid</Button>}
                {!finalized && <Button size="sm" variant="outline" onClick={() => setDialog('edit')}><Pencil /> Edit</Button>}
                {!finalized && <Button size="sm" variant="ghost" onClick={() => setDialog('void')}><Ban /> Void</Button>}
              </>} />

            <div className="grid gap-4 lg:grid-cols-3">
              <Card className="p-5 lg:col-span-2">
                <KeyValue className="sm:grid-cols-3" items={[
                  ['Amount', <span key="a"><Money value={b.amount} className="font-semibold" />{b.is_estimate && <span className="ml-1 text-xs text-warning">(estimate)</span>}</span>],
                  ['Due date', formatDate(b.due_date)], ['Issue date', formatDate(b.issue_date)],
                  ['Provider', b.provider], ['Account no.', b.account_number], ['Reference', b.reference],
                  ['Paid to provider', b.provider_payment_status === 'paid' ? `${formatDate(b.provider_paid_date)} · ${titleCase(b.provider_paid_method)}` : 'Unpaid'],
                  ['Recurring', b.recurring_rule_id ? <Link key="r" to="/bills/recurring" className="text-primary hover:underline">Generated from rule</Link> : 'No'],
                  ['Status', b.status === 'void' ? `Void — ${b.void_reason}` : titleCase(b.status)],
                ]} />
                {b.notes && <p className="mt-4 whitespace-pre-wrap text-sm text-muted-foreground">{b.notes}</p>}
              </Card>
              <Card className="gap-3 p-5">
                <h3 className="text-sm font-semibold">Money flow</h3>
                <dl className="space-y-2 text-sm">
                  <div className="flex justify-between"><dt className="text-muted-foreground">House cost</dt><dd><Money value={b.amount} /></dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">Allocated to occupants</dt><dd><Money value={b.allocated_total} /></dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">Owner/house share</dt><dd><Money value={b.owner_remainder} /></dd></div>
                  <div className="flex justify-between border-t pt-2"><dt className="text-muted-foreground">Collected</dt><dd><Money value={b.collected_total} className="text-success" /></dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">Outstanding</dt><dd><Money value={b.outstanding_total} className="font-semibold" /></dd></div>
                </dl>
              </Card>
            </div>

            {b.status !== 'void' && (finalized ? (
              <Card className="gap-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 font-semibold"><Lock className="size-4 text-primary" /> Finalized allocation</h3>
                  <p className="text-xs text-muted-foreground">{titleCase(finalized.method)} · proration {finalized.proration} · finalized {formatDateTime(finalized.finalized_at)}</p>
                </div>
                <div className="overflow-x-auto rounded-xl border">
                  <table className="w-full min-w-[560px] text-sm">
                    <thead className="bg-muted/50 text-xs text-muted-foreground">
                      <tr><th className="px-3 py-2 text-left font-medium">Occupant</th><th className="px-3 py-2 text-right font-medium">Days</th>
                        <th className="px-3 py-2 text-right font-medium">Allocated</th><th className="px-3 py-2 text-right font-medium">Adjustments</th>
                        <th className="px-3 py-2 text-right font-medium">Paid</th><th className="px-3 py-2 text-right font-medium">Outstanding</th><th className="w-10" /></tr>
                    </thead>
                    <tbody className="divide-y">
                      {finalized.bill_allocation_lines.map((l) => {
                        const r = receivables.data?.find((x) => x.allocation_line_id === l.id)
                        return (
                          <tr key={l.id}>
                            <td className="px-3 py-2"><Link to={`/occupants/${l.occupant_id}`} className="font-medium hover:underline">{occupantName(l.occupant_id)}</Link></td>
                            <td className="tabular px-3 py-2 text-right">{l.eligible_days ?? '—'}/{l.period_days ?? '—'}</td>
                            <td className="px-3 py-2 text-right"><Money value={l.amount} /></td>
                            <td className="px-3 py-2 text-right"><Money value={r?.adjustments_total ?? 0} sign muted /></td>
                            <td className="px-3 py-2 text-right"><Money value={r?.paid_total ?? 0} muted /></td>
                            <td className="px-3 py-2 text-right">{r && toCents(r.outstanding) === 0 ? <StatusBadge status="paid" /> : <Money value={r?.outstanding ?? l.amount} className="font-medium" />}</td>
                            <td className="px-2 py-2">{can('allocations.finalize', propertyId) && (
                              <Button size="icon-sm" variant="ghost" onClick={() => setAdjust({ occupantId: l.occupant_id, lineId: l.id })} aria-label="Post adjustment"><BadgeMinus /></Button>)}</td>
                          </tr>
                        )
                      })}
                      {toCents(finalized.owner_remainder) > 0 && (
                        <tr className="bg-muted/30"><td className="px-3 py-2 text-muted-foreground">Owner / house remainder</td><td /><td className="px-3 py-2 text-right"><Money value={finalized.owner_remainder} /></td><td colSpan={4} /></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>
            ) : allocations.isLoading ? null : (
              <AllocationEditor key={draft?.id ?? 'new'} bill={b} draft={draft} canEdit={canManage} canFinalize={can('allocations.finalize', propertyId)} />
            ))}

            <Card className="p-5"><Attachments propertyId={propertyId} entityType="bill" entityId={b.id} category="bill" canEdit label="Bill documents" /></Card>

            <BillFormDialog open={dialog === 'edit'} onOpenChange={(o) => setDialog(o ? 'edit' : null)} bill={b} />
            <ConfirmDialog open={dialog === 'void'} onOpenChange={(o) => setDialog(o ? 'void' : null)} title="Void this bill?" destructive requireReason
              description="Voided bills are excluded from reports and cannot be allocated. Any draft allocation is discarded." confirmLabel="Void bill"
              onConfirm={(reason) => voidBill.mutateAsync(reason)} />
            <ConfirmDialog open={dialog === 'unpaid'} onOpenChange={(o) => setDialog(o ? 'unpaid' : null)} title="Mark provider payment as unpaid?" confirmLabel="Mark unpaid"
              onConfirm={() => setProvider.mutateAsync({ provider_payment_status: 'unpaid', provider_paid_date: null, provider_paid_method: null })} />
            <FormDialog open={dialog === 'paid'} onOpenChange={(o) => setDialog(o ? 'paid' : null)} title="Paid to provider" description="Record that the house has paid this bill to the utility provider."
              fields={[{ name: 'provider_paid_date', label: 'Payment date', type: 'date' }, { name: 'provider_paid_method', label: 'Method', type: 'select', options: paymentMethods.map((m) => ({ value: m.code, label: m.name })) }]}
              schema={paidSchema} defaultValues={{ provider_paid_date: todayISO(), provider_paid_method: 'duitnow' }}
              onSubmit={(v) => setProvider.mutateAsync({ provider_payment_status: 'paid', ...v })} />
            {adjust && <AdjustmentDialog open onOpenChange={(o) => !o && setAdjust(null)} occupantId={adjust.occupantId} lineId={adjust.lineId} />}
          </div>
        )
      }}
    </QueryBoundary>
  )
}
