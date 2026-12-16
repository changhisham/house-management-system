import { useEffect, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useHousehold } from '@/hooks/useHousehold'
import { newIdempotencyKey } from '@/hooks/useData'
import { todayISO } from '@/lib/dates'
import { fromCents, isValidMoneyInput, parseMoneyInput } from '@/lib/money'
import { zMoney } from '@/lib/validation'
import { useCategories, useFinanceRpc } from '@/features/finance/api'
import { CategorySelect, Field, MemberSelect, MoneyInput } from '@/features/finance/forms'
import { TaxCalculator } from './TaxCalculator'
import { SplitEditor, buildSplitPayload, initialSplitState, type SplitState } from '@/features/finance/SplitEditor'

const schema = z.object({
  description: z.string().trim().min(1, 'What was it for?').max(160),
  category_id: z.string().min(1, 'Choose a category'),
  amount: zMoney('Amount'),
  spent_on: z.string().min(1, 'Date is required'),
  paid_by: z.string().min(1, 'Who paid?'),
  merchant: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(1000).optional(),
})
type In = z.input<typeof schema>

export function ExpenseForm({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved?: (id: string) => void }) {
  const { householdId, members, me, settings } = useHousehold()
  const categories = useCategories('expense')
  const [split, setSplit] = useState<SplitState>(() => initialSplitState(members))
  const [splitError, setSplitError] = useState<string | null>(null)
  const [key, setKey] = useState(newIdempotencyKey)
  const record = useFinanceRpc<Record<string, unknown>, string>('record_expense', 'Expense added — shares are now owed to the payer')
  const form = useForm<In, unknown, z.output<typeof schema>>({ resolver: zodResolver(schema) })

  useEffect(() => {
    if (!open) return
    form.reset({ description: '', category_id: '', amount: '', spent_on: todayISO(), paid_by: me?.id ?? '', merchant: '', notes: '' })
    setSplit(initialSplitState(members, settings?.default_split_method ?? 'equal'))
    setSplitError(null)
    setKey(newIdempotencyKey())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const amountStr = form.watch('amount')
  const totalCents = amountStr && isValidMoneyInput(amountStr) ? parseMoneyInput(amountStr) : null
  const paidBy = form.watch('paid_by')

  const submit = form.handleSubmit(async (v) => {
    const payload = buildSplitPayload(totalCents, members, split)
    if (!payload.ok) {
      setSplitError(payload.error)
      return
    }
    setSplitError(null)
    try {
      const id = await record.mutateAsync({
        p_household: householdId, p_category: v.category_id, p_description: v.description, p_amount: v.amount, p_spent_on: v.spent_on,
        p_paid_by: v.paid_by, p_split_method: payload.method, p_members: payload.members, p_values: payload.values,
        p_merchant: v.merchant || null, p_notes: v.notes || null, p_idempotency_key: key,
      })
      onSaved?.(id)
      onOpenChange(false)
    } catch {
      /* toast already shown */
    }
  })

  const e = form.formState.errors
  const busy = form.formState.isSubmitting
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add a shared expense</DialogTitle>
          <DialogDescription>Groceries, cleaning supplies, drinking water, repairs… whoever paid gets paid back.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="What was it?" error={e.description?.message} htmlFor="exp-desc" className="sm:col-span-2">
              <Input id="exp-desc" placeholder="e.g. Weekly groceries at Jaya Grocer" autoFocus {...form.register('description')} />
            </Field>
            <Field label="Amount" error={e.amount?.message} htmlFor="exp-amount">
              <MoneyInput id="exp-amount" {...form.register('amount')} />
            </Field>
            <Field label="Category" error={e.category_id?.message}>
              <Controller control={form.control} name="category_id" render={({ field }) => <CategorySelect categories={categories.data ?? []} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Paid by" error={e.paid_by?.message}>
              <Controller control={form.control} name="paid_by" render={({ field }) => <MemberSelect members={members} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Date" error={e.spent_on?.message} htmlFor="exp-date">
              <Input id="exp-date" type="date" max={todayISO()} {...form.register('spent_on')} />
            </Field>
            <Field label="Shop (optional)" htmlFor="exp-merchant">
              <Input id="exp-merchant" {...form.register('merchant')} />
            </Field>
            <div className="sm:col-span-2">
              <TaxCalculator
                onApply={(total, breakdown) => {
                  form.setValue('amount', fromCents(total), { shouldValidate: true })
                  const notes = form.getValues('notes')?.trim()
                  form.setValue('notes', notes ? `${notes}\n${breakdown}` : breakdown)
                }}
              />
            </div>
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Split between</h3>
            <SplitEditor members={members} totalCents={totalCents} state={split} onChange={setSplit} payerId={paidBy} />
            {splitError && <p className="text-xs text-destructive">{splitError}</p>}
          </div>
          <Field label="Notes (optional)">
            <Textarea rows={2} {...form.register('notes')} />
          </Field>
          <p className="text-xs text-muted-foreground">Once saved, the amount and split are final. To fix a mistake, void it and add it again. You can attach a receipt on the next screen.</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} Add expense
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
