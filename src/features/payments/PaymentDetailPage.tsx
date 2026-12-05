import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Printer, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Attachments } from '@/components/common/Attachments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { KeyValue, Money, StatusBadge } from '@/components/common/display'
import { PageHeader } from '@/components/common/PageHeader'
import { QueryBoundary } from '@/components/common/states'
import { LogoMark } from '@/components/layout/Logo'
import { useAuth } from '@/hooks/useAuth'
import { rpc, useMut, useRow, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { formatDate, formatDateTime } from '@/lib/dates'
import { supabase } from '@/lib/supabase'
import type { PaymentSummary } from '@/lib/types'
import { FINANCE_KEYS } from './dialogs'

interface AllocRow {
  id: string
  amount: string | number
  allocation_line_id: string | null
  adjustment_id: string | null
  bill_allocation_lines: { bill_allocations: { bills: { id: string; title: string } } } | null
  financial_adjustments: { description: string | null; reason: string } | null
}

export default function PaymentDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { can } = useAuth()
  const { property } = useProperty()
  const [reverse, setReverse] = useState(false)
  const payment = useRow<PaymentSummary>(['payments', id], () => supabase.from('v_payment_summary').select('*').eq('id', id!).single())
  const allocs = useRows<AllocRow>(['payments', id, 'allocations'], () =>
    supabase.from('payment_allocations').select('id, amount, allocation_line_id, adjustment_id, bill_allocation_lines(bill_allocations(bills(id,title))), financial_adjustments(description, reason)').eq('payment_id', id!))
  const reversal = useRows<{ id: string; receipt_number: string; reason: string; paid_at: string }>(['payments', id, 'reversal'], () =>
    supabase.from('payments').select('id, receipt_number, reason, paid_at').eq('reverses_payment_id', id!))
  const doReverse = useMut((reason: string) => rpc<string>('reverse_payment', { p_payment_id: id, p_reason: reason }), { invalidate: FINANCE_KEYS, success: 'Payment reversed' })

  return (
    <QueryBoundary query={payment}>
      {(p) => (
        <div className="space-y-6">
          <PageHeader title={p.receipt_number} back={{ to: '/payments', label: 'Payments' }} badge={<StatusBadge status={p.is_reversed ? 'reversed' : p.kind} />}
            actions={<>
              <Button size="sm" variant="outline" onClick={() => window.print()}><Printer /> Print receipt</Button>
              {p.kind === 'payment' && !p.is_reversed && can('payments.reverse', p.property_id) && <Button size="sm" variant="destructive" onClick={() => setReverse(true)}><Undo2 /> Reverse</Button>}
            </>} />

          <Card className="mx-auto max-w-2xl gap-5 p-6 print:border-0 print:shadow-none" id="receipt">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3"><LogoMark /><div><p className="font-semibold">{property?.name}</p><p className="text-xs text-muted-foreground">{[property?.address_line1, property?.city].filter(Boolean).join(', ')}</p></div></div>
              <div className="text-right"><p className="text-xs uppercase tracking-wide text-muted-foreground">{p.kind === 'payment' ? 'Official receipt' : p.kind === 'refund' ? 'Refund voucher' : 'Reversal'}</p><p className="font-mono text-sm">{p.receipt_number}</p></div>
            </div>
            <div className="rounded-xl bg-muted/50 p-4 text-center">
              <p className="text-xs text-muted-foreground">{p.kind === 'payment' ? 'Received from' : p.kind === 'refund' ? 'Refunded to' : 'Reversed for'} {p.occupant_name}</p>
              <Money value={p.amount} className="text-3xl font-semibold" />
            </div>
            <KeyValue items={[
              ['Date', formatDate(p.paid_at)], ['Method', p.payment_method_name], ['Reference', p.reference], ['Recorded', formatDateTime(p.created_at)],
              ...(p.reason ? [['Reason', p.reason] as [string, string]] : []), ...(p.notes ? [['Notes', p.notes] as [string, string]] : []),
            ]} />
            {(allocs.data?.length ?? 0) > 0 && (
              <div>
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Applied to</p>
                <ul className="divide-y rounded-lg border text-sm">
                  {allocs.data!.map((a) => {
                    const bill = a.bill_allocation_lines?.bill_allocations.bills
                    return (
                      <li key={a.id} className="flex justify-between gap-3 px-3 py-2">
                        {bill ? <Link to={`/bills/${bill.id}`} className="hover:underline">{bill.title}</Link> : <span>{a.financial_adjustments?.description ?? a.financial_adjustments?.reason ?? 'Charge'}</span>}
                        <Money value={a.amount} />
                      </li>
                    )
                  })}
                  {Number(p.credit_total) > 0 && <li className="flex justify-between px-3 py-2 text-primary"><span>Held as credit</span><Money value={p.credit_total} /></li>}
                </ul>
              </div>
            )}
            {reversal.data?.[0] && (
              <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
                Reversed on {formatDate(reversal.data[0].paid_at)} by <Link to={`/payments/${reversal.data[0].id}`} className="font-medium underline">{reversal.data[0].receipt_number}</Link>: {reversal.data[0].reason}
              </p>
            )}
            {p.reverses_payment_id && <p className="text-sm">This entry reverses <Link to={`/payments/${p.reverses_payment_id}`} className="font-medium underline">the original payment</Link>.</p>}
            <p className="text-center text-[11px] text-muted-foreground">Computer-generated record · HomeBase</p>
          </Card>

          <Card className="mx-auto max-w-2xl p-5 print:hidden"><Attachments propertyId={p.property_id} entityType="payment" entityId={p.id} category="receipt" canEdit label="Proof of payment" /></Card>

          <ConfirmDialog open={reverse} onOpenChange={setReverse} title="Reverse this payment?" destructive requireReason confirmLabel="Reverse payment"
            description="A negative reversal entry will be recorded and the amounts it paid become outstanding again. The original payment is kept for the audit trail."
            onConfirm={(reason) => doReverse.mutateAsync(reason)} />
        </div>
      )}
    </QueryBoundary>
  )
}
