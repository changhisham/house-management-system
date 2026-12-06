import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { Ban, CheckCircle2, Loader2, Pencil, Repeat } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Attachments } from '@/components/common/Attachments'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { KeyValue, MemberAvatar, Money, StatusBadge } from '@/components/common/display'
import { ErrorState, PageLoading } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDate, formatDateTime, formatPeriod, todayISO } from '@/lib/dates'
import { toCents } from '@/lib/money'
import type { Obligation } from '@/lib/types'
import { BILL_PAYMENT_METHODS, methodLabel, useBill, useBillSplits, useFinanceRpc, useObligations } from '@/features/finance/api'
import { Field, MemberSelect, OptionSelect, VoidDialog } from '@/features/finance/forms'
import { ObligationList } from '@/features/finance/ObligationList'
import { TransferDialog, type TransferPreset } from '@/features/finance/TransferDialog'
import { BillForm } from './BillForm'
import { RecurringBillForm } from './Recurring'
import { dueLabel } from './BillsPage'

export default function BillDetailPage() {
  const { id = '' } = useParams()
  const bill = useBill(id)
  const splits = useBillSplits(id)
  const obligations = useObligations({ sourceType: 'bill', sourceId: id })
  const { householdId, members, member, memberName, me } = useHousehold()
  const online = useOnline()
  const [edit, setEdit] = useState(false)
  const [voiding, setVoiding] = useState(false)
  const [paying, setPaying] = useState(false)
  const [repeating, setRepeating] = useState(false)
  const [repay, setRepay] = useState<TransferPreset | undefined>()
  const voidBill = useFinanceRpc('void_bill', 'Bill voided')

  if (bill.isLoading) return <PageLoading />
  if (bill.error || !bill.data) return <ErrorState error={bill.error ?? 'Bill not found'} onRetry={() => bill.refetch()} />
  const b = bill.data

  const onPay = (o: Obligation) => setRepay({ from: o.debtor_member_id, to: o.creditor_member_id, amountCents: toCents(o.outstanding), obligationId: o.id })

  return (
    <>
      <PageHeader
        back={{ to: '/bills', label: 'Bills' }}
        title={b.title}
        badge={<StatusBadge status={b.status} />}
        description={<>{b.category_name}{b.provider ? ` · ${b.provider}` : ''} {dueLabel(b) && <> · {dueLabel(b)}</>}</>}
        actions={
          b.status !== 'void' && (
            <>
              {b.status === 'unpaid' && (
                <Button onClick={() => setPaying(true)} disabled={!online}>
                  <CheckCircle2 /> Mark as paid
                </Button>
              )}
              <Button variant="outline" onClick={() => setEdit(true)} disabled={!online || splits.isLoading}>
                <Pencil /> Edit
              </Button>
              <Button variant="outline" onClick={() => setRepeating(true)} disabled={!online || splits.isLoading}>
                <Repeat /> Repeat monthly
              </Button>
              <Button variant="outline" onClick={() => setVoiding(true)} disabled={!online}>
                <Ban /> Void
              </Button>
            </>
          )
        }
      />

      {b.status === 'void' && (
        <div className="mb-5 rounded-xl border border-border bg-muted/40 p-3 text-sm">
          Voided on {formatDateTime(b.voided_at)} — “{b.void_reason}”. Any shares owed for it were cancelled; money already repaid became credit under Balances.
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card className="gap-0 p-5">
            <div className="mb-5 flex items-end justify-between">
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Amount</p>
                <Money value={b.amount} className="text-3xl font-semibold tracking-tight" />
              </div>
              {b.status === 'paid' && (
                <div className="text-right">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Still owed to {memberName(b.paid_by_member_id)}</p>
                  <Money value={b.outstanding_to_payer} className="text-lg font-semibold" muted />
                </div>
              )}
            </div>
            <KeyValue
              items={[
                ['Billing period', b.billing_start && b.billing_end ? formatPeriod(b.billing_start, b.billing_end) : '—'],
                ['Due date', formatDate(b.due_date)],
                ['Paid by', b.paid_by_member_id ? memberName(b.paid_by_member_id) : 'Not paid yet'],
                ['Paid on', formatDate(b.paid_on)],
                ['Method', methodLabel(b.payment_method)],
                ['Reference', b.payment_reference ?? '—'],
                ['Split', b.split_method === 'percentage' ? 'By percentage' : b.split_method === 'custom' ? 'Custom amounts' : 'Equally'],
                ['Added', `${formatDateTime(b.created_at)}`],
              ]}
            />
            {b.notes && <p className="mt-4 whitespace-pre-wrap rounded-lg bg-muted/40 p-3 text-sm">{b.notes}</p>}
          </Card>

          <Section title="Shares" description="How the bill is divided between housemates.">
            <ul className="divide-y rounded-xl border">
              {(splits.data ?? [])
                .slice()
                .sort((x, y) => (member(x.member_id)?.sort_order ?? 0) - (member(y.member_id)?.sort_order ?? 0))
                .map((s) => (
                  <li key={s.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                    <MemberAvatar name={memberName(s.member_id)} color={member(s.member_id)?.color} size="sm" />
                    <span className="flex-1">
                      {memberName(s.member_id)}
                      {s.member_id === b.paid_by_member_id && <span className="ml-1.5 text-xs text-muted-foreground">(paid the provider — covered)</span>}
                    </span>
                    {s.percent_bp !== null && <span className="text-xs text-muted-foreground">{(s.percent_bp / 100).toFixed(2)}%</span>}
                    <Money value={s.share_amount} className="font-medium" />
                  </li>
                ))}
            </ul>
          </Section>

          <Section title="Who owes whom" description={b.status === 'unpaid' ? 'Shares become debts once someone pays the provider.' : 'Repayments update these instantly.'}>
            <ObligationList obligations={obligations.data} isLoading={obligations.isLoading} emptyText={b.status === 'unpaid' ? 'Nothing owed until the bill is paid.' : 'No one owes anything for this bill.'} onPay={b.status === 'paid' ? onPay : undefined} />
          </Section>
        </div>
        <Card className="h-fit gap-0 p-4">
          <Attachments householdId={householdId} entityType="bill" entityId={b.id} category="utility_bill" canEdit={b.status !== 'void' && online} label="Bill & receipt" />
        </Card>
      </div>

      <BillForm open={edit} onOpenChange={setEdit} bill={b} splits={splits.data} />
      <RecurringBillForm
        open={repeating}
        onOpenChange={setRepeating}
        prefill={{
          category_id: b.category_id,
          // "TNB November 2026" -> "TNB"
          title: b.title.replace(/\s+(January|February|March|April|May|June|July|August|September|October|November|December)(\s+\d{4})?$/i, '').trim(),
          provider: b.provider,
          amount: String(b.amount),
          split_method: b.split_method,
          split: splits.data,
        }}
      />
      <MarkPaidDialog open={paying} onOpenChange={setPaying} billId={b.id} members={members} defaultPayer={me?.id ?? ''} />
      <VoidDialog
        open={voiding}
        onOpenChange={setVoiding}
        what="bill"
        consequence={b.status === 'paid' ? 'Everyone’s share of this bill will be cancelled. Repayments already made will become credit you can apply elsewhere.' : 'It will no longer appear as upcoming.'}
        onConfirm={(reason) => voidBill.mutateAsync({ p_bill: b.id, p_reason: reason })}
      />
      <TransferDialog open={Boolean(repay)} onOpenChange={(o) => !o && setRepay(undefined)} preset={repay} />
    </>
  )
}

function MarkPaidDialog({ open, onOpenChange, billId, members, defaultPayer }: { open: boolean; onOpenChange: (o: boolean) => void; billId: string; members: ReturnType<typeof useHousehold>['members']; defaultPayer: string }) {
  const [payer, setPayer] = useState(defaultPayer)
  const [on, setOn] = useState(todayISO())
  const [method, setMethod] = useState('bank_transfer')
  const [ref, setRef] = useState('')
  const pay = useFinanceRpc('mark_bill_paid', 'Bill marked as paid — shares are now owed to the payer')
  const submit = async () => {
    await pay.mutateAsync({ p_bill: billId, p_paid_by: payer, p_paid_on: on, p_method: method, p_reference: ref || null })
    onOpenChange(false)
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !pay.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mark bill as paid</DialogTitle>
          <DialogDescription>Who paid the provider? Everyone else will owe them their share. After this, the amount and split are final.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Paid by">
            <MemberSelect members={members} value={payer} onChange={setPayer} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Paid on">
              <Input type="date" value={on} max={todayISO()} onChange={(e) => setOn(e.target.value)} />
            </Field>
            <Field label="Method">
              <OptionSelect options={BILL_PAYMENT_METHODS} value={method} onChange={setMethod} />
            </Field>
          </div>
          <Field label="Reference (optional)">
            <Input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={120} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pay.isPending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pay.isPending || !payer || !on}>
            {pay.isPending && <Loader2 className="animate-spin" />} Mark as paid
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
