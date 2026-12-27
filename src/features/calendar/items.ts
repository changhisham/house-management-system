/**
 * Everything with a date, in one list: bills, rent, chores, planned
 * rotation turns (not created yet) and house events (expanded repeats).
 */
import { useMemo } from 'react'
import { format } from 'date-fns'
import { CalendarHeart, DoorOpen, Hammer, KeyRound, PartyPopper, Search, StickyNote, type LucideIcon } from 'lucide-react'
import { useHousehold } from '@/hooks/useHousehold'
import { addDaysISO, daysInRange, parseDate, toISODate } from '@/lib/dates'
import { projectTurns } from '@/lib/chores/rotation'
import { expandOccurrences, type Occurrence } from '@/lib/recurrence'
import type { EventCategory, HouseEvent } from '@/lib/types'
import { useBills, useRentPeriods } from '@/features/finance/api'
import { useChores, useEvents, useRotations } from '@/features/chores/api'
import { monthLabel } from '@/features/rent/RentPage'
import { ISSUE_STATUS_LABEL, isIssueOpen, useIssues } from '@/features/house/api'

export const EVENT_CATEGORIES: Record<EventCategory, { label: string; icon: LucideIcon; color: string }> = {
  gathering: { label: 'House get-together', icon: PartyPopper, color: '#f472b6' },
  visitor: { label: 'Visitor / guests', icon: DoorOpen, color: '#a78bfa' },
  landlord: { label: 'Landlord', icon: KeyRound, color: '#f59e0b' },
  maintenance: { label: 'Repair / technician', icon: Hammer, color: '#fb923c' },
  inspection: { label: 'Inspection', icon: Search, color: '#38bdf8' },
  reminder: { label: 'Reminder', icon: StickyNote, color: '#2dd4bf' },
  other: { label: 'Other', icon: CalendarHeart, color: '#94a3b8' },
}
export const EVENT_CATEGORY_OPTIONS = Object.entries(EVENT_CATEGORIES).map(([value, c]) => ({ value, label: c.label }))

export type CalKind = 'event' | 'chore' | 'turn' | 'repair' | 'bill' | 'rent'

export const KIND_META: Record<CalKind, { label: string; color: string }> = {
  event: { label: 'Events', color: '#f472b6' },
  chore: { label: 'Chores', color: '#2dd4bf' },
  turn: { label: 'Planned turns', color: '#5eead4' },
  repair: { label: 'Repairs', color: '#fb923c' },
  bill: { label: 'Bills', color: '#f59e0b' },
  rent: { label: 'Rent', color: '#60a5fa' },
}

export interface CalItem {
  key: string
  date: string
  kind: CalKind
  title: string
  subtitle?: string
  time?: string
  sortTime: string
  to?: string
  color: string
  done?: boolean
  /** A later day of a whole-week/month turn already listed on an earlier day. */
  continues?: boolean
  memberId?: string | null
  event?: Occurrence<HouseEvent>
}

export const eventTime = (e: HouseEvent, start: Date, end: Date) =>
  e.all_day ? 'All day' : toISODate(start) === toISODate(end) ? `${format(start, 'h:mm a')} – ${format(end, 'h:mm a')}` : `${format(start, 'h:mm a')}`

