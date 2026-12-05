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
import { formatDate, todayISO } from '@/lib/dates'
import { formatMoney, isValidMoneyInput, toCents } from '@/lib/money'
import type { InventoryItem } from '@/lib/types'
import { Field, MoneyInput, OptionSelect } from '@/features/finance/forms'
import { useExpenses } from '@/features/finance/api'
import { useHouseRpc } from '@/features/chores/api'
import { CONDITION_OPTIONS, ITEM_CATEGORY_OPTIONS, OWNERSHIP, OWNERSHIP_OPTIONS } from './api'

const NONE = '__none'

const schema = z
  .object({
    name: z.string().trim().min(1, 'Name the item').max(120),
    category: z.string().min(1),
    ownership: z.enum(['shared', 'personal', 'landlord']),
    owner: z.string().optional(),
    quantity: z.string().regex(/^[1-9]\d{0,2}$/, '1 to 999'),
    condition: z.string().min(1),
    location: z.string().trim().max(80).optional(),
    purchase_date: z.string().optional(),
    purchase_price: z.string().trim().refine((v) => !v || isValidMoneyInput(v), 'Enter an amount like 189.00').optional(),
    purchased_from: z.string().trim().max(120).optional(),
    warranty_until: z.string().optional(),
    serial_number: z.string().trim().max(80).optional(),
    expense: z.string().optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.ownership === 'personal' && (!v.owner || v.owner === NONE)) ctx.addIssue({ code: 'custom', path: ['owner'], message: 'Whose is it?' })
    if (v.purchase_date && v.warranty_until && v.warranty_until < v.purchase_date) ctx.addIssue({ code: 'custom', path: ['warranty_until'], message: 'Ends before the purchase date' })
  })
type In = z.input<typeof schema>

