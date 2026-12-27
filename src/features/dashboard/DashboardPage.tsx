import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, BellRing, CalendarDays, CheckCircle2, ClipboardCheck, HandCoins, Home, Megaphone, Pin, Receipt, ShoppingBag, TrendingUp, UserPlus, Wallet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ChartCard, MoneyBarChart, SERIES_COLORS } from '@/components/charts/charts'
import { Section } from '@/components/common/PageHeader'
import { ColorDot, Money, StatCard, StatusBadge } from '@/components/common/display'
import { EmptyState, LoadingState } from '@/components/common/states'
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
import { MonthDue } from './MonthDue'
import { expandOccurrences } from '@/lib/recurrence'
import { format } from 'date-fns'

function greeting() {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

export default function DashboardPage() {
  const { profile } = useAuth()
  const { me, members, household, memberName, settings, isOwner } = useHousehold()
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

  return (
    <>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm text-muted-foreground">{household?.name}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{greeting()}{name ? `, ${name}` : ''}</h1>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline" disabled={!online}><Link to="/bills?new=1"><Receipt /> Bill</Link></Button>
          <Button asChild disabled={!online}><Link to="/expenses?new=1"><ShoppingBag /> Expense</Link></Button>
        </div>
      </div>

      {isOwner && members.length < 2 && (
        <Card className="mb-6 flex-row items-center gap-4 border-primary/30 bg-primary/5 p-4">
          <UserPlus className="size-6 shrink-0 text-primary" />
          <div className="flex-1 text-sm"><p className="font-medium">Invite your housemates</p><p className="text-muted-foreground">HomeBase works best once everyone has joined.</p></div>
          <Button asChild size="sm"><Link to="/members">Invite</Link></Button>
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Link to="/balances">
          <StatCard
            label="Your balance"
            value={balances.isLoading ? '…' : myNet === 0 ? 'All square' : <Money cents={Math.abs(myNet)} className={myNet > 0 ? 'text-success' : 'text-warning'} />}
            hint={myNet > 0 ? 'Housemates owe you' : myNet < 0 ? 'You owe housemates' : 'Nothing owed either way'}
            icon={HandCoins}
            tone={myNet < 0 ? 'amber' : 'green'}
            className="h-full transition-colors hover:border-primary/40"
          />
        </Link>
        <StatCard label="House spending this month" value={<Money cents={monthSpend} />} hint="Rent + bills + shared expenses" icon={TrendingUp} />
        <Link to={currentRent ? `/rent/${currentRent.id}` : '/rent'}>
          <StatCard
            label="Rent"
            value={currentRent ? RENT_STATUS_LABEL[currentRent.status] : 'Not set up'}
            hint={currentRent ? `${monthLabel(currentRent.period_month)} · due ${formatDate(currentRent.due_date)}` : 'Set up this month’s rent'}
            icon={Home}
            tone={currentRent?.status === 'settled' ? 'green' : currentRent ? 'blue' : 'amber'}
            className="h-full transition-colors hover:border-primary/40"
          />
        </Link>
        <Link to="/bills">
          <StatCard
            label="Unpaid bills"
            value={(bills.data ?? []).filter((b) => b.status === 'unpaid').length}
            hint={<Money cents={(bills.data ?? []).filter((b) => b.status === 'unpaid').reduce((a, b) => a + toCents(b.amount), 0)} />}
            icon={Receipt}
            tone={upcoming.some((b) => b.due_date && daysUntil(b.due_date)! < 0) ? 'red' : 'teal'}
            className="h-full transition-colors hover:border-primary/40"
          />
        </Link>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3 *:min-w-0">
        <div className="space-y-6 lg:col-span-2">
          <MonthDue />

          <Section title="What you owe" actions={iOwe.length > 0 && <Button size="sm" variant="ghost" asChild><Link to="/balances">All balances <ArrowRight /></Link></Button>}>
            {mineOpen.isLoading ? (
              <LoadingState rows={2} />
            ) : iOwe.length === 0 ? (
              <Card className="flex-row items-center gap-3 p-4 text-sm">
                <CheckCircle2 className="size-5 text-success" /> You don’t owe anyone. {owedToMe.length > 0 && <span className="text-muted-foreground">Housemates owe you <Money cents={owedToMe.reduce((a, o) => a + toCents(o.outstanding), 0)} />.</span>}
              </Card>
            ) : (
              <ul className="divide-y rounded-xl border bg-card">
                {iOwe.slice(0, 5).map((o) => (
                  <li key={o.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{o.description}</p>
                      <p className="text-xs text-muted-foreground">to {memberName(o.creditor_member_id)} · due {formatDate(o.due_date)}</p>
                    </div>
                    <Money value={o.outstanding} className="font-semibold" />
                    <Button size="sm" variant="outline" disabled={!online} onClick={() => setRepay({ from: o.debtor_member_id, to: o.creditor_member_id, amountCents: toCents(o.outstanding), obligationId: o.id })}>Pay</Button>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <BillsToEnter compact />

          <Section title="My chores" actions={<Button size="sm" variant="ghost" asChild><Link to="/chores">All chores <ArrowRight /></Link></Button>}>
            {chores.isLoading ? (
              <LoadingState rows={2} />
            ) : myChores.length === 0 ? (
              <Card className="flex-row items-center gap-3 p-4 text-sm">
                <ClipboardCheck className="size-5 text-success" /> Nothing on your list.{' '}
                {(chores.data ?? []).some((c) => isOpen(c) && !c.assigned_member_id) && <Link to="/chores" className="text-primary hover:underline">Pick up an unassigned chore</Link>}
              </Card>
            ) : (
              <ul className="divide-y rounded-xl border bg-card">
                {myChores.slice(0, 5).map((c) => <ChoreRow key={c.id} chore={c} onDone={done} pending={pending === c.id} showAssignee={false} />)}
              </ul>
            )}
          </Section>

          {topNotices.length > 0 && (
            <Section title="Notice board" actions={<Button size="sm" variant="ghost" asChild><Link to="/notices">All notices <ArrowRight /></Link></Button>}>
              <ul className="divide-y rounded-xl border bg-card">
                {topNotices.map((n) => (
                  <li key={n.id}>
                    <Link to={`/notices/${n.id}`} className="flex items-start gap-3 px-3 py-2.5 hover:bg-muted/40">
                      <span className={n.is_important && !n.read_by_me ? 'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-warning/10 text-warning' : 'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground'}>
                        {n.pinned_at ? <Pin className="size-3.5" /> : <Megaphone className="size-3.5" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 text-sm font-medium">
                          <span className="truncate">{n.title}</span>
                          {!n.read_by_me && <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
                        </span>
                        <span className="line-clamp-1 text-xs text-muted-foreground">{memberName(n.author_member_id)} · {formatRelative(n.created_at)} · {n.body}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {currentRent && (
            <Section title={`Rent · ${monthLabel(currentRent.period_month)}`}>
              <Link to={`/rent/${currentRent.id}`}>
                <Card className="gap-3 p-4 transition-colors hover:border-primary/40">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">{memberName(currentRent.collector_member_id)} pays the landlord <Money value={currentRent.total_rent} /></span>
                    <StatusBadge status={currentRent.status} label={RENT_STATUS_LABEL[currentRent.status]} />
                  </div>
                  <RentProgress p={currentRent} />
                </Card>
              </Link>
            </Section>
          )}

          <ChartCard title="House spending" description="Last 6 months · repayments are never counted" series={series} data={chart} labelKey="label" format={(v) => formatMoney(v)} empty={!chart.some((c) => c.rent + c.bill + c.expense > 0)}>
            <MoneyBarChart data={chart} labelKey="label" series={series} stacked />
          </ChartCard>
        </div>

        <div className="space-y-6">
          <Section title="Reminders">
            {reminders.length === 0 ? (
              <Card className="flex-row items-center gap-3 p-4 text-sm"><BellRing className="size-5 text-muted-foreground" /> You’re all caught up.</Card>
            ) : (
              <Card className="gap-0 p-1.5">
                <ReminderList reminders={reminders} limit={5} />
                {reminders.length > 5 && <p className="px-2 py-1.5 text-xs text-muted-foreground">+{reminders.length - 5} more in the bell</p>}
              </Card>
            )}
          </Section>
          <Section title="Coming up" actions={<Button size="sm" variant="ghost" asChild><Link to="/calendar">Calendar <ArrowRight /></Link></Button>}>
            {events.isLoading ? (
              <LoadingState rows={2} />
            ) : comingUp.length === 0 ? (
              <EmptyState icon={CalendarDays} title="No house events in the next 2 weeks" className="py-6" action={<Button size="sm" variant="outline" asChild disabled={!online}><Link to="/calendar?new=1">Add event</Link></Button>} />
            ) : (
              <ul className="divide-y rounded-xl border bg-card">
                {comingUp.map((o) => {
                  const meta = EVENT_CATEGORIES[o.source.category] ?? EVENT_CATEGORIES.other
                  return (
                    <li key={o.key}>
                      <Link to={`/calendar/events/${o.source.id}`} className="flex items-center gap-3 px-3 py-2.5 text-sm hover:bg-muted/40">
                        <span className="flex w-10 shrink-0 flex-col items-center rounded-md py-0.5" style={{ backgroundColor: `color-mix(in oklch, ${meta.color} 14%, transparent)` }}>
                          <span className="text-[10px] font-semibold uppercase" style={{ color: meta.color }}>{format(o.start, 'MMM')}</span>
                          <span className="text-sm font-semibold leading-tight">{format(o.start, 'd')}</span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{o.source.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">{format(o.start, 'EEE')} · {eventTime(o.source, o.start, o.end)}</span>
                        </span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </Section>
          <Section title="Upcoming bills" actions={<Button size="sm" variant="ghost" asChild><Link to="/bills">All <ArrowRight /></Link></Button>}>
            {bills.isLoading ? (
              <LoadingState rows={3} />
            ) : upcoming.length === 0 ? (
              <EmptyState icon={Wallet} title="No unpaid bills" className="py-6" />
            ) : (
              <ul className="divide-y rounded-xl border bg-card">
                {upcoming.map((b) => {
                  const d = b.due_date ? daysUntil(b.due_date)! : null
                  const soon = d !== null && d <= window
                  return (
                    <li key={b.id}>
                      <Link to={`/bills/${b.id}`} className="flex items-center gap-3 px-3 py-2.5 text-sm hover:bg-muted/40">
                        <ColorDot color={b.category_color} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{b.title}</p>
                          <p className={soon ? (d! < 0 ? 'text-xs text-destructive' : 'text-xs text-warning') : 'text-xs text-muted-foreground'}>
                            {d === null ? 'No due date' : d < 0 ? `Overdue by ${-d} day${d === -1 ? '' : 's'}` : d === 0 ? 'Due today' : `Due ${formatDate(b.due_date)}`}
                          </p>
                        </div>
                        <Money value={b.amount} className="font-medium" />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </Section>
          <Section title="Recent activity" actions={<Button size="sm" variant="ghost" asChild><Link to="/activity">All <ArrowRight /></Link></Button>}>
            <Card className="gap-0 p-2">
              <ActivityList logs={activity.data} isLoading={activity.isLoading} compact />
            </Card>
          </Section>
        </div>
      </div>
      <TransferDialog open={Boolean(repay)} onOpenChange={(o) => !o && setRepay(undefined)} preset={repay} />
    </>
  )
}
