import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ErrorState, LoadingState } from '@/components/common/states'
import { MemberAvatar, Money } from '@/components/common/display'
import { Section } from '@/components/common/PageHeader'
import { useAwaitingRuns, useBills, useFinanceKey, useRecurringBills, useRentPeriods } from '@/features/finance/api'
import { monthLabel } from '@/features/rent/RentPage'
import { useRows } from '@/hooks/useData'
import { useHousehold } from '@/hooks/useHousehold'
import { formatDate, monthsAgoISO, startOfMonthISO } from '@/lib/dates'
import { billMonth, monthShares } from '@/lib/reports'
import { supabase } from '@/lib/supabase'
import type { MemberCost } from '@/lib/types'

/** What each housemate pays this month: this month's rent plus last month's bills, which arrive after the month ends. */
export function MonthDue() {
  const { householdId, members, member, memberName } = useHousehold()
  const key = useFinanceKey()
  const rent = useRentPeriods()
  const bills = useBills()
  const awaiting = useAwaitingRuns()
  const templates = useRecurringBills()
  const month = startOfMonthISO()
  const billsMonth = monthsAgoISO(1)

  const rentPeriod = (rent.data ?? []).find((p) => p.period_month === month && p.status !== 'void')
  const monthBills = (bills.data ?? []).filter((b) => b.status !== 'void' && billMonth(b) === billsMonth)
  const ids = [...(rentPeriod ? [rentPeriod.id] : []), ...monthBills.map((b) => b.id)]
  const costs = useRows<MemberCost>([...key, 'month-due', ids], () => supabase.from('v_member_costs').select('*').eq('household_id', householdId).in('source_id', ids), ids.length > 0)

  const failed = [rent, bills, awaiting, templates, costs].find((q) => q.error)
  const loading = rent.isLoading || bills.isLoading || awaiting.isLoading || templates.isLoading || costs.isLoading
  const missing = (awaiting.data ?? []).filter((r) => r.period_month === billsMonth).map((r) => templates.data?.find((t) => t.id === r.recurring_bill_id)?.title ?? 'Repeating bill')
  // Repeating bills are named "TNB December 2026"; the description already says the month.
  const billName = (title: string) => title.replace(` ${monthLabel(billsMonth)}`, '')

  return (
    <Section title={`To pay in ${monthLabel(month)}`} description={`${formatDate(month, 'MMMM')} rent + ${formatDate(billsMonth, 'MMMM')} bills and utilities. Full shares, including anything already paid.`} actions={<Button size="sm" variant="ghost" asChild><Link to="/bills">All bills <ArrowRight /></Link></Button>}>
      {failed ? (
        <ErrorState error={failed.error} onRetry={() => failed.refetch()} />
      ) : loading ? (
        <LoadingState rows={3} />
      ) : (
        <>
          <ul className="divide-y rounded-xl border bg-card">
            {monthShares(costs.data ?? [], members.map((m) => m.id)).map((s) => (
              <li key={s.memberId} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                <MemberAvatar name={memberName(s.memberId)} color={member(s.memberId)?.color} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{memberName(s.memberId)}</p>
                  <p className="text-xs text-muted-foreground">
                    <span className="inline-block"><Money cents={s.rentCents} /> (Rent)</span>
                    {monthBills.filter((b) => s.bills[b.id]).map((b) => <Fragment key={b.id}> + <span className="inline-block"><Money cents={s.bills[b.id]} /> ({billName(b.title)})</span></Fragment>)}
                  </p>
                </div>
                <Money cents={s.totalCents} className="text-base font-semibold" />
              </li>
            ))}
          </ul>
          {!rentPeriod && <p className="px-3 py-1.5 text-xs text-warning">{formatDate(month, 'MMMM')} rent isn’t set up yet, so it isn’t included.</p>}
          {missing.length > 0 && <p className="px-3 py-1.5 text-xs text-warning">Waiting for the {formatDate(billsMonth, 'MMMM')} amount: {missing.join(', ')}. These totals will go up.</p>}
        </>
      )}
    </Section>
  )
}
