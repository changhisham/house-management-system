import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useHousehold } from '@/hooks/useHousehold'
import { todayISO } from '@/lib/dates'
import { isValidMoneyInput } from '@/lib/money'
import type { MoveInPayment } from '@/lib/types'
import { Field, MoneyInput, OptionSelect } from '@/features/finance/forms'
import { useHouseRpc } from '@/features/chores/api'
import { MOVE_IN_OPTIONS } from './api'

const NONE = '__none'

const schema = z.object({
  kind: z.string().min(1),
  title: z.string().trim().max(120).optional(),
  amount: z.string().trim().refine((v) => isValidMoneyInput(v) && Number(v) > 0, 'Enter an amount like 1500.00'),
  paid_on: z.string().optional(),
  paid_by: z.string().optional(),
  refundable: z.boolean(),
  refunded_on: z.string().optional(),
  refund_amount: z.string().trim().refine((v) => !v || (isValidMoneyInput(v) && Number(v) > 0), 'Enter an amount like 1500.00').optional(),
  notes: z.string().trim().max(1000).optional(),
})
type In = z.input<typeof schema>

export function MoveInForm({ open, onOpenChange, payment, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; payment?: MoveInPayment; onCreated?: (id: string) => void }) {
  const { householdId, members, memberName } = useHousehold()
  const add = useHouseRpc<Record<string, unknown>, string>('add_move_in_payment', 'Payment recorded')
  const update = useHouseRpc<Record<string, unknown>>('update_move_in_payment', 'Payment updated')
  const form = useForm<In, unknown, z.output<typeof schema>>({ resolver: zodResolver(schema) })

  useEffect(() => {
    if (!open) return
    form.reset(
      payment
        ? { kind: payment.kind, title: payment.title ?? '', amount: String(payment.amount), paid_on: payment.paid_on ?? '', paid_by: payment.paid_by ?? NONE, refundable: payment.refundable, refunded_on: payment.refunded_on ?? '', refund_amount: payment.refund_amount === null ? '' : String(payment.refund_amount), notes: payment.notes ?? '' }
        : { kind: 'booking', title: '', amount: '', paid_on: todayISO(), paid_by: NONE, refundable: false, refunded_on: '', refund_amount: '', notes: '' },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const refundable = form.watch('refundable')

  const submit = form.handleSubmit(async (v) => {
    if (v.refundable && v.refund_amount && Number(v.refund_amount) > Number(v.amount)) return form.setError('refund_amount', { message: 'More than you paid' })
    const payload = {
      p_kind: v.kind, p_title: v.title || null, p_amount: v.amount, p_paid_on: v.paid_on || null,
      p_paid_by: v.paid_by && v.paid_by !== NONE ? v.paid_by : null, p_refundable: v.refundable,
      p_refunded_on: v.refundable ? v.refunded_on || null : null, p_refund_amount: v.refundable ? v.refund_amount || null : null, p_notes: v.notes || null,
    }
    try {
      if (payment) await update.mutateAsync({ p_payment: payment.id, ...payload })
      else onCreated?.(await add.mutateAsync({ p_household: householdId, ...payload }))
      onOpenChange(false)
    } catch {
      /* toast shown */
    }
  })

  const e = form.formState.errors
  const busy = form.formState.isSubmitting
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{payment ? 'Edit payment' : 'Record a move-in payment'}</DialogTitle>
          <DialogDescription>What was paid to get into the house. This is a record only: it doesn’t change anyone’s balance.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Paid for">
              <Controller control={form.control} name="kind" render={({ field }) => <OptionSelect options={MOVE_IN_OPTIONS} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Amount" error={e.amount?.message}>
              <MoneyInput autoFocus {...form.register('amount')} />
            </Field>
            <Field label="Name (optional)" htmlFor="mi-title" className="sm:col-span-2" hint="Only if the type above isn’t clear enough, e.g. “2 months deposit”">
              <Input id="mi-title" {...form.register('title')} />
            </Field>
            <Field label="Paid on">
              <Input type="date" max={todayISO()} {...form.register('paid_on')} />
            </Field>
            <Field label="Paid by">
              <Controller control={form.control} name="paid_by" render={({ field }) => <OptionSelect options={[{ value: NONE, label: 'Not noted' }, ...members.map((m) => ({ value: m.id, label: memberName(m.id) }))]} value={field.value ?? NONE} onChange={field.onChange} />} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" {...form.register('refundable')} />
            Refundable when we move out
          </label>
          {refundable && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Amount to get back" error={e.refund_amount?.message} hint="Leave empty if it’s all of it">
                <MoneyInput {...form.register('refund_amount')} />
              </Field>
              <Field label="Got it back on" hint="Leave empty until you do">
                <Input type="date" {...form.register('refunded_on')} />
              </Field>
            </div>
          )}
          <Field label="Notes (optional)">
            <Textarea rows={2} placeholder="e.g. Paid to the agent, receipt in Documents" {...form.register('notes')} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {payment ? 'Save' : 'Record payment'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
