import { Link } from 'react-router-dom'
import { AlertCircle, ArrowRight, BedDouble, CalendarClock, CircleDollarSign, CreditCard, ListChecks, Plus, Receipt, Wallet, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ChartCard, MoneyBarChart, SERIES_COLORS, BreakdownList } from '@/components/charts/charts'
import { ColorDot, Money, StatCard, StatusBadge } from '@/components/common/display'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { addDaysISO, daysUntil, endOfMonthISO, formatDate, formatRelative, monthsAgoISO, todayISO } from '@/lib/dates'
import { titleCase } from '@/lib/format'
import { formatMoney, sumCents, toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { AuditLog, BillSummary, MaintenanceRequest, OccupantBalanceRow, RoomOccupancyRow, Task } from '@/lib/types'
import { monthlyChartRows, useCostBreakdown, useMonthlyFinancials } from '../reports/api'

export default function DashboardPage() {
  const { propertyId, property } = useProperty()
  const { can, profile } = useAuth()
  const today = todayISO()
  const from = monthsAgoISO(5)
  const to = endOfMonthISO()
  const canFinance = can('bills.view', propertyId) && can('payments.view', propertyId)

  const monthly = useMonthlyFinancials(propertyId, from, to)
  const breakdown = useCostBreakdown(propertyId, monthsAgoISO(2), to)
  const balances = useRows<OccupantBalanceRow>(['balances', propertyId], () =>
    supabase.from('v_occupant_balances').select('*').eq('property_id', propertyId), canFinance)
  const rooms = useRows<RoomOccupancyRow>(['rooms', propertyId, 'occupancy'], () => supabase.from('v_room_occupancy').select('*').eq('property_id', propertyId))
  const upcoming = useRows<BillSummary>(['bills', propertyId, 'upcoming'], () =>
    supabase.from('v_bill_summary').select('*').eq('property_id', propertyId).neq('status', 'void')
      .or('provider_payment_status.eq.unpaid,collection_status.in.(unpaid,partial,unallocated)')
      .lte('due_date', addDaysISO(today, 21)).order('due_date').limit(6), can('bills.view', propertyId))
  const tasks = useRows<Task>(['tasks', propertyId, 'dashboard'], () =>
    supabase.from('tasks').select('*').eq('property_id', propertyId).in('status', ['todo', 'in_progress', 'blocked'])
      .order('due_date', { ascending: true, nullsFirst: false }).limit(6), can('tasks.view', propertyId))
  const maintenance = useRows<MaintenanceRequest>(['maintenance', propertyId, 'open'], () =>
    supabase.from('maintenance_requests').select('id,title,priority,status,scheduled_date').eq('property_id', propertyId)
      .not('status', 'in', '(completed,cancelled)'), can('maintenance.view', propertyId))
  const activity = useRows<AuditLog>(['audit', propertyId, 'recent'], () =>
    supabase.from('audit_logs').select('id,occurred_at,actor_email,entity_type,action,reason').eq('property_id', propertyId)
      .order('occurred_at', { ascending: false }).limit(8), can('audit.view', propertyId))

  const months = monthlyChartRows(monthly.data)
  const thisMonth = months[months.length - 1]
  const outstanding = sumCents((balances.data ?? []).map((b) => toCents(b.outstanding)))
  const overdue = sumCents((balances.data ?? []).map((b) => toCents(b.overdue)))
  const credit = sumCents((balances.data ?? []).map((b) => toCents(b.credit_balance)))
  const activeRooms = (rooms.data ?? []).filter((r) => r.status !== 'inactive')
  const capacity = activeRooms.reduce((a, r) => a + r.max_occupants, 0)
  const occupied = activeRooms.reduce((a, r) => a + r.current_occupants, 0)
  const vacant = activeRooms.filter((r) => r.occupancy_status === 'vacant').length
  const debtors = (balances.data ?? []).filter((b) => toCents(b.outstanding) > 0).sort((a, b) => toCents(b.outstanding) - toCents(a.outstanding))

  const greeting = (() => {
    const h = new Date().getHours()
    return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
  })()

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${greeting}${profile?.full_name ? `, ${profile.full_name.split(' ')[0]}` : ''}`}
        description={`${property?.name} · ${formatDate(today, 'EEEE, d MMMM yyyy')}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {can('payments.manage', propertyId) && (
              <Button asChild size="sm">
                <Link to="/payments?new=1"><CreditCard /> Record payment</Link>
              </Button>
            )}
            {can('bills.manage', propertyId) && (
              <Button asChild size="sm" variant="outline">
                <Link to="/bills?new=1"><Receipt /> Add bill</Link>
              </Button>
            )}
            {can('expenses.manage', propertyId) && (
              <Button asChild size="sm" variant="outline">
                <Link to="/expenses?new=1"><Wallet /> Add expense</Link>
              </Button>
            )}
            {can('maintenance.manage', propertyId) && (
              <Button asChild size="sm" variant="outline">
                <Link to="/maintenance?new=1"><Wrench /> Report issue</Link>
              </Button>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {canFinance ? (
          <>
            <StatCard label="Collected this month" icon={CircleDollarSign} tone="green"
              value={monthly.isLoading ? '…' : <Money cents={thisMonth?.collected ?? 0} />}
              hint={thisMonth?.refunds ? `${formatMoney(thisMonth.refunds)} refunded` : 'From occupants, net of reversals'} />
            <StatCard label="Outstanding" icon={AlertCircle} tone={overdue > 0 ? 'red' : 'amber'}
              value={balances.isLoading ? '…' : <Money cents={outstanding} />}
              hint={overdue > 0 ? <span className="text-destructive">{formatMoney(overdue)} overdue</span> : credit > 0 ? `${formatMoney(credit)} occupant credit` : 'Nothing overdue'} />
            <StatCard label="House costs this month" icon={Wallet} tone="blue"
              value={monthly.isLoading ? '…' : <Money cents={thisMonth?.house ?? 0} />}
              hint={thisMonth ? `Bills ${formatMoney(thisMonth.bills)} · Expenses ${formatMoney(thisMonth.expenses)}` : undefined} />
          </>
        ) : null}
        <StatCard label="Occupancy" icon={BedDouble} tone="teal"
          value={rooms.isLoading ? '…' : `${capacity ? Math.round((occupied / capacity) * 100) : 0}%`}
          hint={`${occupied}/${capacity} places filled · ${vacant} vacant room${vacant === 1 ? '' : 's'}`} />
      </div>

      {canFinance && (
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="grid gap-4 md:grid-cols-2 xl:col-span-2">
            {monthly.error ? (
              <ErrorState error={monthly.error} onRetry={() => monthly.refetch()} className="md:col-span-2" />
            ) : (
              <>
                <ChartCard title="House costs" description="Bills and expenses by month (last 6 months)" labelKey="label" data={months}
                  format={(v) => formatMoney(v)} empty={!monthly.isLoading && months.every((m) => m.house === 0)}
                  series={[{ key: 'bills', label: 'Bills', color: SERIES_COLORS[0] }, { key: 'expenses', label: 'Expenses', color: SERIES_COLORS[1] }]}>
                  <MoneyBarChart data={months} labelKey="label" stacked
                    series={[{ key: 'bills', label: 'Bills', color: SERIES_COLORS[0] }, { key: 'expenses', label: 'Expenses', color: SERIES_COLORS[1] }]} />
                </ChartCard>
                <ChartCard title="Allocated vs collected" description="Charged to occupants vs cash received" labelKey="label" data={months}
                  format={(v) => formatMoney(v)} empty={!monthly.isLoading && months.every((m) => m.allocated === 0 && m.collected === 0)}
                  series={[{ key: 'allocated', label: 'Allocated', color: SERIES_COLORS[2] }, { key: 'collected', label: 'Collected', color: SERIES_COLORS[3] }]}>
                  <MoneyBarChart data={months} labelKey="label"
                    series={[{ key: 'allocated', label: 'Allocated', color: SERIES_COLORS[2] }, { key: 'collected', label: 'Collected', color: SERIES_COLORS[3] }]} />
                </ChartCard>
              </>
            )}
          </div>
          <Card className="gap-3 p-4 sm:p-5">
            <div>
              <h3 className="text-sm font-semibold">Where the money goes</h3>
              <p className="text-xs text-muted-foreground">Bills & expenses, last 3 months</p>
            </div>
            {breakdown.isLoading ? <LoadingState rows={4} /> : (
              <BreakdownList items={(breakdown.data ?? []).slice(0, 7).map((b) => ({ label: b.category, value: toCents(b.total), color: b.color, meta: b.source === 'bill' ? 'bill' : 'expense' }))} />
            )}
          </Card>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        {can('bills.view', propertyId) && (
          <Panel title="Upcoming & unsettled bills" icon={CalendarClock} to="/bills">
            {upcoming.isLoading ? <LoadingState rows={3} /> : !upcoming.data?.length ? (
              <EmptyState title="No bills due soon" className="border-none py-6" />
            ) : (
              <ul className="divide-y">
                {upcoming.data.map((b) => {
                  const d = daysUntil(b.due_date) ?? 0
                  return (
                    <li key={b.id}>
                      <Link to={`/bills/${b.id}`} className="flex items-center gap-3 py-2.5 hover:opacity-80">
                        <ColorDot color={b.category_color} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{b.title}</p>
                          <p className={d < 0 ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                            {d < 0 ? `${-d}d overdue` : d === 0 ? 'Due today' : `Due in ${d}d`} · {titleCase(b.collection_status)}
                          </p>
                        </div>
                        <Money value={b.amount} className="text-sm font-medium" />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </Panel>
        )}

        {canFinance && (
          <Panel title="Occupant balances" icon={CircleDollarSign} to="/occupants">
            {balances.isLoading ? <LoadingState rows={3} /> : !debtors.length ? (
              <EmptyState title="Everyone is settled up" className="border-none py-6" />
            ) : (
              <ul className="divide-y">
                {debtors.slice(0, 6).map((b) => (
                  <li key={b.occupant_id}>
                    <Link to={`/occupants/${b.occupant_id}`} className="flex items-center justify-between gap-3 py-2.5 hover:opacity-80">
                      <span className="truncate text-sm font-medium">{b.full_name}</span>
                      <span className="text-right">
                        <Money value={b.outstanding} className="block text-sm font-medium" />
                        {toCents(b.overdue) > 0 && <span className="text-xs text-destructive">{formatMoney(toCents(b.overdue))} overdue</span>}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        {can('tasks.view', propertyId) && (
          <Panel title="Tasks & chores" icon={ListChecks} to="/tasks"
            extra={maintenance.data?.length ? <span className="text-xs text-muted-foreground">{maintenance.data.length} open repairs</span> : null}>
            {tasks.isLoading ? <LoadingState rows={3} /> : !tasks.data?.length ? (
              <EmptyState title="No open tasks" className="border-none py-6"
                action={can('tasks.manage', propertyId) ? <Button asChild size="sm" variant="outline"><Link to="/tasks?new=1"><Plus /> New task</Link></Button> : undefined} />
            ) : (
              <ul className="divide-y">
                {tasks.data.map((t) => {
                  const d = daysUntil(t.due_date)
                  return (
                    <li key={t.id} className="flex items-center gap-3 py-2.5">
                      <StatusBadge status={t.priority} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{t.title}</p>
                        <p className={d !== null && d < 0 ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                          {t.due_date ? (d! < 0 ? `Overdue · ${formatDate(t.due_date)}` : `Due ${formatDate(t.due_date)}`) : 'No due date'}
                        </p>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </Panel>
        )}
      </div>

      {can('audit.view', propertyId) && (
        <Panel title="Recent activity" to="/activity">
          {activity.isLoading ? <LoadingState rows={3} /> : !activity.data?.length ? (
            <EmptyState title="No activity yet" className="border-none py-6" />
          ) : (
            <ul className="grid gap-x-6 sm:grid-cols-2">
              {activity.data.map((a) => (
                <li key={a.id} className="flex items-start gap-3 border-b py-2.5 text-sm">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
                  <div className="min-w-0">
                    <p className="truncate">
                      <span className="font-medium">{a.actor_email ?? 'System'}</span>{' '}
                      <span className="text-muted-foreground">{a.action}d</span> {titleCase(a.entity_type).replace(/s$/, '')}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{formatRelative(a.occurred_at)}{a.reason ? ` · ${a.reason}` : ''}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
      <p className="text-center text-[11px] text-muted-foreground">
        House costs are what the property incurred. Allocated is what occupants were charged. Collected is cash received — never counted as income.
      </p>
    </div>
  )
}

function Panel({ title, icon: Icon, to, children, extra }: { title: string; icon?: typeof Receipt; to: string; children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <Card className="gap-2 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">{Icon && <Icon className="size-4 text-muted-foreground" />}{title}</h3>
        <div className="flex items-center gap-2">
          {extra}
          <Link to={to} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">View all <ArrowRight className="size-3" /></Link>
        </div>
      </div>
      {children}
    </Card>
  )
}
