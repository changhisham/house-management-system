import { useEffect, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useHousehold } from '@/hooks/useHousehold'
import { newIdempotencyKey } from '@/hooks/useData'
import { todayISO } from '@/lib/dates'
import { isValidMoneyInput, parseMoneyInput } from '@/lib/money'
import { zMoney } from '@/lib/validation'
import type { Bill, SplitRow } from '@/lib/types'
import { BILL_PAYMENT_METHODS, useCategories, useFinanceRpc } from '@/features/finance/api'
import { CategorySelect, Field, MemberSelect, MoneyInput, OptionSelect } from '@/features/finance/forms'
import { SplitEditor, buildSplitPayload, initialSplitState, type SplitState } from '@/features/finance/SplitEditor'

const schema = z
  .object({
    category_id: z.string().min(1, 'Choose a category'),
    title: z.string().trim().min(1, 'Give the bill a name').max(120),
    provider: z.string().trim().max(80).optional(),
    amount: zMoney('Amount'),
    billing_start: z.string().optional(),
    billing_end: z.string().optional(),
    due_date: z.string().optional(),
    notes: z.string().trim().max(1000).optional(),
    already_paid: z.boolean(),
    paid_by: z.string().optional(),
    paid_on: z.string().optional(),
    payment_method: z.string().optional(),
    payment_reference: z.string().trim().max(120).optional(),
  })
  .refine((v) => !v.billing_start || !v.billing_end || v.billing_end >= v.billing_start, { path: ['billing_end'], message: 'End must be after start' })
  .refine((v) => !v.already_paid || Boolean(v.paid_by), { path: ['paid_by'], message: 'Who paid the provider?' })
  .refine((v) => !v.already_paid || Boolean(v.paid_on), { path: ['paid_on'], message: 'When was it paid?' })

type In = z.input<typeof schema>

