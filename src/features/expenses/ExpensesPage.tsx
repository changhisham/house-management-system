import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { z } from 'zod'
import { Ban, Pencil, Plus, Wallet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Attachments } from '@/components/common/Attachments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable, type Column } from '@/components/common/DataTable'
import { ColorDot, KeyValue, Money, StatCard, StatusBadge } from '@/components/common/display'
import { FormDialog, type FieldDef } from '@/components/common/FormDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useLookups, useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { formatDate, monthsAgoISO, startOfMonthISO, todayISO } from '@/lib/dates'
import { exportCSV } from '@/lib/export'
import { sumCents, toCents } from '@/lib/money'
import { supabase, unwrap } from '@/lib/supabase'
import type { Expense, ExpenseCategory } from '@/lib/types'
import { zDate, zMoney, zOptText, zOptUuid, zText } from '@/lib/validation'

type Row = Expense & { expense_categories: { name: string; color: string }; maintenance_requests: { title: string } | null; contractors: { name: string } | null }

const schema = z.object({
  expense_category_id: z.string().min(1, 'Choose a category'),
  description: zText('Description', 300),
  vendor: zOptText(120),
  expense_date: zDate('Date').refine((v) => v <= todayISO(), 'Date cannot be in the future'),
  amount: zMoney('Amount'),
  payment_method: zOptUuid(),
  reference: zOptText(100),
  maintenance_request_id: zOptUuid(),
  contractor_id: zOptUuid(),
  notes: zOptText(),
})

export function useExpenseCategories() {
  const { propertyId } = useProperty()
  return useRows<ExpenseCategory>(['expense_categories', propertyId], () =>
    supabase.from('expense_categories').select('*').or(`property_id.is.null,property_id.eq.${propertyId}`).order('sort_order'), Boolean(propertyId))
}

export function ExpenseFormDialog({ open, onOpenChange, expense, defaults }: { open: boolean; onOpenChange: (o: boolean) => void; expense?: Expense; defaults?: Partial<Expense> }) {
  const { propertyId, property } = useProperty()
  const { paymentMethods } = useLookups()
  const categories = useExpenseCategories()
  const maintenance = useRows<{ id: string; title: string }>(['maintenance', propertyId, 'lookup'], () => supabase.from('maintenance_requests').select('id,title').eq('property_id', propertyId).order('reported_date', { ascending: false }).limit(100))
  const contractors = useRows<{ id: string; name: string }>(['contractors', propertyId, 'lookup'], () => supabase.from('contractors').select('id,name').eq('property_id', propertyId).order('name'))
  const save = useMut(async (v: z.infer<typeof schema>) => {
    if (expense) unwrap(await supabase.from('expenses').update(v).eq('id', expense.id).select().single())
    else unwrap(await supabase.from('expenses').insert({ ...v, property_id: propertyId }).select().single())
  }, { invalidate: [['expenses'], ['reports'], ['maintenance']], success: expense ? 'Expense updated' : 'Expense recorded' })
  const fields: FieldDef[] = [
    { name: 'description', label: 'Description', span: 2, placeholder: 'e.g. Replace kitchen tap' },
    { name: 'expense_category_id', label: 'Category', type: 'select', options: (categories.data ?? []).filter((c) => c.is_active).map((c) => ({ value: c.id, label: c.name })) },
    { name: 'amount', label: `Amount (${property?.currency ?? 'MYR'})`, type: 'money' },
    { name: 'expense_date', label: 'Date', type: 'date' },
    { name: 'vendor', label: 'Vendor' },
    { name: 'payment_method', label: 'Paid by', type: 'select', noneLabel: 'Not specified', options: paymentMethods.map((m) => ({ value: m.code, label: m.name })) },
    { name: 'reference', label: 'Invoice / receipt no.' },
    { name: 'maintenance_request_id', label: 'Linked maintenance', type: 'select', noneLabel: 'None', options: (maintenance.data ?? []).map((m) => ({ value: m.id, label: m.title })) },
    { name: 'contractor_id', label: 'Contractor', type: 'select', noneLabel: 'None', options: (contractors.data ?? []).map((c) => ({ value: c.id, label: c.name })) },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ]
  const base = expense ?? defaults ?? {}
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={expense ? 'Edit expense' : 'Record expense'} wide fields={fields} schema={schema}
      description="House expenses only. Utility bills belong under Bills so costs are never double-counted."
      defaultValues={{ expense_date: todayISO(), ...base, payment_method: base.payment_method ?? '__none', maintenance_request_id: base.maintenance_request_id ?? '__none', contractor_id: base.contractor_id ?? '__none' }}
      onSubmit={(v) => save.mutateAsync(v)} />
  )
}