export function useCalendarItems(rangeStart: string, rangeEnd: string) {
  const bills = useBills()
  const rent = useRentPeriods()
  const chores = useChores()
  const rotations = useRotations()
  const events = useEvents()
  const issues = useIssues()
  const { memberName } = useHousehold()

  const items = useMemo(() => {
    const out: CalItem[] = []
    const inRange = (d: string | null | undefined): d is string => Boolean(d) && d! >= rangeStart && d! <= rangeEnd

    for (const b of bills.data ?? []) {
      if (b.status === 'void' || !inRange(b.due_date)) continue
      out.push({ key: `bill:${b.id}`, date: b.due_date, kind: 'bill', title: b.title, subtitle: b.status === 'paid' ? `Paid by ${memberName(b.paid_by_member_id)}` : 'Bill due', sortTime: '00:01', to: `/bills/${b.id}`, color: b.category_color, done: b.status === 'paid' })
    }
    for (const p of rent.data ?? []) {
      if (p.status === 'void' || !inRange(p.due_date)) continue
      out.push({ key: `rent:${p.id}`, date: p.due_date, kind: 'rent', title: `Rent · ${monthLabel(p.period_month)}`, subtitle: `${memberName(p.collector_member_id)} pays the landlord`, sortTime: '00:00', to: `/rent/${p.id}`, color: KIND_META.rent.color, done: p.status === 'settled' })
    }
    for (const c of chores.data ?? []) {
      const first = c.starts_on ?? c.due_date
      if (c.status === 'cancelled' || !first) continue
      const who = c.assigned_member_id ? memberName(c.assigned_member_id) : 'Anyone'
      // Whole-week turns show on every day they cover; later days sort last so they don't crowd out one-day items.
      daysInRange(first, c.due_date ?? first, rangeStart, rangeEnd).forEach((day, i) => out.push({ key: `chore:${c.id}:${day}`, date: day, continues: i > 0, kind: 'chore', title: c.title, subtitle: c.starts_on ? `${who} · until ${format(new Date(`${c.due_date}T00:00:00`), 'EEE d MMM')}` : who, sortTime: i > 0 ? '24:00' : '00:02', to: `/chores/${c.id}`, color: KIND_META.chore.color, done: c.status === 'done' || c.status === 'skipped', memberId: c.assigned_member_id }))
    }
    for (const r of rotations.data ?? []) {
      for (const t of projectTurns(r, rangeEnd)) {
        daysInRange(t.due, t.end, rangeStart, rangeEnd).forEach((day, i) => out.push({ key: `turn:${r.id}:${t.seq}:${day}`, date: day, continues: i > 0, kind: 'turn', title: r.title, subtitle: r.turn_length === 'period' ? `${memberName(t.memberId)}’s ${r.frequency === 'monthly' ? 'month' : 'week'} (planned) · until ${format(new Date(`${t.end}T00:00:00`), 'EEE d MMM')}` : `${memberName(t.memberId)}’s turn (planned)`, sortTime: i > 0 ? '24:01' : '00:03', to: '/chores?tab=rotations', color: KIND_META.turn.color, memberId: t.memberId }))
      }
    }
    for (const i of issues.data ?? []) {
      if (!i.scheduled_for || i.status === 'cancelled') continue
      const at = new Date(i.scheduled_for)
      const d = toISODate(at)
      if (!inRange(d)) continue
      out.push({ key: `repair:${i.id}`, date: d, kind: 'repair', title: i.title, subtitle: [i.contractor_name, isIssueOpen(i) ? 'Repair visit' : ISSUE_STATUS_LABEL[i.status]].filter(Boolean).join(' · '), time: format(at, 'h:mm a'), sortTime: format(at, 'HH:mm'), to: `/maintenance/${i.id}`, color: KIND_META.repair.color, done: i.status === 'resolved', memberId: i.assigned_member_id })
    }
    const from = parseDate(rangeStart)!
    const to = new Date(`${rangeEnd}T23:59:59`)
    for (const occ of expandOccurrences(events.data ?? [], from, to, 5000)) {
      const e = occ.source
      const first = toISODate(occ.start)
      const last = toISODate(occ.end)
      const meta = EVENT_CATEGORIES[e.category] ?? EVENT_CATEGORIES.other
      for (let d = first, i = 0; d <= last && i < 31; d = addDaysISO(d, 1), i++) {
        if (!inRange(d)) continue
        out.push({ key: `event:${occ.key}:${d}`, date: d, kind: 'event', title: e.title, subtitle: d === first ? (e.location ?? meta.label) : 'Continues', time: d === first ? eventTime(e, occ.start, occ.end) : 'All day', sortTime: e.all_day || d !== first ? '00:04' : format(occ.start, 'HH:mm'), to: `/calendar/events/${e.id}`, color: meta.color, event: occ })
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.sortTime.localeCompare(b.sortTime) || a.title.localeCompare(b.title))
  }, [bills.data, rent.data, chores.data, rotations.data, events.data, issues.data, rangeStart, rangeEnd, memberName])

  return {
    items,
    isLoading: bills.isLoading || rent.isLoading || chores.isLoading || rotations.isLoading || events.isLoading || issues.isLoading,
    error: bills.error ?? rent.error ?? chores.error ?? rotations.error ?? events.error ?? issues.error,
    refetch: () => Promise.all([bills.refetch(), rent.refetch(), chores.refetch(), rotations.refetch(), events.refetch(), issues.refetch()]),
  }
}
