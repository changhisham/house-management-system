import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Receipt } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable, type Column } from '@/components/common/DataTable'
import { PageHeader } from '@/components/common/PageHeader'
import { ColorDot, Money, Stats, StatusBadge } from '@/components/common/display'
import { EmptyState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { daysUntil, formatDate, formatPeriod } from '@/lib/dates'
import { toCents } from '@/lib/money'
import type { Bill } from '@/lib/types'
import { useAwaitingRuns, useBills } from '@/features/finance/api'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { BillForm } from './BillForm'
import { BillsToEnter, RepeatingBills } from './Recurring'

export function dueLabel(b: Pick<Bill, 'due_date' | 'status'>) {
  if (b.status !== 'unpaid' || !b.due_date) return null
  const d = daysUntil(b.due_date)!
  if (d < 0) return <span className="text-destructive">{-d} day{d === -1 ? '' : 's'} overdue</span>
  if (d === 0) return <span className="text-warning">Due today</span>
  if (d <= 7) return <span className="text-warning">In {d} day{d === 1 ? '' : 's'}</span>
  return null
}

/** Soonest unpaid bill first, newest paid bill first, when sorted downwards. */
function dueRank(b: Bill) {
  if (!b.due_date) return -Infinity
  const day = Date.parse(b.due_date) / 86_400_000
  return b.status === 'unpaid' ? -day : day
}

const GROUP: Record<string, string> = { unpaid: 'To pay', paid: 'Paid', void: 'Void' }

export default function BillsPage() {
  const bills = useBills()
  const { memberName } = useHousehold()
  const navigate = useNavigate()
  const online = useOnline()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState(false)
  const awaiting = useAwaitingRuns()
  const tab = params.get('tab') === 'repeating' ? 'repeating' : 'bills'

  useEffect(() => {
    if (params.get('new') === '1') {
      setOpen(true)
      params.delete('new')
      setParams(params, { replace: true })
    }
  }, [params, setParams])

  const stats = useMemo(() => {
    const rows = bills.data ?? []
    const unpaid = rows.filter((b) => b.status === 'unpaid')
    return {
      unpaidCount: unpaid.length,
      unpaidCents: unpaid.reduce((a, b) => a + toCents(b.amount), 0),
      overdue: unpaid.filter((b) => b.due_date && daysUntil(b.due_date)! < 0).length,
      owedCents: rows.filter((b) => b.status === 'paid').reduce((a, b) => a + toCents(b.outstanding_to_payer), 0),
    }
  }, [bills.data])

  const categories = useMemo(() => [...new Map((bills.data ?? []).map((b) => [b.category_id, b.category_name])).entries()], [bills.data])

  const columns: Column<Bill>[] = [
    {
      key: 'title', header: 'Bill', primary: true, value: (b) => `${b.title} ${b.provider ?? ''}`,
      cell: (b) => (
        <div className="flex items-center gap-2.5">
          <ColorDot color={b.category_color} />
          <div className="min-w-0">
            <p className="truncate font-medium">{b.title}</p>
            <p className="truncate text-xs text-muted-foreground">{b.provider ?? b.category_name}</p>
          </div>
        </div>
      ),
    },
    { key: 'period', header: 'Period', value: (b) => b.billing_start ?? '', cell: (b) => (b.billing_start && b.billing_end ? formatPeriod(b.billing_start, b.billing_end) : '—'), mobileHidden: true },
    { key: 'due', header: 'Due', value: dueRank, cell: (b) => <span className="whitespace-nowrap">{formatDate(b.due_date)} <span className="block text-xs">{dueLabel(b)}</span></span> },
    { key: 'amount', header: 'Amount', align: 'right', value: (b) => toCents(b.amount), cell: (b) => <Money value={b.amount} className="font-medium" /> },
    { key: 'payer', header: 'Paid by', value: (b) => (b.paid_by_member_id ? memberName(b.paid_by_member_id) : ''), cell: (b) => (b.paid_by_member_id ? memberName(b.paid_by_member_id) : <span className="text-muted-foreground">Not yet</span>) },
    {
      key: 'owed', header: 'Still owed', align: 'right', value: (b) => toCents(b.outstanding_to_payer),
      cell: (b) => (b.status === 'paid' ? <Money value={b.outstanding_to_payer} muted /> : <span className="text-muted-foreground">—</span>),
    },
    { key: 'status', header: 'Status', mobileHidden: true, value: (b) => b.status, cell: (b) => <StatusBadge status={b.status} /> },
  ]

  return (
    <>
      <PageHeader
        title="Bills & Utilities"
        description="One of you pays the provider, the others pay them back."
        actions={
          <Button onClick={() => setOpen(true)} disabled={!online}>
            <Plus /> Add bill
          </Button>
        }
      />
      <Stats
        items={[
          { label: 'To pay', value: <Money cents={stats.unpaidCents} />, hint: stats.unpaidCount ? `${stats.unpaidCount} unpaid bill${stats.unpaidCount === 1 ? '' : 's'}` : 'Every bill is paid' },
          { label: 'Overdue', value: stats.overdue || 'None', hint: stats.overdue ? 'Pay these first' : undefined, tone: stats.overdue ? 'destructive' : undefined },
          { label: 'Owed back to whoever paid', value: <Money cents={stats.owedCents} />, hint: 'From paid bills' },
        ]}
      />
      <Tabs value={tab} onValueChange={(t) => setParams(t === 'bills' ? {} : { tab: t }, { replace: true })}>
        <TabsList className="mb-3">
          <TabsTrigger value="bills">Bills</TabsTrigger>
          <TabsTrigger value="repeating">Repeating{awaiting.data?.length ? ` (${awaiting.data.length} to enter)` : ''}</TabsTrigger>
        </TabsList>
        <TabsContent value="repeating"><RepeatingBills /></TabsContent>
        <TabsContent value="bills" className="space-y-6">
      <BillsToEnter compact />
      <DataTable
        data={bills.data}
        isLoading={bills.isLoading}
        error={bills.error}
        onRetry={() => bills.refetch()}
        columns={columns}
        rowKey={(b) => b.id}
        onRowClick={(b) => navigate(`/bills/${b.id}`)}
        searchPlaceholder="Search bills"
        initialSort={{ key: 'due', dir: 'desc' }}
        rowClassName={(b) => (b.status === 'void' ? 'opacity-55' : undefined)}
        groupBy={{ label: (b) => GROUP[b.status] ?? b.status, order: ['To pay', 'Paid', 'Void'], summary: (rows) => <Money cents={rows.reduce((a, b) => a + toCents(b.amount), 0)} /> }}
        filters={[
          { key: 'status', label: 'Statuses', options: [{ value: 'unpaid', label: 'Unpaid' }, { value: 'paid', label: 'Paid' }, { value: 'void', label: 'Void' }], value: (b) => b.status },
          { key: 'cat', label: 'Categories', options: categories.map(([value, label]) => ({ value, label })), value: (b) => b.category_id },
        ]}
        empty={
          <EmptyState
            icon={Receipt}
            title="No bills yet"
            description="Add your first utility bill: TNB, water, internet or sewerage. Bills that come every month can repeat automatically (Repeating tab)."
            action={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Add bill</Button>}
          />
        }
      />
        </TabsContent>
      </Tabs>
      <BillForm open={open} onOpenChange={setOpen} onSaved={(id) => navigate(`/bills/${id}`)} />
    </>
  )
}