export function BillForm({ open, onOpenChange, bill, splits, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; bill?: Bill; splits?: SplitRow[]; onSaved?: (id: string) => void }) {
  const { householdId, members, me, settings } = useHousehold()
  const categories = useCategories('bill')
  const [split, setSplit] = useState<SplitState>(() => initialSplitState(members))
  const [splitError, setSplitError] = useState<string | null>(null)
  const [key, setKey] = useState(newIdempotencyKey)
  const create = useFinanceRpc<Record<string, unknown>, string>('create_bill', 'Bill added')
  const update = useFinanceRpc('update_bill', 'Bill updated')
  const isEdit = Boolean(bill)
  const locked = bill?.status === 'paid'

  const form = useForm<In, unknown, z.output<typeof schema>>({ resolver: zodResolver(schema) })

  useEffect(() => {
    if (!open) return
    form.reset({
      category_id: bill?.category_id ?? '',
      title: bill?.title ?? '',
      provider: bill?.provider ?? '',
      amount: bill ? String(bill.amount) : '',
      billing_start: bill?.billing_start ?? '',
      billing_end: bill?.billing_end ?? '',
      due_date: bill?.due_date ?? '',
      notes: bill?.notes ?? '',
      already_paid: false,
      paid_by: me?.id ?? '',
      paid_on: todayISO(),
      payment_method: 'bank_transfer',
      payment_reference: '',
    })
    setSplit(initialSplitState(members, bill?.split_method ?? settings?.default_split_method ?? 'equal', bill ? splits : undefined))
    setSplitError(null)
    setKey(newIdempotencyKey())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const amountStr = form.watch('amount')
  const totalCents = amountStr && isValidMoneyInput(amountStr) ? parseMoneyInput(amountStr) : null
  const alreadyPaid = form.watch('already_paid')
  const paidBy = form.watch('paid_by')

  const submit = form.handleSubmit(async (v) => {
    const payload = buildSplitPayload(totalCents, members, split)
    if (!payload.ok) {
      setSplitError(payload.error)
      return
    }
    setSplitError(null)
    const common = {
      p_category: v.category_id, p_title: v.title, p_amount: v.amount, p_split_method: payload.method,
      p_members: payload.members, p_values: payload.values, p_provider: v.provider || null, p_due_date: v.due_date || null,
      p_billing_start: v.billing_start || null, p_billing_end: v.billing_end || null, p_notes: v.notes || null,
    }
    try {
      if (bill) {
        await update.mutateAsync({ p_bill: bill.id, ...common })
        onSaved?.(bill.id)
      } else {
        const id = await create.mutateAsync({
          p_household: householdId, ...common,
          p_paid_by: v.already_paid ? v.paid_by : null, p_paid_on: v.already_paid ? v.paid_on : null,
          p_payment_method: v.already_paid ? v.payment_method : null, p_payment_reference: v.already_paid ? v.payment_reference || null : null,
          p_idempotency_key: key,
        })
        onSaved?.(id)
      }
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
          <DialogTitle>{isEdit ? 'Edit bill' : 'Add a bill'}</DialogTitle>
          <DialogDescription>
            {locked ? 'This bill is paid, so only its name, provider, category and notes can change.' : 'TNB, water, internet, sewerage… Decide how it’s shared now; mark it paid when someone pays the provider.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Category" error={e.category_id?.message}>
              <Controller control={form.control} name="category_id" render={({ field }) => <CategorySelect categories={categories.data ?? []} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Bill name" error={e.title?.message} htmlFor="bill-title">
              <Input id="bill-title" placeholder="e.g. TNB November" {...form.register('title')} />
            </Field>
            <Field label="Provider (optional)" htmlFor="bill-provider">
              <Input id="bill-provider" placeholder="e.g. TNB, Air Selangor, Unifi" {...form.register('provider')} />
            </Field>
            <Field label="Amount" error={e.amount?.message} htmlFor="bill-amount">
              <MoneyInput id="bill-amount" disabled={locked} {...form.register('amount')} />
            </Field>
            <Field label="Billing period start" htmlFor="bs">
              <Input id="bs" type="date" disabled={locked} {...form.register('billing_start')} />
            </Field>
            <Field label="Billing period end" error={e.billing_end?.message} htmlFor="be">
              <Input id="be" type="date" disabled={locked} {...form.register('billing_end')} />
            </Field>
            <Field label="Due date" htmlFor="bd">
              <Input id="bd" type="date" disabled={locked} {...form.register('due_date')} />
            </Field>
          </div>

          {!locked && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">How is it shared?</h3>
              <SplitEditor members={members} totalCents={totalCents} state={split} onChange={setSplit} payerId={alreadyPaid ? paidBy : null} />
              {splitError && <p className="text-xs text-destructive">{splitError}</p>}
            </div>
          )}

          {!isEdit && (
            <div className="space-y-3 rounded-xl border p-3">
              <Controller
                control={form.control}
                name="already_paid"
                render={({ field }) => (
                  <label className="flex cursor-pointer items-center justify-between gap-3">
                    <span>
                      <span className="text-sm font-medium">Someone has already paid the provider</span>
                      <span className="block text-xs text-muted-foreground">The others will owe them their share straight away.</span>
                    </span>
                    <Switch checked={field.value} onCheckedChange={field.onChange} />
                  </label>
                )}
              />
              {alreadyPaid && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Paid by" error={e.paid_by?.message}>
                    <Controller control={form.control} name="paid_by" render={({ field }) => <MemberSelect members={members} value={field.value ?? ''} onChange={field.onChange} />} />
                  </Field>
                  <Field label="Paid on" error={e.paid_on?.message}>
                    <Input type="date" max={todayISO()} {...form.register('paid_on')} />
                  </Field>
                  <Field label="Method">
                    <Controller control={form.control} name="payment_method" render={({ field }) => <OptionSelect options={BILL_PAYMENT_METHODS} value={field.value ?? ''} onChange={field.onChange} />} />
                  </Field>
                  <Field label="Reference (optional)">
                    <Input {...form.register('payment_reference')} />
                  </Field>
                </div>
              )}
            </div>
          )}

          <Field label="Notes (optional)">
            <Textarea rows={2} {...form.register('notes')} />
          </Field>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} {isEdit ? 'Save changes' : 'Add bill'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
