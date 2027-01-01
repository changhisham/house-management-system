import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ErrorState, LoadingState } from '@/components/common/states'
import { MemberAvatar, Money } from '@/components/common/display'
import { Section } from '@/components/common/PageHeader'
import { useAwaitingRuns, useBills, useExpenses, useFinanceKey, useObligations, useRecurringBills, useRentPeriods } from '@/features/finance/api'
import { monthLabel } from '@/features/rent/RentPage'
import { useRows } from '@/hooks/useData'
import { useHousehold } from '@/hooks/useHousehold'
import { formatDate, monthsAgoISO, startOfMonthISO } from '@/lib/dates'
import { toCents } from '@/lib/money'
import { monthShares, payMonth } from '@/lib/reports'
import { supabase } from '@/lib/supabase'
import type { MemberCost } from '@/lib/types'
import { duesMessage } from '@/lib/whatsapp'

/** What each housemate pays this month: this month's rent, last month's bills (they arrive after the month ends) and anything paid in advance. */
export function MonthDue() {
  const { householdId, members, member, memberName, me } = useHousehold()
  const key = useFinanceKey()
  const rent = useRentPeriods()
  const bills = useBills()
  const awaiting = useAwaitingRuns()
  const templates = useRecurringBills()
  const open = useObligations({ openOnly: true })
  const expenses = useExpenses()
  const month = startOfMonthISO()
  const billsMonth = monthsAgoISO(1)

  const rentPeriod = (rent.data ?? []).find((p) => p.period_month === month && p.status !== 'void')
  const monthBills = (bills.data ?? []).filter((b) => b.status !== 'void' && payMonth(b) === month)
  const ids = [...(rentPeriod ? [rentPeriod.id] : []), ...monthBills.map((b) => b.id)]
  const costs = useRows<MemberCost>([...key, 'month-due', ids], () => supabase.from('v_member_costs').select('*').eq('household_id', householdId).in('source_id', ids), ids.length > 0)

  const failed = [rent, bills, awaiting, templates, costs, open, expenses].find((q) => q.error)
  const loading = rent.isLoading || bills.isLoading || awaiting.isLoading || templates.isLoading || costs.isLoading || open.isLoading || expenses.isLoading
  const missing = (awaiting.data ?? []).filter((r) => r.period_month === billsMonth).map((r) => templates.data?.find((t) => t.id === r.recurring_bill_id)?.title ?? 'Repeating bill')
  // Repeating bills are named "TNB December 2026"; the description already says the month.
  const billName = (title: string) => title.replace(` ${monthLabel(billsMonth)}`, '')
  const shares = monthShares(costs.data ?? [], members.map((m) => m.id))
  const notes = [
    ...(rentPeriod ? [] : [`${formatDate(month, 'MMMM')} rent isn’t set up yet, so it isn’t included.`]),
    ...(missing.length ? [`Waiting for the ${formatDate(billsMonth, 'MMMM')} amount: ${missing.join(', ')}. These totals will go up.`] : []),
  ]

  const copyReminder = async () => {
    // Rent and paid bills become debts too; the ones in this month's totals must not be asked for twice.
    const owedToMe = (open.data ?? []).filter((o) => o.creditor_member_id === me?.id && !ids.includes(o.source_id))
    // shortcut: wifi is assumed to be paid to another housemate unless the sender paid it, add a "pay to" field on bills if more bills work this way
    const notMine = monthBills.filter((b) => b.category_icon === 'wifi' && b.paid_by_member_id !== me?.id).map((b) => b.id)
    const dues = monthShares((costs.data ?? []).filter((c) => !notMine.includes(c.source_id)), members.map((m) => m.id))
    const shop = (id: string) => expenses.data?.find((e) => e.id === id)?.merchant
    const text = duesMessage({
      title: `Rent & bills: ${monthLabel(month)}`,
      subtitle: `${formatDate(month, 'MMMM')} rent + ${formatDate(billsMonth, 'MMMM')} bills`,
      people: dues.map((s) => ({
        name: memberName(s.memberId),
        totalCents: s.totalCents,
        items: [
          ...(s.rentCents ? [{ label: 'Sewa', cents: s.rentCents }] : []),
          ...monthBills.filter((b) => s.bills[b.id]).map((b) => ({ label: billName(b.title), cents: s.bills[b.id] })),
        ],
      })),
      owed: {
        to: memberName(me?.id),
        people: [...new Set(owedToMe.map((o) => o.debtor_member_id))].map((id) => ({
          name: memberName(id),
          items: owedToMe.filter((o) => o.debtor_member_id === id).map((o) => ({ label: shop(o.source_id) || o.description, cents: toCents(o.outstanding) })),
        })),
      },
      notes,
    })
    try {
      await navigator.clipboard.writeText(text)
      toast.success('Reminder copied. Paste it in your WhatsApp group.')
    } catch {
      toast.error('Couldn’t copy the reminder. Allow clipboard access and try again.')
    }
  }

  return (
    <Section title={`To pay in ${monthLabel(month)}`} description={`${formatDate(month, 'MMMM')} rent + ${formatDate(billsMonth, 'MMMM')} bills, plus any paid in advance. Full shares, including anything already paid.`} actions={
      <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
        <Button size="sm" variant="outline" onClick={copyReminder} disabled={loading || Boolean(failed)}><Copy /> Copy reminder</Button>
        <Button size="sm" variant="ghost" asChild><Link to="/bills">All bills <ArrowRight /></Link></Button>
      </div>
    }>
      {failed ? (
        <ErrorState error={failed.error} onRetry={() => failed.refetch()} />
      ) : loading ? (
        <LoadingState rows={3} />
      ) : (
        <>
          <ul className="divide-y rounded-xl border bg-card">
            {shares.map((s) => (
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
          {notes.map((n) => <p key={n} className="px-3 py-1.5 text-xs text-warning">{n}</p>)}
        </>
      )}
    </Section>
  )
}
