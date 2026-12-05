import { z } from 'zod'
import { FormDialog, type FieldDef } from '@/components/common/FormDialog'
import { useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { addDaysISO, endOfMonthISO, startOfMonthISO } from '@/lib/dates'
import { supabase, unwrap } from '@/lib/supabase'
import type { Bill, BillCategory } from '@/lib/types'
import { zDate, zMoney, zOptDate, zOptText, zText } from '@/lib/validation'

export function useBillCategories() {
  const { propertyId } = useProperty()
  return useRows<BillCategory>(['bill_categories', propertyId], () =>
    supabase.from('bill_categories').select('*').or(`property_id.is.null,property_id.eq.${propertyId}`).order('sort_order'), Boolean(propertyId))
}

const billSchema = z
  .object({
    bill_category_id: z.string().min(1, 'Choose a category'),
    title: zText('Title', 160),
    provider: zOptText(120),
    account_number: zOptText(60),
    reference: zOptText(60),
    period_start: zDate('Period start'),
    period_end: zDate('Period end'),
    issue_date: zOptDate(),
    due_date: zDate('Due date'),
    amount: zMoney('Amount', { allowZero: true }),
    is_estimate: z.boolean(),
    notes: zOptText(),
  })
  .refine((v) => v.period_end >= v.period_start, { message: 'Period end must be on or after the start', path: ['period_end'] })

export function BillFormDialog({ open, onOpenChange, bill, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; bill?: Bill; onSaved?: (id: string) => void }) {
  const { propertyId } = useProperty()
  const categories = useBillCategories()
  const save = useMut(
    async (v: z.infer<typeof billSchema>) => {
      if (bill) return unwrap<Bill>(await supabase.from('bills').update(v).eq('id', bill.id).select().single()).id
      return unwrap<Bill>(await supabase.from('bills').insert({ ...v, property_id: propertyId, status: 'draft' }).select().single()).id
    },
    { invalidate: [['bills'], ['reports']], success: bill ? 'Bill updated' : 'Bill added', onSuccess: (id) => onSaved?.(id) },
  )
  const fields: FieldDef[] = [
    { name: 'bill_category_id', label: 'Category', type: 'select', options: (categories.data ?? []).filter((c) => c.is_active || c.id === bill?.bill_category_id).map((c) => ({ value: c.id, label: c.name })) },
    { name: 'title', label: 'Title', placeholder: 'e.g. TNB electricity · Nov 2026' },
    { name: 'provider', label: 'Provider', placeholder: 'e.g. Tenaga Nasional Berhad' },
    { name: 'account_number', label: 'Account number' },
    { name: 'period_start', label: 'Billing period start', type: 'date' },
    { name: 'period_end', label: 'Billing period end', type: 'date' },
    { name: 'issue_date', label: 'Issue date', type: 'date' },
    { name: 'due_date', label: 'Due date', type: 'date' },
    { name: 'amount', label: 'Amount', type: 'money' },
    { name: 'reference', label: 'Invoice / statement no.' },
    { name: 'is_estimate', label: 'Estimated amount', type: 'switch', description: 'Estimates cannot be finalized until the actual amount is entered', span: 2 },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ]
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={bill ? 'Edit bill' : 'Add bill'} wide fields={fields} schema={billSchema}
      description={bill ? undefined : 'Attach the bill PDF after saving.'}
      defaultValues={bill ?? { bill_category_id: '', title: '', period_start: startOfMonthISO(), period_end: endOfMonthISO(), due_date: addDaysISO(endOfMonthISO(), 21), amount: '', is_estimate: false }}
      onSubmit={(v) => save.mutateAsync(v)} />
  )
}
