/**
 * In-app reminders, worked out from the house's own data and settings:
 * chores, bills, rent, money you owe and upcoming events. (Push
 * notifications arrive in a later phase; until then the bell, the
 * dashboard and the calendar export cover it.)
 */
import { useMemo } from 'react'
import { format } from 'date-fns'
import { useHousehold } from '@/hooks/useHousehold'
import { daysUntil, formatDate, toISODate } from '@/lib/dates'
import { formatMoney, toCents } from '@/lib/money'
import { expandOccurrences } from '@/lib/recurrence'
import { isOpen, useChores, useEvents } from '@/features/chores/api'
import { useBills, useObligations, useRentPeriods } from '@/features/finance/api'
import { monthLabel } from '@/features/rent/RentPage'

export type ReminderKind = 'chore' | 'bill' | 'rent' | 'debt' | 'event'
export type ReminderTone = 'overdue' | 'today' | 'soon'

export interface Reminder {
  key: string
  kind: ReminderKind
  tone: ReminderTone
  title: string
  detail: string
  to: string
  sort: string
}

const toneFor = (d: number): ReminderTone => (d < 0 ? 'overdue' : d === 0 ? 'today' : 'soon')
const whenText = (d: number, iso: string) => (d < 0 ? `Overdue by ${-d} day${d === -1 ? '' : 's'}` : d === 0 ? 'Due today' : d === 1 ? 'Due tomorrow' : `Due ${formatDate(iso, 'EEE d MMM')}`)

export function useReminders() {
  const { me, settings, memberName } = useHousehold()
  const chores = useChores()
  const bills = useBills()
  const rent = useRentPeriods()
  const owed = useObligations({ openOnly: true })
  const events = useEvents()

  const reminders = useMemo(() => {
    if (!me) return []
    const out: Reminder[] = []
    const choreDays = settings?.chore_reminder_days ?? 1
    const billDays = settings?.reminder_days_before ?? 3

    for (const c of chores.data ?? []) {
      if (!isOpen(c) || !c.due_date) continue
      const d = daysUntil(c.due_date)!
      const mine = c.assigned_member_id === me.id
      if (!(mine && d <= (c.remind_days_before ?? choreDays)) && !(!c.assigned_member_id && d < 0)) continue
      out.push({ key: `chore:${c.id}`, kind: 'chore', tone: toneFor(d), title: c.title, detail: mine ? whenText(d, c.due_date) : `${whenText(d, c.due_date)} · unassigned`, to: `/chores/${c.id}`, sort: c.due_date })
    }
    for (const b of bills.data ?? []) {
      if (b.status !== 'unpaid' || !b.due_date) continue
      const d = daysUntil(b.due_date)!
      if (d > billDays) continue
      out.push({ key: `bill:${b.id}`, kind: 'bill', tone: toneFor(d), title: `Pay ${b.title}`, detail: `${whenText(d, b.due_date)} · ${formatMoney(toCents(b.amount))}`, to: `/bills/${b.id}`, sort: b.due_date })
    }
    const myRent = new Map((owed.data ?? []).filter((o) => o.source_type === 'rent' && o.debtor_member_id === me.id).map((o) => [o.source_id, o]))
    for (const p of rent.data ?? []) {
      if (p.status === 'void' || p.status === 'settled') continue
      const d = daysUntil(p.due_date)!
      if (d > billDays) continue
      const share = myRent.get(p.id)
      if (share) out.push({ key: `rent-share:${p.id}`, kind: 'rent', tone: toneFor(d), title: `Your rent share · ${monthLabel(p.period_month)}`, detail: `${whenText(d, p.due_date)} · ${formatMoney(toCents(share.outstanding))} to ${memberName(share.creditor_member_id)}`, to: `/rent/${p.id}`, sort: p.due_date })
      if (p.collector_member_id === me.id && toCents(p.landlord_remaining) > 0)
        out.push({ key: `rent-landlord:${p.id}`, kind: 'rent', tone: toneFor(d), title: `Pay the landlord · ${monthLabel(p.period_month)}`, detail: `${whenText(d, p.due_date)} · ${formatMoney(toCents(p.landlord_remaining))} left`, to: `/rent/${p.id}`, sort: p.due_date })
    }
    for (const o of owed.data ?? []) {
      if (o.debtor_member_id !== me.id || o.source_type === 'rent' || !o.due_date) continue
      const d = daysUntil(o.due_date)!
      if (d >= 0) continue
      out.push({ key: `debt:${o.id}`, kind: 'debt', tone: 'overdue', title: `Pay ${memberName(o.creditor_member_id)} back`, detail: `${formatMoney(toCents(o.outstanding))} for ${o.description}`, to: '/balances', sort: o.due_date })
    }
    const now = new Date()
    for (const occ of expandOccurrences(events.data ?? [], now, new Date(now.getTime() + 8 * 86_400_000), 5000)) {
      const e = occ.source
      const lead = (e.remind_minutes_before ?? -1) * 60_000
      if (lead < 0 || now.getTime() < occ.start.getTime() - lead) continue
      const d = daysUntil(toISODate(occ.start))!
      out.push({ key: `event:${occ.key}`, kind: 'event', tone: occ.start <= now ? 'today' : toneFor(Math.max(d, 0)), title: e.title, detail: occ.start <= now ? 'Happening now' : `${d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : format(occ.start, 'EEE d MMM')}${e.all_day ? '' : `, ${format(occ.start, 'h:mm a')}`}`, to: `/calendar/events/${e.id}`, sort: toISODate(occ.start) })
    }
    const rank = { overdue: 0, today: 1, soon: 2 }
    return out.sort((a, b) => rank[a.tone] - rank[b.tone] || a.sort.localeCompare(b.sort))
  }, [me, settings, chores.data, bills.data, rent.data, owed.data, events.data, memberName])

  return { reminders, isLoading: chores.isLoading || bills.isLoading || rent.isLoading || owed.isLoading || events.isLoading }
}
