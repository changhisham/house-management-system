/**
 * Record a reimbursement (money transfer between housemates) and decide which
 * outstanding items it pays off. The database re-validates everything: it
 * rejects overpayment, over-allocation and duplicate submissions.
 */
import { useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Money } from '@/components/common/display'
import { useHousehold } from '@/hooks/useHousehold'
import { newIdempotencyKey } from '@/hooks/useData'
import { formatDate, todayISO } from '@/lib/dates'
import { fromCents, isValidMoneyInput, parseMoneyInput, toCents } from '@/lib/money'
import { cn } from '@/lib/utils'
import { PAYMENT_METHODS, sourceLabel, useFinanceRpc, useObligations } from './api'
import { Field, MemberSelect, MoneyInput, OptionSelect } from './forms'

export interface TransferPreset {
  from?: string
  to?: string
  amountCents?: number
  obligationId?: string
}

export function TransferDialog({ open, onOpenChange, preset }: { open: boolean; onOpenChange: (o: boolean) => void; preset?: TransferPreset }) {
  const { householdId, allMembers, me, memberName, isOwner } = useHousehold()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [amount, setAmount] = useState('')
  const [on, setOn] = useState(todayISO())
  const [method, setMethod] = useState('bank_transfer')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [mode, setMode] = useState<'auto' | 'choose'>('auto')
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [key, setKey] = useState(newIdempotencyKey)
  const [submitted, setSubmitted] = useState(false)

  const obligations = useObligations({ openOnly: true })
  const record = useFinanceRpc('record_transfer', 'Repayment recorded. Balances are up to date.')

  // Reset when (re)opened. A fresh idempotency key per dialog session means a
  // double-tap re-sends the same key and the database records it only once.
  useEffect(() => {
    if (!open) return
    setFrom(preset?.from ?? me?.id ?? '')
    setTo(preset?.to ?? '')
    setAmount(preset?.amountCents ? fromCents(preset.amountCents) : '')
    setOn(todayISO())
    setMethod('bank_transfer')
    setReference('')
    setNote('')
    setMode(preset?.obligationId ? 'choose' : 'auto')
    setChosen(preset?.obligationId && preset.amountCents ? { [preset.obligationId]: fromCents(preset.amountCents) } : {})
    setKey(newIdempotencyKey())
    setSubmitted(false)
  }, [open, preset, me?.id])

  const items = useMemo(
    () => (obligations.data ?? []).filter((o) => o.debtor_member_id === from && o.creditor_member_id === to),
    [obligations.data, from, to],
  )
  const owed = items.reduce((a, o) => a + toCents(o.outstanding), 0)
  const amountCents = isValidMoneyInput(amount) ? parseMoneyInput(amount) : null
  const chosenTotal = Object.entries(chosen).reduce((a, [, v]) => a + (isValidMoneyInput(v) ? parseMoneyInput(v) : 0), 0)

  const errors: Record<string, string> = {}
  if (!from) errors.from = 'Choose who paid'
  if (!to) errors.to = 'Choose who received the money'
  if (from && to && from === to) errors.to = 'Choose two different people'
  if (!amountCents || amountCents <= 0) errors.amount = 'Enter an amount, e.g. 50.00'
  else if (from && to && amountCents > owed) errors.amount = owed === 0 ? `${memberName(from)} doesn’t owe ${memberName(to)} anything right now.` : `That’s more than the ${fromCents(owed)} outstanding — overpayments aren’t allowed.`
  if (mode === 'choose' && amountCents && chosenTotal !== amountCents) errors.alloc = `Allocations add up to RM ${fromCents(chosenTotal)}; they must equal RM ${fromCents(amountCents)}.`
  if (mode === 'choose') {
    for (const o of items) {
      const v = chosen[o.id]
      if (v && (!isValidMoneyInput(v) || parseMoneyInput(v) > toCents(o.outstanding))) errors.alloc = `“${o.description}” has only RM ${o.outstanding} outstanding.`
    }
  }
  if (me && !isOwner && from && to && me.id !== from && me.id !== to) errors.from = 'You can record repayments you sent or received.'
  const invalid = Object.keys(errors).length > 0

  const submit = async () => {
    setSubmitted(true)
    if (invalid) return
    const allocations =
      mode === 'choose'
        ? Object.entries(chosen)
            .filter(([, v]) => isValidMoneyInput(v) && parseMoneyInput(v) > 0)
            .map(([obligation_id, v]) => ({ obligation_id, amount: fromCents(parseMoneyInput(v)) }))
        : null
    await record.mutateAsync({
      p_household: householdId, p_from: from, p_to: to, p_amount: fromCents(amountCents!), p_transferred_on: on,
      p_method: method, p_reference: reference || null, p_note: note || null, p_allocations: allocations, p_idempotency_key: key,
    })
    onOpenChange(false)
  }

  const show = (k: string) => (submitted ? errors[k] : undefined)
  const people = allMembers.filter((m) => m.status === 'active' || m.id === from || m.id === to)

  return (
    <Dialog open={open} onOpenChange={(o) => !record.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Record a repayment</DialogTitle>
          <DialogDescription>Money one housemate sent another to pay back what they owed. It’s never counted as house spending.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="From (who paid)" error={show('from')}>
            <MemberSelect members={people} value={from} onChange={(v) => { setFrom(v); setChosen({}) }} />
          </Field>
          <Field label="To (who received)" error={show('to')}>
            <MemberSelect members={people} value={to} onChange={(v) => { setTo(v); setChosen({}) }} />
          </Field>
          <Field label="Amount" error={show('amount') ?? (from && to && amountCents && amountCents > owed ? errors.amount : undefined)} hint={from && to ? <>Outstanding: <Money cents={owed} /> {owed > 0 && <button type="button" className="ml-1 text-primary hover:underline" onClick={() => setAmount(fromCents(owed))}>Pay all</button>}</> : undefined}>
            <MoneyInput value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Date">
            <Input type="date" value={on} max={todayISO()} onChange={(e) => setOn(e.target.value)} />
          </Field>
          <Field label="Method">
            <OptionSelect options={PAYMENT_METHODS} value={method} onChange={setMethod} />
          </Field>
          <Field label="Reference (optional)">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Bank ref / note" maxLength={120} />
          </Field>
          <Field label="Note (optional)" className="sm:col-span-2">
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </Field>
        </div>

        {from && to && items.length > 0 && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 text-sm">
              {(['auto', 'choose'] as const).map((m) => (
                <button key={m} type="button" onClick={() => setMode(m)} className={cn('rounded-md px-2 py-1.5 font-medium', mode === m ? 'bg-card shadow-[0_0_0_1px_var(--border)]' : 'text-muted-foreground')}>
                  {m === 'auto' ? 'Oldest first' : 'Choose items'}
                </button>
              ))}
            </div>
            <ul className="max-h-56 divide-y overflow-y-auto rounded-xl border text-sm">
              {items.map((o) => (
                <li key={o.id} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{o.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {sourceLabel[o.source_type]}, due {formatDate(o.due_date)}, <Money value={o.outstanding} /> left
                    </p>
                  </div>
                  {mode === 'choose' && (
                    <MoneyInput className="h-8 w-28 text-right" value={chosen[o.id] ?? ''} onChange={(e) => setChosen({ ...chosen, [o.id]: e.target.value })} aria-label={`Amount for ${o.description}`} />
                  )}
                </li>
              ))}
            </ul>
            {mode === 'auto' ? (
              <p className="text-xs text-muted-foreground">The payment settles the oldest items first.</p>
            ) : (
              show('alloc') && <p className="text-xs text-destructive">{errors.alloc}</p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={record.isPending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={record.isPending || (submitted && invalid)}>
            {record.isPending && <Loader2 className="animate-spin" />} Record repayment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
