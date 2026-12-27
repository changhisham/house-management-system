import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Ban, Loader2, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { Attachments } from '@/components/common/Attachments'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { KeyValue, MemberAvatar, Money, StatusBadge } from '@/components/common/display'
import { ErrorState, PageLoading } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDate, formatDateTime } from '@/lib/dates'
import { toCents } from '@/lib/money'
import type { Obligation } from '@/lib/types'
import { useExpense, useExpenseSplits, useFinanceRpc, useObligations } from '@/features/finance/api'
import { VoidDialog } from '@/features/finance/forms'
import { ObligationList } from '@/features/finance/ObligationList'
import { TransferDialog, type TransferPreset } from '@/features/finance/TransferDialog'

export default function ExpenseDetailPage() {
  const { id = '' } = useParams()
  const expense = useExpense(id)
  const splits = useExpenseSplits(id)
  const obligations = useObligations({ sourceType: 'expense', sourceId: id })
  const { householdId, member, memberName } = useHousehold()
  const online = useOnline()
  const [voiding, setVoiding] = useState(false)
  const [repay, setRepay] = useState<TransferPreset | undefined>()
  const [notes, setNotes] = useState('')
  const voidExpense = useFinanceRpc('void_expense', 'Expense voided')
  const saveNotes = useFinanceRpc('update_expense_notes', 'Notes saved')

  useEffect(() => setNotes(expense.data?.notes ?? ''), [expense.data?.notes])

  if (expense.isLoading) return <PageLoading />
  if (expense.error || !expense.data) return <ErrorState error={expense.error ?? 'Expense not found'} onRetry={() => expense.refetch()} />
  const e = expense.data
  const onPay = (o: Obligation) => setRepay({ from: o.debtor_member_id, to: o.creditor_member_id, amountCents: toCents(o.outstanding), obligationId: o.id })

  return (
    <>
      <PageHeader
        back={{ to: '/expenses', label: 'Shared expenses' }}
        title={e.description}
        badge={<StatusBadge status={e.status === 'void' ? 'void' : toCents(e.outstanding_to_payer) === 0 ? 'settled' : 'open'} label={e.status !== 'void' && toCents(e.outstanding_to_payer) > 0 ? 'Owing' : undefined} />}
        description={`${e.category_name}${e.merchant ? ` · ${e.merchant}` : ''} · ${formatDate(e.spent_on)}`}
        actions={e.status !== 'void' && <Button variant="outline" onClick={() => setVoiding(true)} disabled={!online}><Ban /> Void</Button>}
      />
      {e.status === 'void' && (
        <div className="mb-5 rounded-xl border bg-muted/40 p-3 text-sm">
          Voided on {formatDateTime(e.voided_at)} — “{e.void_reason}”. Shares were cancelled; money already repaid became credit under Balances.
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card className="gap-0 p-5">
            <div className="mb-5 flex items-end justify-between">
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Amount</p>
                <Money value={e.amount} className="text-3xl font-semibold tracking-tight" />
              </div>
              <div className="text-right">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Still owed to {memberName(e.paid_by_member_id)}</p>
                <Money value={e.outstanding_to_payer} className="text-lg font-semibold" muted />
              </div>
            </div>
            <KeyValue
              items={[
                ['Paid by', memberName(e.paid_by_member_id)],
                ['Date', formatDate(e.spent_on)],
                ['Split', e.split_method === 'percentage' ? 'By percentage' : e.split_method === 'custom' ? 'Custom amounts' : 'Equally'],
                ['Added', formatDateTime(e.created_at)],
              ]}
            />
          </Card>
          <Section title="Shares">
            <ul className="divide-y rounded-xl border">
              {(splits.data ?? [])
                .slice()
                .sort((x, y) => (member(x.member_id)?.sort_order ?? 0) - (member(y.member_id)?.sort_order ?? 0))
                .map((s) => (
                  <li key={s.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                    <MemberAvatar name={memberName(s.member_id)} color={member(s.member_id)?.color} size="sm" />
                    <span className="flex-1">
                      {memberName(s.member_id)}
                      {s.member_id === e.paid_by_member_id && <span className="ml-1.5 text-xs text-muted-foreground">(paid — covered)</span>}
                    </span>
                    {s.percent_bp !== null && <span className="text-xs text-muted-foreground">{(s.percent_bp / 100).toFixed(2)}%</span>}
                    <Money value={s.share_amount} className="font-medium" />
                  </li>
                ))}
            </ul>
          </Section>
          <Section title="Who owes whom">
            <ObligationList obligations={obligations.data} isLoading={obligations.isLoading} emptyText="No one owes anything for this expense." onPay={e.status === 'recorded' ? onPay : undefined} />
          </Section>
        </div>
        <div className="space-y-5">
          <Card className="gap-0 p-4">
            <Attachments householdId={householdId} entityType="expense" entityId={e.id} category="receipt" canEdit={e.status !== 'void' && online} label="Receipts" />
          </Card>
          <Card className="gap-3 p-4">
            <h3 className="text-sm font-semibold">Notes</h3>
            <Textarea rows={3} value={notes} onChange={(ev) => setNotes(ev.target.value)} maxLength={1000} placeholder="Anything housemates should know" />
            <Button size="sm" variant="outline" className="self-end" disabled={!online || saveNotes.isPending || notes === (e.notes ?? '')} onClick={() => saveNotes.mutate({ p_expense: e.id, p_notes: notes })}>
              {saveNotes.isPending ? <Loader2 className="animate-spin" /> : <Save />} Save notes
            </Button>
          </Card>
        </div>
      </div>
      <VoidDialog
        open={voiding}
        onOpenChange={setVoiding}
        what="expense"
        consequence="Everyone’s share will be cancelled. Repayments already made for it become credit you can apply elsewhere."
        onConfirm={(reason) => voidExpense.mutateAsync({ p_expense: e.id, p_reason: reason })}
      />
      <TransferDialog open={Boolean(repay)} onOpenChange={(o) => !o && setRepay(undefined)} preset={repay} />
    </>
  )
}
