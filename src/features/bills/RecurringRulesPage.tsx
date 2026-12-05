import { useState } from 'react'
import { z } from 'zod'
import { Pencil, Plus, Repeat } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable, type Column } from '@/components/common/DataTable'
import { ColorDot, Money, StatusBadge } from '@/components/common/display'
import { FormDialog, type FieldDef } from '@/components/common/FormDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { formatDate, startOfMonthISO } from '@/lib/dates'
import { titleCase } from '@/lib/format'
import { toCents } from '@/lib/money'
import { supabase, unwrap } from '@/lib/supabase'
import type { AllocationTemplate, RecurringBillRule } from '@/lib/types'
import { zDate, zInt, zMoney, zOptDate, zOptText, zOptUuid, zText } from '@/lib/validation'
import { useBillCategories } from './BillForm'

const FREQS = ['monthly', 'bimonthly', 'quarterly', 'yearly'] as const

const schema = z.object({
  name: zText('Name', 120),
  bill_category_id: z.string().min(1, 'Choose a category'),
  provider: zOptText(120),
  account_number: zOptText(60),
  frequency: z.enum(FREQS),
  anchor_date: zDate('First period start'),
  due_days_after_period: zInt('Due days', 0, 120),
  estimated_amount: zMoney('Estimated amount', { allowZero: true }),
  allocation_template_id: zOptUuid(),
  end_date: zOptDate(),
  is_active: z.boolean(),
})

export default function RecurringRulesPage() {
  const { propertyId } = useProperty()
  const { can } = useAuth()
  const [editing, setEditing] = useState<RecurringBillRule | null | 'new'>(null)
  const categories = useBillCategories()
  const rules = useRows<RecurringBillRule>(['recurring_rules', propertyId], () => supabase.from('recurring_bill_rules').select('*').eq('property_id', propertyId).order('name'))
  const templates = useRows<AllocationTemplate>(['allocation_templates', propertyId], () => supabase.from('allocation_templates').select('*').eq('property_id', propertyId).order('name'))
  const cat = (id: string) => categories.data?.find((c) => c.id === id)

  const save = useMut(async (v: z.infer<typeof schema>) => {
    if (editing && editing !== 'new') unwrap(await supabase.from('recurring_bill_rules').update(v).eq('id', editing.id).select().single())
    else unwrap(await supabase.from('recurring_bill_rules').insert({ ...v, property_id: propertyId }).select().single())
  }, { invalidate: [['recurring_rules']], success: 'Recurring rule saved' })

  const fields: FieldDef[] = [
    { name: 'name', label: 'Name', placeholder: 'e.g. TNB electricity' },
    { name: 'bill_category_id', label: 'Category', type: 'select', options: (categories.data ?? []).map((c) => ({ value: c.id, label: c.name })) },
    { name: 'provider', label: 'Provider' },
    { name: 'account_number', label: 'Account number' },
    { name: 'frequency', label: 'Frequency', type: 'select', options: FREQS.map((f) => ({ value: f, label: titleCase(f) })) },
    { name: 'anchor_date', label: 'First period start', type: 'date', description: 'Periods repeat from this date' },
    { name: 'due_days_after_period', label: 'Due (days after period end)', type: 'number' },
    { name: 'estimated_amount', label: 'Estimated amount', type: 'money', description: 'Generated bills are drafts marked as estimates' },
    { name: 'allocation_template_id', label: 'Default allocation template', type: 'select', noneLabel: 'None', options: (templates.data ?? []).map((t) => ({ value: t.id, label: t.name })) },
    { name: 'end_date', label: 'End date (optional)', type: 'date' },
    { name: 'is_active', label: 'Active', type: 'switch', span: 2 },
  ]

  const columns: Column<RecurringBillRule>[] = [
    { key: 'name', header: 'Rule', primary: true, value: (r) => r.name, cell: (r) => (
      <div className="flex items-center gap-2"><ColorDot color={cat(r.bill_category_id)?.color ?? '#94a3b8'} /><div><p className="font-medium">{r.name}</p><p className="text-xs text-muted-foreground">{cat(r.bill_category_id)?.name} · {r.provider ?? 'No provider'}</p></div></div>) },
    { key: 'frequency', header: 'Frequency', value: (r) => r.frequency, cell: (r) => titleCase(r.frequency) },
    { key: 'anchor', header: 'Starts', value: (r) => r.anchor_date, cell: (r) => formatDate(r.anchor_date) },
    { key: 'amount', header: 'Estimate', align: 'right', value: (r) => toCents(r.estimated_amount), cell: (r) => <Money value={r.estimated_amount} /> },
    { key: 'active', header: 'Status', value: (r) => (r.is_active ? 'active' : 'inactive'), cell: (r) => <StatusBadge status={r.is_active ? 'active' : 'inactive'} /> },
    { key: 'actions', header: '', cell: (r) => can('bills.manage', propertyId) && <Button size="icon-sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setEditing(r) }} aria-label="Edit"><Pencil /></Button>, mobileHidden: true },
  ]

  return (
    <div>
      <PageHeader title="Recurring bill rules" back={{ to: '/bills', label: 'Bills' }}
        description="Rules generate draft bills each period. Generation is idempotent — a period is never created twice."
        actions={can('bills.manage', propertyId) && <Button size="sm" onClick={() => setEditing('new')}><Plus /> New rule</Button>} />
      <DataTable data={rules.data} isLoading={rules.isLoading} error={rules.error} columns={columns} rowKey={(r) => r.id}
        onRowClick={can('bills.manage', propertyId) ? (r) => setEditing(r) : undefined}
        filters={[{ key: 'active', label: 'Status', value: (r) => (r.is_active ? 'active' : 'inactive'), options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }] }]}
        empty={<EmptyState icon={Repeat} title="No recurring rules" description="Set up TNB, water, internet and other regular bills." />} />
      <FormDialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)} title={editing === 'new' ? 'New recurring rule' : 'Edit recurring rule'} wide
        fields={fields} schema={schema} onSubmit={(v) => save.mutateAsync(v)}
        defaultValues={editing && editing !== 'new' ? { ...editing, allocation_template_id: editing.allocation_template_id ?? '__none' }
          : { name: '', bill_category_id: '', frequency: 'monthly', anchor_date: startOfMonthISO(), due_days_after_period: 14, estimated_amount: '', allocation_template_id: '__none', is_active: true }} />
    </div>
  )
}