export function ItemForm({ open, onOpenChange, item, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; item?: InventoryItem; onSaved?: (id: string) => void }) {
  const { householdId, members, memberName } = useHousehold()
  const expenses = useExpenses()
  const add = useHouseRpc<Record<string, unknown>, string>('add_inventory_item', 'Added to the inventory')
  const update = useHouseRpc<Record<string, unknown>>('update_inventory_item', 'Item updated')
  const form = useForm<In, unknown, z.output<typeof schema>>({ resolver: zodResolver(schema) })

  useEffect(() => {
    if (!open) return
    form.reset(
      item
        ? {
            name: item.name, category: item.category, ownership: item.ownership, owner: item.owner_member_id ?? NONE, quantity: String(item.quantity), condition: item.condition,
            location: item.location ?? '', purchase_date: item.purchase_date ?? '', purchase_price: item.purchase_price === null ? '' : String(item.purchase_price),
            purchased_from: item.purchased_from ?? '', warranty_until: item.warranty_until ?? '', serial_number: item.serial_number ?? '', expense: item.expense_id ?? NONE, notes: item.notes ?? '',
          }
        : { name: '', category: 'kitchen', ownership: 'shared', owner: NONE, quantity: '1', condition: 'good', location: '', purchase_date: '', purchase_price: '', purchased_from: '', warranty_until: '', serial_number: '', expense: NONE, notes: '' },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const ownership = form.watch('ownership')

  const expenseOptions = [
    { value: NONE, label: 'Not linked' },
    ...(expenses.data ?? [])
      .filter((e) => e.status === 'recorded' || e.id === item?.expense_id)
      .slice(0, 60)
      .map((e) => ({ value: e.id, label: `${e.description} · ${formatMoney(toCents(e.amount))} · ${formatDate(e.spent_on, 'd MMM yy')}` })),
  ]

  const onExpense = (id: string) => {
    form.setValue('expense', id)
    const e = expenses.data?.find((x) => x.id === id)
    if (!e) return
    if (!form.getValues('purchase_price')) form.setValue('purchase_price', String(e.amount))
    if (!form.getValues('purchase_date')) form.setValue('purchase_date', e.spent_on)
    if (!form.getValues('purchased_from') && e.merchant) form.setValue('purchased_from', e.merchant)
  }

  const submit = form.handleSubmit(async (v) => {
    const payload = {
      p_name: v.name, p_category: v.category, p_ownership: v.ownership, p_owner: v.ownership === 'personal' && v.owner !== NONE ? v.owner : null,
      p_quantity: Number(v.quantity), p_condition: v.condition, p_location: v.location || null, p_purchase_date: v.purchase_date || null,
      p_purchase_price: v.purchase_price || null, p_purchased_from: v.purchased_from || null, p_warranty_until: v.warranty_until || null,
      p_serial_number: v.serial_number || null, p_notes: v.notes || null, p_expense: v.expense && v.expense !== NONE ? v.expense : null,
    }
    try {
      if (item) {
        await update.mutateAsync({ p_item: item.id, ...payload })
        onSaved?.(item.id)
      } else {
        onSaved?.(await add.mutateAsync({ p_household: householdId, ...payload }))
      }
      onOpenChange(false)
    } catch {
      /* toast shown */
    }
  })

  const e = form.formState.errors
  const busy = form.formState.isSubmitting
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{item ? 'Edit item' : 'Add to the inventory'}</DialogTitle>
          <DialogDescription>Shared things, who owns what, and the warranty and receipt for when something breaks.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Item" error={e.name?.message} htmlFor="item-name" className="sm:col-span-2">
              <Input id="item-name" placeholder="e.g. Rice cooker" autoFocus {...form.register('name')} />
            </Field>
            <Field label="Category">
              <Controller control={form.control} name="category" render={({ field }) => <OptionSelect options={ITEM_CATEGORY_OPTIONS} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Where it lives" htmlFor="item-loc">
              <Input id="item-loc" placeholder="e.g. Kitchen" {...form.register('location')} />
            </Field>
            <Field label="Belongs to" hint={OWNERSHIP[ownership]?.hint}>
              <Controller control={form.control} name="ownership" render={({ field }) => <OptionSelect options={OWNERSHIP_OPTIONS} value={field.value} onChange={field.onChange} />} />
            </Field>
            {ownership === 'personal' ? (
              <Field label="Whose?" error={e.owner?.message}>
                <Controller control={form.control} name="owner" render={({ field }) => <OptionSelect options={[{ value: NONE, label: 'Choose a person' }, ...members.map((m) => ({ value: m.id, label: memberName(m.id) }))]} value={field.value ?? NONE} onChange={field.onChange} />} />
              </Field>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Condition">
                  <Controller control={form.control} name="condition" render={({ field }) => <OptionSelect options={CONDITION_OPTIONS} value={field.value} onChange={field.onChange} />} />
                </Field>
                <Field label="How many" error={e.quantity?.message}>
                  <Input inputMode="numeric" className="tabular" {...form.register('quantity')} />
                </Field>
              </div>
            )}
            {ownership === 'personal' && (
              <div className="grid grid-cols-2 gap-3 sm:col-span-2">
                <Field label="Condition">
                  <Controller control={form.control} name="condition" render={({ field }) => <OptionSelect options={CONDITION_OPTIONS} value={field.value} onChange={field.onChange} />} />
                </Field>
                <Field label="How many" error={e.quantity?.message}>
                  <Input inputMode="numeric" className="tabular" {...form.register('quantity')} />
                </Field>
              </div>
            )}
          </div>
          {ownership !== 'landlord' && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Purchase & warranty</h3>
              <div className="grid gap-4 rounded-lg border p-3 sm:grid-cols-2">
                {ownership === 'shared' && (
                  <Field label="Bought as a shared expense?" className="sm:col-span-2" hint="Link it to fill in the price, date and shop">
                    <Controller control={form.control} name="expense" render={({ field }) => <OptionSelect options={expenseOptions} value={field.value ?? NONE} onChange={onExpense} />} />
                  </Field>
                )}
                <Field label="Price" error={e.purchase_price?.message}>
                  <MoneyInput {...form.register('purchase_price')} />
                </Field>
                <Field label="Bought on">
                  <Input type="date" max={todayISO()} {...form.register('purchase_date')} />
                </Field>
                <Field label="Shop">
                  <Input placeholder="e.g. Harvey Norman" {...form.register('purchased_from')} />
                </Field>
                <Field label="Warranty until" error={e.warranty_until?.message}>
                  <Input type="date" {...form.register('warranty_until')} />
                </Field>
                <Field label="Model / serial number" className="sm:col-span-2">
                  <Input placeholder="Handy for warranty claims" {...form.register('serial_number')} />
                </Field>
              </div>
            </div>
          )}
          <Field label="Notes (optional)">
            <Textarea rows={2} placeholder="e.g. Manual is in the kitchen drawer" {...form.register('notes')} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {item ? 'Save' : 'Add item'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
