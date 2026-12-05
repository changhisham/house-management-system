/**
 * Expand recurring house events into concrete occurrences within a range.
 * Mirrors the database rule: start + n × interval × unit, bounded by
 * recurrence_until (inclusive date).
 */
import { addDays, addMonths, addYears } from 'date-fns'

export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'

export interface RecurringLike {
  id: string
  start_at: string
  end_at: string
  recurrence: Recurrence
  recurrence_interval: number
  recurrence_until: string | null
}

export interface Occurrence<T> {
  key: string
  start: Date
  end: Date
  source: T
}

function step(d: Date, rec: Recurrence, n: number): Date {
  switch (rec) {
    case 'daily':
      return addDays(d, n)
    case 'weekly':
      return addDays(d, 7 * n)
    case 'monthly':
      return addMonths(d, n)
    case 'yearly':
      return addYears(d, n)
    default:
      return d
  }
}

export function expandOccurrences<T extends RecurringLike>(events: T[], rangeStart: Date, rangeEnd: Date, maxPerEvent = 500): Occurrence<T>[] {
  const out: Occurrence<T>[] = []
  for (const ev of events) {
    const start = new Date(ev.start_at)
    const durationMs = Math.max(0, new Date(ev.end_at).getTime() - start.getTime())
    const until = ev.recurrence_until ? new Date(`${ev.recurrence_until}T23:59:59`) : null
    if (ev.recurrence === 'none') {
      const end = new Date(start.getTime() + durationMs)
      if (end >= rangeStart && start <= rangeEnd) out.push({ key: `${ev.id}:0`, start, end, source: ev })
      continue
    }
    const interval = Math.max(1, ev.recurrence_interval || 1)
    for (let i = 0; i < maxPerEvent; i++) {
      const s = step(start, ev.recurrence, i * interval)
      if (s > rangeEnd || (until && s > until)) break
      const e = new Date(s.getTime() + durationMs)
      if (e >= rangeStart) out.push({ key: `${ev.id}:${i}`, start: s, end: e, source: ev })
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime())
}
