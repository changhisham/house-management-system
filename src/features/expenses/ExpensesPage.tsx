import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, ShoppingBag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable, type Column } from '@/components/common/DataTable'
import { PageHeader } from '@/components/common/PageHeader'
import { ColorDot, Money, Stats, StatusBadge } from '@/components/common/display'
import { EmptyState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDate, startOfMonthISO } from '@/lib/dates'
import { toCents } from '@/lib/money'
import type { Expense } from '@/lib/types'
import { useExpenses } from '@/features/finance/api'
import { ExpenseForm } from './ExpenseForm'

export default function ExpensesPage() {
  const expenses = useExpenses()
  const { memberName, me } = useHousehold()
  const navigate = useNavigate()
  const online = useOnline()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (params.get('new') === '1') {
      setOpen(true)
      params.delete('new')
      setParams(params, { replace: true })
    }
  }, [params, setParams])

  const stats = useMemo(() => {
    const live = (expenses.data ?? []).filter((e) => e.status === 'recorded')
    const month = live.filter((e) => e.spent_on >= startOfMonthISO())
    return {
      monthCents: month.reduce((a, e) => a + toCents(e.amount), 0),
      monthCount: month.length,
      mineCents: month.filter((e) => e.paid_by_member_id === me?.id).reduce((a, e) => a + toCents(e.amount), 0),
      owedCents: live.reduce((a, e) => a + toCents(e.outstanding_to_payer), 0),
    }
  }, [expenses.data, me?.id])

  const categories = useMemo(() => [...new Map((expenses.data ?? []).map((e) => [e.category_id, e.category_name])).entries()], [expenses.data])
  const payers = useMemo(() => [...new Set((expenses.data ?? []).map((e) => e.paid_by_member_id))], [expenses.data])

  const columns: Column<Expense>[] = [
    {
      key: 'desc', header: 'Expense', primary: true, value: (e) => `${e.description} ${e.merchant ?? ''}`,
      cell: (e) => (
        <div className="flex items-center gap-2.5">
          <ColorDot color={e.category_color} />
          <div className="min-w-0">
            <p className="truncate font-medium">{e.description}</p>
            <p className="truncate text-xs text-muted-foreground">{e.merchant ?? e.category_name}</p>
          </div>
        </div>
      ),
    },
    { key: 'date', header: 'Date', value: (e) => e.spent_on, cell: (e) => formatDate(e.spent_on, 'EEE d MMM') },
    { key: 'payer', header: 'Paid by', value: (e) => memberName(e.paid_by_member_id) },
    { key: 'amount', header: 'Amount', align: 'right', value: (e) => toCents(e.amount), cell: (e) => <Money value={e.amount} className="font-medium" /> },
    { key: 'owed', header: 'Still owed', align: 'right', value: (e) => toCents(e.outstanding_to_payer), cell: (e) => (e.status === 'void' ? '—' : <Money value={e.outstanding_to_payer} muted />) },
    { key: 'status', header: 'Status', value: (e) => (e.status === 'void' ? 'void' : toCents(e.outstanding_to_payer) === 0 ? 'settled' : 'open'), cell: (e) => <StatusBadge status={e.status === 'void' ? 'void' : toCents(e.outstanding_to_payer) === 0 ? 'settled' : 'open'} label={e.status !== 'void' && toCents(e.outstanding_to_payer) > 0 ? 'Owing' : undefined} />, mobileHidden: true },
  ]

  return (
    <>
      <PageHeader
        title="Shared Expenses"
        description="Things bought for the house. Whoever paid is owed back automatically."
        actions={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Add expense</Button>}
      />
      <Stats
        items={[
          { label: 'This month', value: <Money cents={stats.monthCents} />, hint: `${stats.monthCount} purchase${stats.monthCount === 1 ? '' : 's'}` },
          { label: 'You paid this month', value: <Money cents={stats.mineCents} />, hint: 'Before housemates pay you back' },
          { label: 'Still owed to payers', value: <Money cents={stats.owedCents} />, hint: 'Across all expenses' },
        ]}
      />
      <DataTable
        data={expenses.data}
        isLoading={expenses.isLoading}
        error={expenses.error}
        onRetry={() => expenses.refetch()}
        columns={columns}
        rowKey={(e) => e.id}
        onRowClick={(e) => navigate(`/expenses/${e.id}`)}
        searchPlaceholder="Search expenses"
        initialSort={{ key: 'date', dir: 'desc' }}
        rowClassName={(e) => (e.status === 'void' ? 'opacity-55' : undefined)}
        pageSize={25}
        groupBy={{ label: (e) => formatDate(e.spent_on, 'MMMM yyyy'), summary: (rows) => <Money cents={rows.filter((e) => e.status === 'recorded').reduce((a, e) => a + toCents(e.amount), 0)} /> }}
        filters={[
          { key: 'cat', label: 'Categories', options: categories.map(([value, label]) => ({ value, label })), value: (e) => e.category_id },
          { key: 'payer', label: 'Payers', options: payers.map((p) => ({ value: p, label: memberName(p) })), value: (e) => e.paid_by_member_id },
          { key: 'status', label: 'Statuses', options: [{ value: 'recorded', label: 'Active' }, { value: 'void', label: 'Void' }], value: (e) => e.status },
        ]}
        footer={(rows) => {
          const live = rows.filter((r) => r.status === 'recorded')
          return <span className="text-muted-foreground">{live.length} shown, <Money cents={live.reduce((a, r) => a + toCents(r.amount), 0)} className="font-medium text-foreground" /></span>
        }}
        empty={<EmptyState icon={ShoppingBag} title="No shared expenses yet" description="Bought groceries or cleaning stuff for the house? Add it so everyone chips in." action={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Add expense</Button>} />}
      />
      <ExpenseForm open={open} onOpenChange={setOpen} onSaved={(id) => navigate(`/expenses/${id}`)} />
    </>
  )
}
