import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Megaphone, Pin, Receipt, ShoppingBag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ChartCard, MoneyBarChart, SERIES_COLORS } from '@/components/charts/charts'
import { Section, SectionLink, SideLayout } from '@/components/common/PageHeader'
import { BalanceLine } from '@/components/common/BalanceLine'
import { ColorDot, Money, StatusBadge } from '@/components/common/display'
import { ErrorState, LoadingState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { memberDisplayName, useHousehold } from '@/hooks/useHousehold'
import { useRows } from '@/hooks/useData'
import { useOnline } from '@/hooks/useOnline'
import { daysUntil, formatDate, startOfMonthISO, toISODate } from '@/lib/dates'
import { formatMoney, toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import { useBills, useFinanceKey, useMemberBalances, useObligations, useRentPeriods } from '@/features/finance/api'
import { TransferDialog, type TransferPreset } from '@/features/finance/TransferDialog'
import { ActivityList, useActivity } from '@/features/activity/ActivityFeed'
import { RENT_STATUS_LABEL, RentProgress, monthLabel } from '@/features/rent/RentPage'
import { isOpen, useChores, useEvents } from '@/features/chores/api'
import { ChoreRow, useQuickDone } from '@/features/chores/ChoreParts'
import { EVENT_CATEGORIES, eventTime } from '@/features/calendar/items'
import { ReminderList } from '@/features/reminders/RemindersBell'
import { BillsToEnter } from '@/features/bills/Recurring'
import { useReminders } from '@/features/reminders/useReminders'
import { useAnnouncements } from '@/features/house/api'
import { formatRelative } from '@/lib/dates'
import { expandOccurrences } from '@/lib/recurrence'
import { format } from 'date-fns'

/** A quiet one-line answer for sections with nothing in them. */
function Nothing({ children }: { children: React.ReactNode }) {
  return <p className="py-3 text-sm text-muted-foreground">{children}</p>
}

function greeting() {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

export default function DashboardPage() {
  const { profile } = useAuth()
  const { me, members, memberName, settings, isOwner } = useHousehold()
  const navigate = useNavigate()
  const online = useOnline()
  const key = useFinanceKey()
  const balances = useMemberBalances()
  const bills = useBills()
  const rent = useRentPeriods()
  const mineOpen = useObligations({ openOnly: true })
  const activity = useActivity(40)
  const [repay, setRepay] = useState<TransferPreset | undefined>()
  const chores = useChores()
  const events = useEvents()
  const { reminders } = useReminders()
  const { done, pending } = useQuickDone()
  const notices = useAnnouncements()
  const topNotices = (notices.data ?? []).slice().sort((a, b) => Number(a.read_by_me) - Number(b.read_by_me) || Number(b.is_important) - Number(a.is_important) || Number(Boolean(b.pinned_at)) - Number(Boolean(a.pinned_at)) || b.created_at.localeCompare(a.created_at)).slice(0, 3)
  const myChores = (chores.data ?? [])
    .filter((c) => isOpen(c) && c.assigned_member_id === me?.id)
    .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'))
  const comingUp = useMemo(() => expandOccurrences(events.data ?? [], new Date(), new Date(Date.now() + 14 * 86_400_000), 5000).slice(0, 4), [events.data])

  const spending = useRows<{ month: string; kind: string; amount: string }>([...key, 'spending'], () =>
    supabase.from('v_monthly_spending').select('month,kind,amount').eq('household_id', key[1]).gte('month', toISODate(new Date(new Date().getFullYear(), new Date().getMonth() - 5, 1))),
    Boolean(key[1]),
  )

  const myNet = toCents(balances.data?.find((b) => b.member_id === me?.id)?.net ?? 0)
  const thisMonth = startOfMonthISO()
  const monthSpend = (spending.data ?? []).filter((r) => r.month === thisMonth).reduce((a, r) => a + toCents(r.amount), 0)
  const window = settings?.reminder_days_before ?? 3
  const upcoming = (bills.data ?? []).filter((b) => b.status === 'unpaid').sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999')).slice(0, 5)
  const currentRent = (rent.data ?? []).find((p) => p.period_month === thisMonth && p.status !== 'void') ?? (rent.data ?? []).find((p) => p.status !== 'void' && p.status !== 'settled')
  const iOwe = (mineOpen.data ?? []).filter((o) => o.debtor_member_id === me?.id)
  const owedToMe = (mineOpen.data ?? []).filter((o) => o.creditor_member_id === me?.id)

  const chart = useMemo(() => {
    const months = Array.from({ length: 6 }, (_, i) => toISODate(new Date(new Date().getFullYear(), new Date().getMonth() - 5 + i, 1)))
    return months.map((m) => {
      const rows = (spending.data ?? []).filter((r) => r.month === m)
      const sum = (k: string) => rows.filter((r) => r.kind === k).reduce((a, r) => a + toCents(r.amount), 0)
      return { label: new Date(`${m}T00:00:00`).toLocaleDateString('en-MY', { month: 'short' }), rent: sum('rent'), bill: sum('bill'), expense: sum('expense') }
    })
  }, [spending.data])
  const series = [
    { key: 'rent', label: 'Rent', color: SERIES_COLORS[0] },
    { key: 'bill', label: 'Bills', color: SERIES_COLORS[1] },
    { key: 'expense', label: 'Shared expenses', color: SERIES_COLORS[2] },
  ]

  const name = (me && memberDisplayName(me)) || profile?.full_name?.split(' ')[0] || ''

  const unpaid = (bills.data ?? []).filter((b) => b.status === 'unpaid')
  const unpaidCents = unpaid.reduce((a, b) => a + toCents(b.amount), 0)
  const people = members.map((m) => ({ id: m.id, name: memberDisplayName(m), color: m.color, cents: toCents(balances.data?.find((b) => b.member_id === m.id)?.net ?? 0), isMe: m.id === me?.id }))

  return (
    <>
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="title text-[1.875rem] leading-tight">{greeting()}{name ? `, ${name}` : ''}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {new Date().toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'long' })}.{' '}
            The house has spent <Money cents={monthSpend} className="font-medium text-foreground" /> so far this month.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" disabled={!online} onClick={() => navigate('/bills?new=1')}><Receipt /> Add bill</Button>
          <Button disabled={!online} onClick={() => navigate('/expenses?new=1')}><ShoppingBag /> Add expense</Button>
        </div>
      </div>

      {isOwner && members.length < 2 && (
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-accent px-5 py-4">
          <div className="text-sm"><p className="font-medium">Invite your housemates</p><p className="text-muted-foreground">Splitting works once everyone has joined.</p></div>
          <Button asChild size="sm"><Link to="/members">Invite housemates</Link></Button>
        </div>
      )}

      <SideLayout
        aside={
          <>
            <Section title="Needs you">
              {reminders.length === 0 ? (
                <Nothing>Nothing is waiting on you.</Nothing>
              ) : (
                <>
                  <div className="-mx-3"><ReminderList reminders={reminders} limit={5} /></div>
                  {reminders.length > 5 && <p className="py-1.5 text-xs text-muted-foreground">{reminders.length - 5} more under the bell</p>}
                </>
              )}
            </Section>
            <Section title="Coming up" actions={<SectionLink to="/calendar">Calendar</SectionLink>}>
              {events.isLoading ? (
                <LoadingState rows={2} />
              ) : comingUp.length === 0 ? (
                <Nothing>No house events in the next two weeks. {online && <Link to="/calendar?new=1" className="font-medium text-primary hover:underline">Add one</Link>}</Nothing>
              ) : (
                <ul className="rows">
                  {comingUp.map((o) => {
                    const meta = EVENT_CATEGORIES[o.source.category] ?? EVENT_CATEGORIES.other
                    return (
                      <li key={o.key}>
                        <Link to={`/calendar/events/${o.source.id}`} className="flex items-start gap-3 rounded-lg px-3 py-2.5 text-sm hover:bg-muted">
                          <span className="w-9 shrink-0 text-center leading-none">
                            <span className="title tabular block text-xl">{format(o.start, 'd')}</span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">{format(o.start, 'MMM')}</span>
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium">{o.source.title}</span>
                            <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><ColorDot color={meta.color} className="size-1.5" /> {format(o.start, 'EEEE')}, {eventTime(o.source, o.start, o.end)}</span>
                          </span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Section>
            {topNotices.length > 0 && (
              <Section title="Notice board" actions={<SectionLink to="/notices">All notices</SectionLink>}>
                <ul className="rows">
                  {topNotices.map((n) => (
                    <li key={n.id}>
                      <Link to={`/notices/${n.id}`} className="block rounded-lg px-3 py-2.5 text-sm hover:bg-muted">
                        <span className="flex items-start gap-1.5">
                          <span className={n.read_by_me ? 'font-medium' : 'font-semibold'}>{n.title}</span>
                          {n.pinned_at && <Pin className="mt-1 size-3 shrink-0 text-muted-foreground" aria-label="Pinned" />}
                          {n.is_important && !n.read_by_me && <Megaphone className="mt-1 size-3 shrink-0 text-warning" aria-label="Important" />}
                          {!n.read_by_me && <span className="mt-1.5 ml-auto size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
                        </span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{memberName(n.author_member_id)}, {formatRelative(n.created_at)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            <Section title="Recent activity" actions={<SectionLink to="/activity">Full log</SectionLink>}>
              <ActivityList logs={activity.data} isLoading={activity.isLoading} compact />
            </Section>
          </>
        }
      >
        <section>
          <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <div>
              <h2 className="text-sm text-muted-foreground">Your balance</h2>
              <p className="title text-2xl leading-tight">
                {balances.isLoading ? 'Adding it up…' : balances.error ? 'Couldn’t load' : myNet === 0 ? 'You’re all square' : <>{myNet > 0 ? 'You’re owed ' : 'You owe '}<Money cents={Math.abs(myNet)} className={myNet > 0 ? 'text-success' : 'text-warning'} /></>}
              </p>
            </div>
            <SectionLink to="/balances">Settle up</SectionLink>
          </div>
          {balances.error ? <ErrorState error={balances.error} onRetry={() => balances.refetch()} /> : balances.isLoading ? <LoadingState rows={3} /> : <BalanceLine people={people} onSelect={() => navigate('/balances')} />}
        </section>

        <Section title="What you owe">
          {mineOpen.isLoading ? (
            <LoadingState rows={2} />
          ) : iOwe.length === 0 ? (
            <Nothing>You don’t owe anyone. {owedToMe.length > 0 && <>Housemates owe you <Money cents={owedToMe.reduce((a, o) => a + toCents(o.outstanding), 0)} className="font-medium text-foreground" />.</>}</Nothing>
          ) : (
            <ul className="rows">
              {iOwe.slice(0, 5).map((o) => (
                <li key={o.id} className="flex items-center gap-4 px-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{o.description}</p>
                    <p className="text-xs text-muted-foreground">To {memberName(o.creditor_member_id)}{o.due_date ? `, due ${formatDate(o.due_date)}` : ''}</p>
                  </div>
                  <Money value={o.outstanding} className="font-semibold" />
                  <Button size="sm" variant="outline" disabled={!online} onClick={() => setRepay({ from: o.debtor_member_id, to: o.creditor_member_id, amountCents: toCents(o.outstanding), obligationId: o.id })}>Pay</Button>
                </li>
              ))}
              {iOwe.length > 5 && <li className="px-3 py-2.5"><SectionLink to="/balances">{iOwe.length - 5} more to pay</SectionLink></li>}
            </ul>
          )}
        </Section>

        <BillsToEnter compact />

        <div className="grid gap-x-10 gap-y-9 sm:grid-cols-2 *:min-w-0">
          <Section title="My chores" actions={<SectionLink to="/chores">All chores</SectionLink>}>
            {chores.isLoading ? (
              <LoadingState rows={2} />
            ) : myChores.length === 0 ? (
              <Nothing>
                Nothing on your list.{' '}
                {(chores.data ?? []).some((c) => isOpen(c) && !c.assigned_member_id) && <Link to="/chores" className="font-medium text-primary hover:underline">Pick up an unassigned chore</Link>}
              </Nothing>
            ) : (
              <ul className="rows">
                {myChores.slice(0, 5).map((c) => <ChoreRow key={c.id} chore={c} onDone={done} pending={pending === c.id} showAssignee={false} />)}
              </ul>
            )}
          </Section>
          <Section title="Unpaid bills" actions={unpaid.length > 0 ? <Money cents={unpaidCents} className="text-sm text-muted-foreground" /> : <SectionLink to="/bills">All bills</SectionLink>}>
            {bills.isLoading ? (
              <LoadingState rows={3} />
            ) : upcoming.length === 0 ? (
              <Nothing>Every bill is paid.</Nothing>
            ) : (
              <ul className="rows">
                {upcoming.map((b) => {
                  const d = b.due_date ? daysUntil(b.due_date)! : null
                  const soon = d !== null && d <= window
                  return (
                    <li key={b.id}>
                      <Link to={`/bills/${b.id}`} className="flex items-center gap-4 rounded-lg px-3 py-2.5 text-sm hover:bg-muted">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{b.title}</span>
                          <span className={soon ? (d! < 0 ? 'text-xs text-destructive' : 'text-xs text-warning') : 'text-xs text-muted-foreground'}>
                            {d === null ? 'No due date' : d < 0 ? `Overdue by ${-d} day${d === -1 ? '' : 's'}` : d === 0 ? 'Due today' : `Due ${formatDate(b.due_date)}`}
                          </span>
                        </span>
                        <Money value={b.amount} className="font-medium" />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </Section>
        </div>

        <Section
          title={currentRent ? `Rent for ${monthLabel(currentRent.period_month)}` : 'Rent'}
          actions={currentRent ? <StatusBadge status={currentRent.status} label={RENT_STATUS_LABEL[currentRent.status]} /> : <SectionLink to="/rent">Set up this month</SectionLink>}
        >
          {rent.isLoading ? (
            <LoadingState rows={1} />
          ) : currentRent ? (
            <Link to={`/rent/${currentRent.id}`} className="-mx-3 block rounded-lg px-3 py-3 hover:bg-muted">
              <p className="mb-3 text-sm text-muted-foreground">{memberName(currentRent.collector_member_id)} pays the landlord <Money value={currentRent.total_rent} className="font-medium text-foreground" /> by {formatDate(currentRent.due_date)}</p>
              <RentProgress p={currentRent} />
            </Link>
          ) : (
            <Nothing>No rent month is set up yet.</Nothing>
          )}
        </Section>

        <ChartCard title="House spending" description="Last six months. Repayments between housemates are never counted." series={series} data={chart} labelKey="label" format={(v) => formatMoney(v)} empty={!chart.some((c) => c.rent + c.bill + c.expense > 0)}>
          <MoneyBarChart data={chart} labelKey="label" series={series} stacked />
        </ChartCard>
      </SideLayout>
      <TransferDialog open={Boolean(repay)} onOpenChange={(o) => !o && setRepay(undefined)} preset={repay} />
    </>
  )
}
