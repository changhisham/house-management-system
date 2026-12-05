import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useHousehold } from '@/hooks/useHousehold'
import { todayISO } from '@/lib/dates'
import { fromCents, isValidMoneyInput, parseMoneyInput } from '@/lib/money'
import { useFinanceRpc } from '@/features/finance/api'
import { Field, MemberSelect, MoneyInput } from '@/features/finance/forms'

/** A manual correction: "X owes Y RM n, because …". Reversible, never deletes history. */
export function AdjustmentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { householdId, members } = useHousehold()
  const [debtor, setDebtor] = useState('')
  const [creditor, setCreditor] = useState('')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [on, setOn] = useState(todayISO())
  const [submitted, setSubmitted] = useState(false)
  const record = useFinanceRpc('record_adjustment', 'Adjustment recorded')

  useEffect(() => {
    if (open) {
      setDebtor('')
      setCreditor('')
      setAmount('')
      setReason('')
      setOn(todayISO())
      setSubmitted(false)
    }
  }, [open])

  const errors: Record<string, string> = {}
  if (!debtor) errors.debtor = 'Who owes?'
  if (!creditor) errors.creditor = 'Who is owed?'
  if (debtor && debtor === creditor) errors.creditor = 'Choose two different people'
  if (!isValidMoneyInput(amount) || parseMoneyInput(amount) <= 0) errors.amount = 'Enter an amount'
  if (reason.trim().length < 3) errors.reason = 'Explain why (at least 3 characters)'
  const e = (k: string) => (submitted ? errors[k] : undefined)

  const submit = async () => {
    setSubmitted(true)
    if (Object.keys(errors).length) return
    await record.mutateAsync({ p_household: householdId, p_debtor: debtor, p_creditor: creditor, p_amount: fromCents(parseMoneyInput(amount)), p_reason: reason.trim(), p_adjusted_on: on })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !record.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Balance adjustment</DialogTitle>
          <DialogDescription>Correct a balance with a reason, e.g. cash paid outside the app or a small item you forgot to split. Everyone sees it in history.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Who owes" error={e('debtor')}>
            <MemberSelect members={members} value={debtor} onChange={setDebtor} />
          </Field>
          <Field label="Who is owed" error={e('creditor')}>
            <MemberSelect members={members} value={creditor} onChange={setCreditor} />
          </Field>
          <Field label="Amount" error={e('amount')}>
            <MoneyInput value={amount} onChange={(ev) => setAmount(ev.target.value)} />
          </Field>
          <Field label="Date">
            <Input type="date" value={on} onChange={(ev) => setOn(ev.target.value)} />
          </Field>
          <Field label="Reason" error={e('reason')} className="sm:col-span-2">
            <Textarea rows={2} value={reason} onChange={(ev) => setReason(ev.target.value)} maxLength={500} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={record.isPending}>Cancel</Button>
          <Button onClick={submit} disabled={record.isPending}>{record.isPending && <Loader2 className="animate-spin" />} Record adjustment</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