export default function ExpensesPage() {
  const { propertyId } = useProperty()
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const [form, setForm] = useState<Expense | 'new' | null>(params.get('new') === '1' ? 'new' : null)
  const [selected, setSelected] = useState<Row | null>(null)
  const [voiding, setVoiding] = useState<Row | null>(null)
  const categories = useExpenseCategories()
  useEffect(() => { if (params.get('new')) setParams({}, { replace: true }) }, [params, setParams])

  const expenses = useRows<Row>(['expenses', propertyId], () =>
    supabase.from('expenses').select('*, expense_categories(name,color), maintenance_requests(title), contractors(name)').eq('property_id', propertyId).order('expense_date', { ascending: false }))
  const voidExpense = useMut(async ({ row, reason }: { row: Row; reason: string }) => {
    unwrap(await supabase.from('expenses').update({ status: 'void', void_reason: reason }).eq('id', row.id).select().single())
  }, { invalidate: [['expenses'], ['reports'], ['maintenance']], success: 'Expense voided', onSuccess: () => setSelected(null) })

  const rows = expenses.data ?? []
  const recorded = rows.filter((e) => e.status === 'recorded')
  const monthStart = startOfMonthISO()
  const canManage = can('expenses.manage', propertyId)

  const columns: Column<Row>[] = [
    { key: 'desc', header: 'Expense', primary: true, value: (e) => `${e.description} ${e.vendor ?? ''}`, cell: (e) => (
      <div><p className="font-medium">{e.description}</p><p className="text-xs text-muted-foreground">{e.vendor ?? '—'}{e.maintenance_requests ? ` · ${e.maintenance_requests.title}` : ''}</p></div>) },
    { key: 'category', header: 'Category', value: (e) => e.expense_categories.name, cell: (e) => <span className="inline-flex items-center gap-1.5"><ColorDot color={e.expense_categories.color} />{e.expense_categories.name}</span> },
    { key: 'date', header: 'Date', value: (e) => e.expense_date, cell: (e) => formatDate(e.expense_date) },
    { key: 'status', header: 'Status', value: (e) => e.status, cell: (e) => <StatusBadge status={e.status} />, mobileHidden: true },
    { key: 'amount', header: 'Amount', align: 'right', value: (e) => toCents(e.amount), cell: (e) => <Money value={e.amount} className={e.status === 'void' ? 'line-through text-muted-foreground' : 'font-medium'} /> },
  ]

  return (
    <div className="space-y-6">
      <PageHeader title="Expenses" description="General house expenses (repairs, cleaning, supplies). Utility bills are tracked under Bills."
        actions={canManage && <Button size="sm" onClick={() => setForm('new')}><Plus /> Record expense</Button>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="This month" tone="blue" value={<Money cents={sumCents(recorded.filter((e) => e.expense_date >= monthStart).map((e) => toCents(e.amount)))} />} />
        <StatCard label="Last 12 months" tone="teal" value={<Money cents={sumCents(recorded.filter((e) => e.expense_date >= monthsAgoISO(11)).map((e) => toCents(e.amount)))} />} />
        <StatCard label="Linked to maintenance" tone="amber" value={recorded.filter((e) => e.maintenance_request_id).length} hint="Counted once as expenses" className="col-span-2 lg:col-span-1" />
      </div>
      <DataTable data={rows} isLoading={expenses.isLoading} error={expenses.error} onRetry={() => expenses.refetch()} columns={columns} rowKey={(e) => e.id}
        searchPlaceholder="Search description, vendor…" initialSort={{ key: 'date', dir: 'desc' }} onRowClick={setSelected}
        rowClassName={(e) => (e.status === 'void' ? 'opacity-60' : undefined)}
        filters={[
          { key: 'category', label: 'Category', value: (e) => e.expense_category_id, options: (categories.data ?? []).map((c) => ({ value: c.id, label: c.name })) },
          { key: 'status', label: 'Status', value: (e) => e.status, options: [{ value: 'recorded', label: 'Recorded' }, { value: 'void', label: 'Void' }] },
        ]}
        footer={(f) => <div className="flex justify-between"><span className="text-muted-foreground">Total (excluding void)</span><Money cents={sumCents(f.filter((e) => e.status === 'recorded').map((e) => toCents(e.amount)))} className="font-semibold" /></div>}
        toolbar={<Button size="sm" variant="outline" disabled={!rows.length} onClick={() => exportCSV({
          filename: `expenses-${todayISO()}`, title: 'Expenses', rows,
          columns: [
            { header: 'Date', value: (e) => e.expense_date }, { header: 'Description', value: (e) => e.description }, { header: 'Category', value: (e) => e.expense_categories.name },
            { header: 'Vendor', value: (e) => e.vendor }, { header: 'Reference', value: (e) => e.reference }, { header: 'Amount', value: (e) => String(e.amount), numeric: true }, { header: 'Status', value: (e) => e.status },
          ],
        })}>Export CSV</Button>}
        empty={<EmptyState icon={Wallet} title="No expenses recorded" action={canManage && <Button size="sm" onClick={() => setForm('new')}><Plus /> Record expense</Button>} />} />

      <Sheet open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {selected && (
            <>
              <SheetHeader><SheetTitle>{selected.description}</SheetTitle></SheetHeader>
              <div className="space-y-5 px-4 pb-6">
                <Money value={selected.amount} className="text-2xl font-semibold" />
                <KeyValue items={[
                  ['Category', selected.expense_categories.name], ['Date', formatDate(selected.expense_date)], ['Vendor', selected.vendor], ['Reference', selected.reference],
                  ['Contractor', selected.contractors?.name], ['Maintenance', selected.maintenance_request_id ? <Link key="m" className="text-primary hover:underline" to={`/maintenance/${selected.maintenance_request_id}`}>{selected.maintenance_requests?.title}</Link> : null],
                  ['Status', selected.status === 'void' ? `Void — ${selected.void_reason}` : 'Recorded'],
                ]} />
                {selected.notes && <p className="text-sm text-muted-foreground">{selected.notes}</p>}
                {canManage && selected.status === 'recorded' && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setForm(selected)}><Pencil /> Edit</Button>
                    <Button size="sm" variant="ghost" onClick={() => setVoiding(selected)}><Ban /> Void</Button>
                  </div>
                )}
                <Attachments propertyId={propertyId} entityType="expense" entityId={selected.id} category="receipt" canEdit={selected.status === 'recorded'} label="Receipts" />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      <ExpenseFormDialog open={form !== null} onOpenChange={(o) => !o && setForm(null)} expense={form && form !== 'new' ? form : undefined} />
      <ConfirmDialog open={Boolean(voiding)} onOpenChange={(o) => !o && setVoiding(null)} title="Void this expense?" requireReason destructive confirmLabel="Void expense"
        description="Voided expenses are kept for audit but excluded from all totals and reports." onConfirm={(reason) => voidExpense.mutateAsync({ row: voiding!, reason })} />
    </div>
  )
}
