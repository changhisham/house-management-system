import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Receipt, RefreshCcw, Repeat } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable, type Column } from '@/components/common/DataTable'
import { ColorDot, Money, StatCard, StatusBadge } from '@/components/common/display'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { rpc, useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { daysUntil, formatDate, formatPeriod, todayISO } from '@/lib/dates'
import { exportCSV } from '@/lib/export'
import { options } from '@/lib/format'
import { formatMoney, sumCents, toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { BillSummary } from '@/lib/types'
import { BillFormDialog, useBillCategories } from './BillForm'

export default function BillsPage() {
  const { propertyId } = useProperty()
  const { can } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState(params.get('new') === '1')
  const categories = useBillCategories()
  useEffect(() => { if (params.get('new')) setParams({}, { replace: true }) }, [params, setParams])

  const bills = useRows<BillSummary>(['bills', propertyId, 'summary'], () =>
    supabase.from('v_bill_summary').select('*').eq('property_id', propertyId).order('due_date', { ascending: false }))
  const generate = useMut(() => rpc<number>('generate_recurring_bills', { p_property_id: propertyId, p_until: todayISO() }), {
    invalidate: [['bills']],
    success: (n) => (n ? `${n} recurring bill${n === 1 ? '' : 's'} generated as drafts` : 'All recurring bills are up to date'),
  })

  const rows = bills.data ?? []
  const live = rows.filter((b) => b.status !== 'void')
  const outstanding = sumCents(live.map((b) => toCents(b.outstanding_total)))
  const unallocated = live.filter((b) => b.allocation_status !== 'finalized')
  const providerUnpaid = live.filter((b) => b.provider_payment_status === 'unpaid')

  const columns: Column<BillSummary>[] = [
    { key: 'title', header: 'Bill', primary: true, value: (b) => b.title, cell: (b) => (
      <div className="flex items-center gap-2.5">
        <ColorDot color={b.category_color} />
        <div className="min-w-0"><p className="truncate font-medium">{b.title}</p><p className="text-xs text-muted-foreground">{b.category_name} · {formatPeriod(b.period_start, b.period_end)}</p></div>
      </div>) },
    { key: 'due', header: 'Due', value: (b) => b.due_date, cell: (b) => {
      const d = daysUntil(b.due_date) ?? 0
      return <span className={b.provider_payment_status === 'unpaid' && b.status !== 'void' && d < 0 ? 'text-destructive' : ''}>{formatDate(b.due_date)}</span>
    } },
    { key: 'amount', header: 'Amount', align: 'right', value: (b) => toCents(b.amount), cell: (b) => <span><Money value={b.amount} />{b.is_estimate && <span className="block text-xs text-warning">estimate</span>}</span> },
    { key: 'allocation', header: 'Allocation', value: (b) => b.allocation_status, cell: (b) => <StatusBadge status={b.status === 'void' ? 'void' : b.allocation_status} label={b.status === 'void' ? 'Void' : b.allocation_status === 'none' ? 'Not allocated' : undefined} /> },
    { key: 'collection', header: 'Collected', value: (b) => b.collection_status, cell: (b) => b.allocation_status === 'finalized' ? (
      <span className="text-sm"><StatusBadge status={b.collection_status} /> <span className="text-xs text-muted-foreground"><Money value={b.collected_total} /> / <Money value={b.allocated_total} /></span></span>
    ) : <span className="text-muted-foreground">—</span>, mobileHidden: true },
    { key: 'provider', header: 'Provider', value: (b) => b.provider_payment_status, cell: (b) => <StatusBadge status={b.provider_payment_status} label={b.provider_payment_status === 'paid' ? 'Paid' : 'Unpaid'} /> },
  ]

  return (
    <div className="space-y-6">
      <PageHeader title="Bills" description="House bills, allocations to occupants and collection status."
        actions={<>
          <Button asChild size="sm" variant="outline"><Link to="/bills/recurring"><Repeat /> Recurring rules</Link></Button>
          {can('bills.manage', propertyId) && <Button size="sm" variant="outline" disabled={generate.isPending} onClick={() => generate.mutate(undefined)}><RefreshCcw className={generate.isPending ? 'animate-spin' : ''} /> Generate recurring</Button>}
          {can('bills.manage', propertyId) && <Button size="sm" onClick={() => setOpen(true)}><Plus /> Add bill</Button>}
        </>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Outstanding from occupants" value={<Money cents={outstanding} />} tone="amber" />
        <StatCard label="Awaiting allocation" value={unallocated.length} tone="blue" hint={formatMoney(sumCents(unallocated.map((b) => toCents(b.amount))))} />
        <StatCard label="Unpaid to providers" value={providerUnpaid.length} tone="red" hint={formatMoney(sumCents(providerUnpaid.map((b) => toCents(b.amount))))} />
        <StatCard label="Bills this year" value={live.filter((b) => b.period_end.slice(0, 4) === todayISO().slice(0, 4)).length} tone="teal" />
      </div>
      <DataTable
        data={rows} isLoading={bills.isLoading} error={bills.error} onRetry={() => bills.refetch()} columns={columns} rowKey={(b) => b.id}
        searchPlaceholder="Search bills, provider…" initialSort={{ key: 'due', dir: 'desc' }} onRowClick={(b) => navigate(`/bills/${b.id}`)}
        rowClassName={(b) => (b.status === 'void' ? 'opacity-60' : undefined)}
        filters={[
          { key: 'category', label: 'Category', value: (b) => b.bill_category_id, options: (categories.data ?? []).map((c) => ({ value: c.id, label: c.name })) },
          { key: 'allocation', label: 'Allocation', value: (b) => (b.status === 'void' ? 'void' : b.allocation_status), options: [...options(['none', 'draft', 'finalized'] as const), { value: 'void', label: 'Void' }] },
          { key: 'collection', label: 'Collection', value: (b) => b.collection_status, options: options(['unallocated', 'unpaid', 'partial', 'paid'] as const) },
        ]}
        toolbar={<Button size="sm" variant="outline" disabled={!rows.length} onClick={() => exportCSV({
          filename: `bills-${todayISO()}`, title: 'Bills', rows,
          columns: [
            { header: 'Title', value: (b) => b.title }, { header: 'Category', value: (b) => b.category_name }, { header: 'Period start', value: (b) => b.period_start },
            { header: 'Period end', value: (b) => b.period_end }, { header: 'Due', value: (b) => b.due_date }, { header: 'Amount', value: (b) => String(b.amount), numeric: true },
            { header: 'Allocated', value: (b) => String(b.allocated_total), numeric: true }, { header: 'Owner share', value: (b) => String(b.owner_remainder), numeric: true },
            { header: 'Collected', value: (b) => String(b.collected_total), numeric: true }, { header: 'Status', value: (b) => b.status }, { header: 'Provider', value: (b) => b.provider_payment_status },
          ],
        })}>Export CSV</Button>}
        empty={<EmptyState icon={Receipt} title="No bills yet" description="Add a bill or set up recurring rules for TNB, water, internet and more."
          action={can('bills.manage', propertyId) && <Button size="sm" onClick={() => setOpen(true)}><Plus /> Add bill</Button>} />}
      />
      <BillFormDialog open={open} onOpenChange={setOpen} onSaved={(id) => navigate(`/bills/${id}`)} />
    </div>
  )
}
