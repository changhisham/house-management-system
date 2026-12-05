import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { Loader2, Wand2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Money } from '@/components/common/display'
import { FormDialog, type FieldDef } from '@/components/common/FormDialog'
import { EmptyState, LoadingState } from '@/components/common/states'
import { rpc, useLookups, useMut, useRows } from '@/hooks/useData'
import { formatDate, todayISO } from '@/lib/dates'
import { autoAllocate, validatePaymentAllocations, type Receivable as Recv } from '@/lib/finance/paymentAllocation'
import { formatMoney, fromCents, isValidMoneyInput, parseMoneyInput, toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { Receivable } from '@/lib/types'
import { zMoney, zOptDate, zOptText, zText } from '@/lib/validation'
import { cn } from '@/lib/utils'

export const FINANCE_KEYS = [['payments'], ['receivables'], ['balances'], ['bills'], ['credit'], ['adjustments'], ['reports'], ['audit']]

export function useOpenReceivables(occupantId: string | null | undefined) {
  return useRows<Receivable>(['receivables', occupantId, 'open'], () =>
    supabase.from('v_receivables').select('*').eq('occupant_id', occupantId!).gt('outstanding', 0).order('due_date'), Boolean(occupantId))
}

export function useCredit(occupantId: string | null | undefined) {
  return useRows<{ credit_balance: string | number }>(['credit', occupantId], () =>
    supabase.from('v_occupant_balances').select('credit_balance').eq('occupant_id', occupantId!), Boolean(occupantId))
}

function toRecv(r: Receivable): Recv {
  return { id: r.receivable_id, kind: r.kind, dueDate: r.due_date, description: r.description, outstandingCents: toCents(r.outstanding) }
}

/** Per-receivable amount inputs shared by payment and credit dialogs. */
function AllocationEditor({ receivables, amounts, setAmounts }: { receivables: Receivable[]; amounts: Record<string, string>; setAmounts: (a: Record<string, string>) => void }) {
  if (!receivables.length) return <EmptyState title="No outstanding balances" description="Any amount received will be held as occupant credit." className="py-6" />
  return (
    <ul className="max-h-64 divide-y overflow-y-auto rounded-lg border">
      {receivables.map((r) => {
        const v = amounts[r.receivable_id] ?? ''
        const invalid = v !== '' && (!isValidMoneyInput(v) || parseMoneyInput(v) > toCents(r.outstanding))
        return (
          <li key={r.receivable_id} className="flex items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{r.description}</p>
              <p className="text-xs text-muted-foreground">Due {formatDate(r.due_date)} · outstanding <Money value={r.outstanding} /></p>
            </div>
            <div className="relative w-28">
              <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">RM</span>
              <Input value={v} inputMode="decimal" placeholder="0.00" aria-invalid={invalid} className={cn('h-8 pl-8 text-right tabular', invalid && 'border-destructive')}
                onChange={(e) => setAmounts({ ...amounts, [r.receivable_id]: e.target.value })} aria-label={`Amount for ${r.description}`} />
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function parseAllocations(receivables: Receivable[], amounts: Record<string, string>) {
  return receivables
    .map((r) => {
      const raw = amounts[r.receivable_id]
      const cents = raw && isValidMoneyInput(raw) ? parseMoneyInput(raw) : 0
      return { r, cents }
    })
    .filter((x) => x.cents > 0)
}

export function RecordPaymentDialog({ open, onOpenChange, occupantId: initialOccupant }: { open: boolean; onOpenChange: (o: boolean) => void; occupantId?: string | null }) {
  const { occupants, paymentMethods } = useLookups()
  const navigate = useNavigate()
  const [occupantId, setOccupantId] = useState(initialOccupant ?? '')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('bank_transfer')
  const [paidAt, setPaidAt] = useState(todayISO())
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [toCredit, setToCredit] = useState(false)
  const [idemKey, setIdemKey] = useState(() => crypto.randomUUID())
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (open) {
      setOccupantId(initialOccupant ?? '')
      setAmount('')
      setReference('')
      setNotes('')
      setAmounts({})
      setToCredit(false)
      setPaidAt(todayISO())
      setTouched(false)
      setIdemKey(crypto.randomUUID()) // one key per dialog session → double-submits are no-ops
    }
  }, [open, initialOccupant])

  const recv = useOpenReceivables(occupantId || null)
  const receivables = useMemo(() => recv.data ?? [], [recv.data])
  const amountValid = isValidMoneyInput(amount) && parseMoneyInput(amount) > 0
  const paymentCents = amountValid ? parseMoneyInput(amount) : 0
  const allocs = parseAllocations(receivables, amounts)
  const check = validatePaymentAllocations(
    paymentCents,
    allocs.map((a) => ({ receivableId: a.r.receivable_id, kind: a.r.kind, amountCents: a.cents })),
    receivables.map(toRecv),
    toCredit,
  )
  const errors = [!occupantId && 'Select an occupant.', !amountValid && 'Enter a valid amount.', !paidAt && 'Choose the payment date.', paidAt > todayISO() && 'Payment date cannot be in the future.', ...(amountValid ? check.errors : [])].filter(Boolean) as string[]

  const auto = () => {
    if (!amountValid) return
    const res = autoAllocate(paymentCents, receivables.map(toRecv))
    setAmounts(Object.fromEntries(res.allocations.map((a) => [a.receivableId, fromCents(a.amountCents)])))
    setToCredit(res.excessCents > 0)
  }

  const save = useMut(
    () =>
      rpc<string>('record_payment', {
        p_occupant_id: occupantId,
        p_amount: fromCents(paymentCents),
        p_payment_method: method,
        p_paid_at: paidAt,
        p_allocations: allocs.map((a) => (a.r.kind === 'bill_line' ? { allocation_line_id: a.r.allocation_line_id, amount: fromCents(a.cents) } : { adjustment_id: a.r.adjustment_id, amount: fromCents(a.cents) })),
        p_excess_to_credit: toCredit,
        p_reference: reference || null,
        p_notes: notes || null,
        p_idempotency_key: idemKey,
      }),
    { invalidate: FINANCE_KEYS, success: 'Payment recorded', onSuccess: (id) => { onOpenChange(false); navigate(`/payments/${id}`) } },
  )

  return (
    <Dialog open={open} onOpenChange={(o) => !save.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>Payments are permanent. Mistakes are corrected with a reversal, never by editing.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Occupant</Label>
            <Select value={occupantId} onValueChange={(v) => { setOccupantId(v); setAmounts({}) }}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Select occupant…" /></SelectTrigger>
              <SelectContent>
                {occupants.filter((o) => o.status !== 'prospective').map((o) => (
                  <SelectItem key={o.id} value={o.id}>{o.full_name}{o.status === 'former' ? ' (former)' : ''}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-amount">Amount received</Label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">RM</span>
              <Input id="pay-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" className="pl-10 tabular" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-date">Date received</Label>
            <Input id="pay-date" type="date" value={paidAt} max={todayISO()} onChange={(e) => setPaidAt(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Method</Label>
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {paymentMethods.filter((m) => m.is_active).map((m) => <SelectItem key={m.code} value={m.code}>{m.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-ref">Reference</Label>
            <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Bank / DuitNow ref" maxLength={100} />
          </div>
        </div>

        {occupantId && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Apply to outstanding balances</Label>
              <Button type="button" size="xs" variant="outline" onClick={auto} disabled={!amountValid || !receivables.length}><Wand2 /> Auto (oldest first)</Button>
            </div>
            {recv.isLoading ? <LoadingState rows={2} /> : <AllocationEditor receivables={receivables} amounts={amounts} setAmounts={setAmounts} />}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm">
              <span>Allocated <strong className="tabular">{formatMoney(check.allocatedCents)}</strong> of {formatMoney(paymentCents)}</span>
              {check.excessCents > 0 && (
                <label className="flex items-center gap-2">
                  <Checkbox checked={toCredit} onCheckedChange={(c) => setToCredit(Boolean(c))} />
                  Hold {formatMoney(check.excessCents)} as occupant credit
                </label>
              )}
            </div>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="pay-notes">Notes</Label>
          <Textarea id="pay-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
        </div>
        {touched && errors.length > 0 && (
          <ul className="space-y-0.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive" role="alert">
            {errors.map((e) => <li key={e}>{e}</li>)}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>Cancel</Button>
          <Button disabled={save.isPending} onClick={() => { setTouched(true); if (!errors.length) save.mutate(undefined) }}>
            {save.isPending && <Loader2 className="animate-spin" />} Record {amountValid ? formatMoney(paymentCents) : 'payment'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ApplyCreditDialog({ open, onOpenChange, occupantId }: { open: boolean; onOpenChange: (o: boolean) => void; occupantId: string }) {
  const recv = useOpenReceivables(occupantId)
  const credit = useCredit(occupantId)
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [touched, setTouched] = useState(false)
  useEffect(() => { if (open) { setAmounts({}); setTouched(false) } }, [open])
  const receivables = recv.data ?? []
  const creditCents = toCents(credit.data?.[0]?.credit_balance ?? 0)
  const allocs = parseAllocations(receivables, amounts)
  const total = allocs.reduce((a, b) => a + b.cents, 0)
  const errors = [
    total === 0 && 'Enter an amount to apply.',
    total > creditCents && 'You cannot apply more than the available credit.',
    allocs.some((a) => a.cents > toCents(a.r.outstanding)) && 'An amount exceeds its outstanding balance.',
  ].filter(Boolean) as string[]

  const save = useMut(() => rpc('apply_credit', {
    p_occupant_id: occupantId,
    p_allocations: allocs.map((a) => (a.r.kind === 'bill_line' ? { allocation_line_id: a.r.allocation_line_id, amount: fromCents(a.cents) } : { adjustment_id: a.r.adjustment_id, amount: fromCents(a.cents) })),
    p_reason: 'Credit applied to balances',
  }), { invalidate: FINANCE_KEYS, success: 'Credit applied', onSuccess: () => onOpenChange(false) })

  const auto = () => {
    const res = autoAllocate(Math.max(1, Math.min(creditCents, receivables.reduce((a, r) => a + toCents(r.outstanding), 0))), receivables.map(toRecv))
    setAmounts(Object.fromEntries(res.allocations.map((a) => [a.receivableId, fromCents(a.amountCents)])))
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !save.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Apply credit</DialogTitle>
          <DialogDescription>Available credit: <strong>{formatMoney(creditCents)}</strong></DialogDescription>
        </DialogHeader>
        <div className="flex justify-end">
          <Button size="xs" variant="outline" onClick={auto} disabled={!creditCents || !receivables.length}><Wand2 /> Auto (oldest first)</Button>
        </div>
        {recv.isLoading ? <LoadingState rows={2} /> : <AllocationEditor receivables={receivables} amounts={amounts} setAmounts={setAmounts} />}
        {touched && errors.length > 0 && <p className="text-xs text-destructive">{errors[0]}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={save.isPending} onClick={() => { setTouched(true); if (!errors.length) save.mutate(undefined) }}>
            {save.isPending && <Loader2 className="animate-spin" />} Apply {formatMoney(total)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const refundSchema = z.object({
  amount: zMoney('Refund amount'),
  payment_method: z.string().min(1, 'Choose a method'),
  reference: zOptText(100),
  reason: zText('Reason', 500).refine((v) => v.length >= 3, 'Give a reason'),
})

export function RefundDialog({ open, onOpenChange, occupantId }: { open: boolean; onOpenChange: (o: boolean) => void; occupantId: string }) {
  const { paymentMethods } = useLookups()
  const credit = useCredit(occupantId)
  const creditCents = toCents(credit.data?.[0]?.credit_balance ?? 0)
  const [key, setKey] = useState(() => crypto.randomUUID())
  useEffect(() => { if (open) setKey(crypto.randomUUID()) }, [open])
  const save = useMut((v: z.infer<typeof refundSchema>) => {
    if (toCents(v.amount) > creditCents) throw new Error(`Refund cannot exceed available credit of ${formatMoney(creditCents)}.`)
    return rpc('refund_credit', { p_occupant_id: occupantId, p_amount: v.amount, p_payment_method: v.payment_method, p_reason: v.reason, p_reference: v.reference, p_idempotency_key: key })
  }, { invalidate: FINANCE_KEYS, success: 'Refund recorded' })
  const fields: FieldDef[] = [
    { name: 'amount', label: 'Amount', type: 'money', description: `Available credit ${formatMoney(creditCents)}` },
    { name: 'payment_method', label: 'Method', type: 'select', options: paymentMethods.filter((m) => m.is_active).map((m) => ({ value: m.code, label: m.name })) },
    { name: 'reference', label: 'Reference', span: 2 },
    { name: 'reason', label: 'Reason', type: 'textarea' },
  ]
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title="Refund occupant credit" description="Money returned to the occupant. Recorded as a refund in the ledger."
      fields={fields} schema={refundSchema} defaultValues={{ amount: creditCents ? fromCents(creditCents) : '', payment_method: 'bank_transfer', reference: '', reason: '' }}
      onSubmit={(v) => save.mutateAsync(v)} submitLabel="Record refund" />
  )
}

const adjustmentSchema = z.object({
  adjustment_type: z.enum(['charge', 'waiver', 'credit_note', 'correction']),
  target: z.string(),
  direction: z.enum(['increase', 'decrease']),
  amount: zMoney('Amount'),
  description: zOptText(200),
  due_date: zOptDate(),
  reason: zText('Reason', 500).refine((v) => v.length >= 3, 'Give a reason'),
})

/** Post an auditable adjustment: standalone charge, or change to a finalized bill line. */
export function AdjustmentDialog({ open, onOpenChange, occupantId, lineId }: { open: boolean; onOpenChange: (o: boolean) => void; occupantId: string; lineId?: string }) {
  const lines = useRows<Receivable>(['receivables', occupantId, 'lines'], () =>
    supabase.from('v_receivables').select('*').eq('occupant_id', occupantId).eq('kind', 'bill_line').order('due_date', { ascending: false }).limit(50), open)
  const [key, setKey] = useState(() => crypto.randomUUID())
  useEffect(() => { if (open) setKey(crypto.randomUUID()) }, [open])
  const save = useMut((v: z.infer<typeof adjustmentSchema>) => {
    const onLine = v.target !== '__none'
    if (!onLine && v.adjustment_type !== 'charge') throw new Error('Waivers, credit notes and corrections must target a bill line.')
    const negative = v.adjustment_type === 'waiver' || v.adjustment_type === 'credit_note' || (v.adjustment_type === 'correction' && v.direction === 'decrease')
    return rpc('create_adjustment', {
      p_occupant_id: occupantId,
      p_adjustment_type: v.adjustment_type,
      p_amount: negative ? `-${v.amount}` : v.amount,
      p_reason: v.reason,
      p_allocation_line_id: onLine ? v.target : null,
      p_description: v.description,
      p_due_date: v.due_date,
      p_idempotency_key: key,
    })
  }, { invalidate: FINANCE_KEYS, success: 'Adjustment posted' })
  const fields: FieldDef[] = [
    { name: 'adjustment_type', label: 'Type', type: 'select', options: [
      { value: 'charge', label: 'Charge (increase owed)' }, { value: 'waiver', label: 'Waiver (reduce owed)' },
      { value: 'credit_note', label: 'Credit note (reduce owed)' }, { value: 'correction', label: 'Correction' }] },
    { name: 'direction', label: 'Correction direction', type: 'select', options: [{ value: 'increase', label: 'Increase owed' }, { value: 'decrease', label: 'Decrease owed' }], description: 'Only used for corrections' },
    { name: 'target', label: 'Applies to', type: 'select', span: 2, noneLabel: 'Standalone charge (no bill)',
      options: (lines.data ?? []).map((l) => ({ value: l.allocation_line_id!, label: `${l.description} · ${formatMoney(toCents(l.original_amount) + toCents(l.adjustments_total))}` })) },
    { name: 'amount', label: 'Amount', type: 'money' },
    { name: 'due_date', label: 'Due date (charges)', type: 'date' },
    { name: 'description', label: 'Description', span: 2, placeholder: 'e.g. Replacement key' },
    { name: 'reason', label: 'Reason (audit log)', type: 'textarea' },
  ]
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title="Post adjustment" description="Finalized amounts never change; adjustments are added to the ledger with a reason."
      fields={fields} schema={adjustmentSchema} wide
      defaultValues={{ adjustment_type: lineId ? 'waiver' : 'charge', direction: 'decrease', target: lineId ?? '__none', amount: '', description: '', due_date: todayISO(), reason: '' }}
      onSubmit={(v) => save.mutateAsync(v)} submitLabel="Post adjustment" />
  )
}

