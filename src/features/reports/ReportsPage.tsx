import { useMemo, useState } from 'react'
import { Download, FileSpreadsheet, FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { BreakdownList, ChartCard, MoneyBarChart, PercentLineChart, SERIES_COLORS } from '@/components/charts/charts'
import { DataTable, type Column } from '@/components/common/DataTable'
import { Money, StatCard, StatusBadge } from '@/components/common/display'
import { PageHeader } from '@/components/common/PageHeader'
import { ErrorState, LoadingState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { endOfMonthISO, formatDate, monthsAgoISO, startOfMonthISO, todayISO } from '@/lib/dates'
import { exportCSV, exportExcel, exportPDF, type ExportSpec } from '@/lib/export'
import { titleCase } from '@/lib/format'
import { formatMoney, fromCents, sumCents, toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { MaintenanceSummary, OccupantBalanceRow, Receivable } from '@/lib/types'
import { monthlyChartRows, useCostBreakdown, useMonthlyFinancials, useOccupancyReport } from './api'
import { format } from 'date-fns'
import { parseDate } from '@/lib/dates'

const PRESETS = {
  this_month: { label: 'This month', from: () => startOfMonthISO(), to: () => endOfMonthISO() },
  last_3: { label: 'Last 3 months', from: () => monthsAgoISO(2), to: () => endOfMonthISO() },
  last_6: { label: 'Last 6 months', from: () => monthsAgoISO(5), to: () => endOfMonthISO() },
  ytd: { label: 'Year to date', from: () => `${todayISO().slice(0, 4)}-01-01`, to: () => endOfMonthISO() },
  last_12: { label: 'Last 12 months', from: () => monthsAgoISO(11), to: () => endOfMonthISO() },
  custom: { label: 'Custom range', from: () => monthsAgoISO(2), to: () => endOfMonthISO() },
} as const
type Preset = keyof typeof PRESETS

function ExportMenu<T>({ spec, disabled }: { spec: () => ExportSpec<T>; disabled?: boolean }) {
  const { can } = useAuth()
  const { propertyId } = useProperty()
  if (!can('reports.export', propertyId)) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="sm" variant="outline" disabled={disabled}><Download /> Export</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => exportPDF(spec())}><FileText /> PDF</DropdownMenuItem>
        <DropdownMenuItem onClick={() => exportExcel(spec())}><FileSpreadsheet /> Excel (.xlsx)</DropdownMenuItem>
        <DropdownMenuItem onClick={() => exportCSV(spec())}><FileText /> CSV</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default function ReportsPage() {
  const { propertyId, property } = useProperty()
  const [preset, setPreset] = useState<Preset>('last_6')
  const [custom, setCustom] = useState({ from: monthsAgoISO(2), to: endOfMonthISO() })
  const from = preset === 'custom' ? custom.from : PRESETS[preset].from()
  const to = preset === 'custom' ? custom.to : PRESETS[preset].to()
  const validRange = from <= to
  const subtitle = `${property?.name} · ${formatDate(from)} – ${formatDate(to)}`

  const monthly = useMonthlyFinancials(propertyId, from, to)
  const breakdown = useCostBreakdown(propertyId, from, to)
  const occupancy = useOccupancyReport(propertyId, from, to)
  const balances = useRows<OccupantBalanceRow>(['balances', propertyId], () => supabase.from('v_occupant_balances').select('*').eq('property_id', propertyId))
  const open = useRows<Receivable & { occupants: { full_name: string } }>(['receivables', propertyId, 'open-all'], () =>
    supabase.from('v_receivables').select('*, occupants(full_name)').eq('property_id', propertyId).gt('outstanding', 0).order('due_date'))
  const maint = useRows<MaintenanceSummary>(['maintenance', propertyId, 'report', from, to], () =>
    supabase.from('v_maintenance_summary').select('*').eq('property_id', propertyId).gte('reported_date', from).lte('reported_date', to).order('reported_date'))
  const expenseRows = useRows<{ id: string; expense_date: string; description: string; vendor: string | null; amount: string; expense_categories: { name: string } }>(['expenses', propertyId, 'report', from, to], () =>
    supabase.from('expenses').select('id, expense_date, description, vendor, amount, expense_categories(name)').eq('property_id', propertyId).eq('status', 'recorded').gte('expense_date', from).lte('expense_date', to).order('expense_date'))

  const months = monthlyChartRows(monthly.data)
  const tot = useMemo(() => ({
    bills: sumCents(months.map((m) => m.bills)), expenses: sumCents(months.map((m) => m.expenses)), house: sumCents(months.map((m) => m.house)),
    allocated: sumCents(months.map((m) => m.allocated)), owner: sumCents(months.map((m) => m.owner)), collected: sumCents(months.map((m) => m.collected)), refunds: sumCents(months.map((m) => m.refunds)),
  }), [months])
  const billCats = (breakdown.data ?? []).filter((b) => b.source === 'bill')
  const expCats = (breakdown.data ?? []).filter((b) => b.source === 'expense')
  const occRows = (occupancy.data ?? []).map((r) => ({ label: format(parseDate(r.month)!, 'MMM yy'), rate: Number(r.occupancy_rate) }))

  const today = todayISO()
  const aging = (r: Receivable) => {
    const days = Math.floor((new Date(today).getTime() - new Date(r.due_date).getTime()) / 86_400_000)
    return days <= 0 ? 'Not yet due' : days <= 30 ? '1–30 days' : days <= 60 ? '31–60 days' : '60+ days'
  }
  const agingBuckets = ['Not yet due', '1–30 days', '31–60 days', '60+ days'].map((b) => ({ label: b, value: sumCents((open.data ?? []).filter((r) => aging(r) === b).map((r) => toCents(r.outstanding))) }))

  const m = (c: number) => fromCents(c)

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" description="All figures come from the ledger. House costs, allocations and collections are reported separately — collections are never treated as income." />
      <Card className="flex-row flex-wrap items-end gap-3 p-4">
        <div className="space-y-1.5">
          <Label>Period</Label>
          <Select value={preset} onValueChange={(v) => setPreset(v as Preset)}>
            <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>{(Object.keys(PRESETS) as Preset[]).map((p) => <SelectItem key={p} value={p}>{PRESETS[p].label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {preset === 'custom' && <>
          <div className="space-y-1.5"><Label htmlFor="r-from">From</Label><Input id="r-from" type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} /></div>
          <div className="space-y-1.5"><Label htmlFor="r-to">To</Label><Input id="r-to" type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} /></div>
        </>}
        <p className="pb-2 text-sm text-muted-foreground">{validRange ? subtitle : <span className="text-destructive">“From” must be before “To”.</span>}</p>
      </Card>

      {!validRange ? null : (
        <Tabs defaultValue="income">
          <TabsList className="w-full justify-start overflow-x-auto">
            <TabsTrigger value="income">Collections</TabsTrigger>
            <TabsTrigger value="expenses">Expenses</TabsTrigger>
            <TabsTrigger value="outstanding">Outstanding</TabsTrigger>
            <TabsTrigger value="categories">Bill categories</TabsTrigger>
            <TabsTrigger value="occupants">Occupant balances</TabsTrigger>
            <TabsTrigger value="occupancy">Occupancy</TabsTrigger>
            <TabsTrigger value="maintenance">Maintenance</TabsTrigger>
          </TabsList>

          <TabsContent value="income" className="mt-4 space-y-4">
            {monthly.error ? <ErrorState error={monthly.error} /> : monthly.isLoading ? <LoadingState /> : <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="House costs" value={<Money cents={tot.house} />} tone="blue" hint={`Bills ${formatMoney(tot.bills)} · Expenses ${formatMoney(tot.expenses)}`} />
                <StatCard label="Allocated to occupants" value={<Money cents={tot.allocated} />} tone="amber" hint={`Owner share ${formatMoney(tot.owner)}`} />
                <StatCard label="Collected" value={<Money cents={tot.collected} />} tone="green" hint={`Refunds ${formatMoney(tot.refunds)}`} />
                <StatCard label="Collection rate" value={tot.allocated ? `${Math.round((tot.collected / tot.allocated) * 100)}%` : '—'} tone="teal" hint="Collected ÷ allocated" />
              </div>
              <ChartCard title="Allocated vs collected" labelKey="label" data={months} format={(v) => formatMoney(v)} empty={months.every((x) => !x.allocated && !x.collected)}
                series={[{ key: 'allocated', label: 'Allocated', color: SERIES_COLORS[2] }, { key: 'collected', label: 'Collected', color: SERIES_COLORS[3] }]}
                action={<ExportMenu spec={() => ({
                  filename: `collections-${from}-${to}`, title: 'Income & collections', subtitle, rows: months,
                  columns: [
                    { header: 'Month', value: (r) => r.label }, { header: 'Bill costs', value: (r) => m(r.bills), numeric: true }, { header: 'Expenses', value: (r) => m(r.expenses), numeric: true },
                    { header: 'House costs', value: (r) => m(r.house), numeric: true }, { header: 'Allocated', value: (r) => m(r.allocated), numeric: true }, { header: 'Owner share', value: (r) => m(r.owner), numeric: true },
                    { header: 'Collected', value: (r) => m(r.collected), numeric: true }, { header: 'Refunds', value: (r) => m(r.refunds), numeric: true },
                  ],
                  totals: ['Total', m(tot.bills), m(tot.expenses), m(tot.house), m(tot.allocated), m(tot.owner), m(tot.collected), m(tot.refunds)],
                })} />}>
                <MoneyBarChart data={months} labelKey="label" series={[{ key: 'allocated', label: 'Allocated', color: SERIES_COLORS[2] }, { key: 'collected', label: 'Collected', color: SERIES_COLORS[3] }]} />
              </ChartCard>
            </>}
          </TabsContent>

          <TabsContent value="expenses" className="mt-4 space-y-4">
            <div className="grid gap-4 lg:grid-cols-2">
              <ChartCard title="House costs by month" labelKey="label" data={months} format={(v) => formatMoney(v)} empty={months.every((x) => !x.house)}
                series={[{ key: 'bills', label: 'Bills', color: SERIES_COLORS[0] }, { key: 'expenses', label: 'Expenses', color: SERIES_COLORS[1] }]}>
                <MoneyBarChart data={months} labelKey="label" stacked series={[{ key: 'bills', label: 'Bills', color: SERIES_COLORS[0] }, { key: 'expenses', label: 'Expenses', color: SERIES_COLORS[1] }]} />
              </ChartCard>
              <Card className="gap-3 p-5"><h3 className="text-sm font-semibold">Expense categories</h3>
                <BreakdownList items={expCats.map((c) => ({ label: c.category, value: toCents(c.total), color: c.color, meta: `${c.item_count} items` }))} /></Card>
            </div>
            <DataTable data={expenseRows.data} isLoading={expenseRows.isLoading} rowKey={(e) => e.id} initialSort={{ key: 'date', dir: 'asc' }}
              columns={[
                { key: 'date', header: 'Date', value: (e) => e.expense_date, cell: (e) => formatDate(e.expense_date) }, { key: 'desc', header: 'Description', primary: true, value: (e) => e.description },
                { key: 'cat', header: 'Category', value: (e) => e.expense_categories.name }, { key: 'vendor', header: 'Vendor', value: (e) => e.vendor ?? '' },
                { key: 'amount', header: 'Amount', align: 'right', value: (e) => toCents(e.amount), cell: (e) => <Money value={e.amount} /> },
              ]}
              footer={(f) => <div className="flex justify-between"><span>Total</span><Money cents={sumCents(f.map((e) => toCents(e.amount)))} className="font-semibold" /></div>}
              toolbar={<ExportMenu disabled={!expenseRows.data?.length} spec={() => ({
                filename: `expenses-${from}-${to}`, title: 'Expenses', subtitle, rows: expenseRows.data ?? [],
                columns: [{ header: 'Date', value: (e) => e.expense_date }, { header: 'Description', value: (e) => e.description }, { header: 'Category', value: (e) => e.expense_categories.name }, { header: 'Vendor', value: (e) => e.vendor }, { header: 'Amount', value: (e) => String(e.amount), numeric: true }],
                totals: ['Total', '', '', '', m(sumCents((expenseRows.data ?? []).map((e) => toCents(e.amount))))],
              })} />} />
          </TabsContent>

          <TabsContent value="outstanding" className="mt-4 space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {agingBuckets.map((b, i) => <StatCard key={b.label} label={b.label} value={<Money cents={b.value} />} tone={i === 0 ? 'blue' : i === 1 ? 'amber' : 'red'} />)}
            </div>
            <DataTable data={open.data} isLoading={open.isLoading} error={open.error} rowKey={(r) => r.receivable_id} initialSort={{ key: 'due', dir: 'asc' }} searchPlaceholder="Search occupant, item…"
              columns={[
                { key: 'occ', header: 'Occupant', primary: true, value: (r) => r.occupants.full_name }, { key: 'item', header: 'Item', value: (r) => r.description },
                { key: 'due', header: 'Due', value: (r) => r.due_date, cell: (r) => formatDate(r.due_date) }, { key: 'age', header: 'Age', value: (r) => aging(r) },
                { key: 'out', header: 'Outstanding', align: 'right', value: (r) => toCents(r.outstanding), cell: (r) => <Money value={r.outstanding} className="font-medium" /> },
              ]}
              filters={[{ key: 'age', label: 'Age', value: (r) => aging(r), options: agingBuckets.map((b) => ({ value: b.label, label: b.label })) }]}
              footer={(f) => <div className="flex justify-between"><span>Total outstanding</span><Money cents={sumCents(f.map((r) => toCents(r.outstanding)))} className="font-semibold" /></div>}
              toolbar={<ExportMenu disabled={!open.data?.length} spec={() => ({
                filename: `outstanding-${today}`, title: 'Outstanding balances', subtitle: `${property?.name} · as of ${formatDate(today)}`, rows: open.data ?? [],
                columns: [{ header: 'Occupant', value: (r) => r.occupants.full_name }, { header: 'Item', value: (r) => r.description }, { header: 'Due', value: (r) => r.due_date }, { header: 'Age', value: (r) => aging(r) }, { header: 'Outstanding', value: (r) => String(r.outstanding), numeric: true }],
                totals: ['Total', '', '', '', m(sumCents((open.data ?? []).map((r) => toCents(r.outstanding))))],
              })} />} />
          </TabsContent>

          <TabsContent value="categories" className="mt-4">
            <Card className="gap-4 p-5">
              <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Bills by category</h3>
                <ExportMenu disabled={!billCats.length} spec={() => ({
                  filename: `bill-categories-${from}-${to}`, title: 'Bills by category', subtitle, rows: billCats,
                  columns: [{ header: 'Category', value: (c) => c.category }, { header: 'Bills', value: (c) => c.item_count }, { header: 'Total', value: (c) => String(c.total), numeric: true }],
                  totals: ['Total', billCats.reduce((a, c) => a + Number(c.item_count), 0), m(sumCents(billCats.map((c) => toCents(c.total))))],
                })} /></div>
              {breakdown.isLoading ? <LoadingState rows={4} /> : <BreakdownList items={billCats.map((c) => ({ label: c.category, value: toCents(c.total), color: c.color, meta: `${c.item_count} bills` }))} />}
            </Card>
          </TabsContent>

          <TabsContent value="occupants" className="mt-4">
            <DataTable data={balances.data} isLoading={balances.isLoading} error={balances.error} rowKey={(b) => b.occupant_id} initialSort={{ key: 'out', dir: 'desc' }}
              columns={[
                { key: 'name', header: 'Occupant', primary: true, value: (b) => b.full_name }, { key: 'status', header: 'Status', value: (b) => b.status, cell: (b) => <StatusBadge status={b.status} /> },
                { key: 'charged', header: 'Charged', align: 'right', value: (b) => toCents(b.total_charged), cell: (b) => <Money value={b.total_charged} /> },
                { key: 'paid', header: 'Paid', align: 'right', value: (b) => toCents(b.total_paid), cell: (b) => <Money value={b.total_paid} /> },
                { key: 'out', header: 'Outstanding', align: 'right', value: (b) => toCents(b.outstanding), cell: (b) => <Money value={b.outstanding} className="font-medium" /> },
                { key: 'credit', header: 'Credit', align: 'right', value: (b) => toCents(b.credit_balance), cell: (b) => <Money value={b.credit_balance} muted /> },
              ] satisfies Column<OccupantBalanceRow>[]}
              toolbar={<ExportMenu disabled={!balances.data?.length} spec={() => ({
                filename: `occupant-balances-${today}`, title: 'Occupant balances', subtitle: `${property?.name} · as of ${formatDate(today)}`, rows: balances.data ?? [],
                columns: [{ header: 'Occupant', value: (b) => b.full_name }, { header: 'Status', value: (b) => b.status }, { header: 'Charged', value: (b) => String(b.total_charged), numeric: true }, { header: 'Paid', value: (b) => String(b.total_paid), numeric: true }, { header: 'Outstanding', value: (b) => String(b.outstanding), numeric: true }, { header: 'Credit', value: (b) => String(b.credit_balance), numeric: true }],
              })} />} />
          </TabsContent>

          <TabsContent value="occupancy" className="mt-4">
            <ChartCard title="Occupancy rate" description="Occupied place-days ÷ available place-days" labelKey="label" data={occRows} format={(v) => `${v}%`} empty={!occRows.length}
              series={[{ key: 'rate', label: 'Occupancy', color: SERIES_COLORS[0] }]}
              action={<ExportMenu disabled={!occRows.length} spec={() => ({
                filename: `occupancy-${from}-${to}`, title: 'Occupancy', subtitle, rows: occupancy.data ?? [],
                columns: [{ header: 'Month', value: (r) => r.month }, { header: 'Available place-days', value: (r) => String(r.room_days), numeric: true }, { header: 'Occupied days', value: (r) => String(r.occupied_days), numeric: true }, { header: 'Rate %', value: (r) => String(r.occupancy_rate), numeric: true }],
              })} />}>
              <PercentLineChart data={occRows} labelKey="label" series={[{ key: 'rate', label: 'Occupancy', color: SERIES_COLORS[0] }]} />
            </ChartCard>
          </TabsContent>

          <TabsContent value="maintenance" className="mt-4">
            <DataTable data={maint.data} isLoading={maint.isLoading} error={maint.error} rowKey={(r) => r.id} initialSort={{ key: 'date', dir: 'asc' }}
              columns={[
                { key: 'title', header: 'Issue', primary: true, value: (r) => r.title }, { key: 'date', header: 'Reported', value: (r) => r.reported_date, cell: (r) => formatDate(r.reported_date) },
                { key: 'cat', header: 'Category', value: (r) => titleCase(r.category) }, { key: 'status', header: 'Status', value: (r) => r.status, cell: (r) => <StatusBadge status={r.status} /> },
                { key: 'est', header: 'Estimate', align: 'right', value: (r) => toCents(r.cost_estimate), cell: (r) => (r.cost_estimate ? <Money value={r.cost_estimate} /> : '—') },
                { key: 'act', header: 'Actual', align: 'right', value: (r) => toCents(r.actual_cost), cell: (r) => <Money value={r.actual_cost} className="font-medium" /> },
              ]}
              footer={(f) => <div className="flex justify-between"><span>Total actual cost</span><Money cents={sumCents(f.map((r) => toCents(r.actual_cost)))} className="font-semibold" /></div>}
              toolbar={<ExportMenu disabled={!maint.data?.length} spec={() => ({
                filename: `maintenance-costs-${from}-${to}`, title: 'Maintenance costs', subtitle, rows: maint.data ?? [],
                columns: [{ header: 'Issue', value: (r) => r.title }, { header: 'Reported', value: (r) => r.reported_date }, { header: 'Category', value: (r) => r.category }, { header: 'Status', value: (r) => r.status }, { header: 'Estimate', value: (r) => (r.cost_estimate ? String(r.cost_estimate) : ''), numeric: true }, { header: 'Actual', value: (r) => String(r.actual_cost), numeric: true }],
                totals: ['Total', '', '', '', m(sumCents((maint.data ?? []).map((r) => toCents(r.cost_estimate)))), m(sumCents((maint.data ?? []).map((r) => toCents(r.actual_cost))))],
              })} />} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}
