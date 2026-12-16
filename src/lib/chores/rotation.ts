/**
 * Chore rotation maths, mirroring the database (rotation_due,
 * rotation_lookahead, generate_rotation_turns). Used to preview future
 * turns that the server hasn't created yet, e.g. on the calendar.
 */
import { addDays, addMonths, format } from 'date-fns'
import { parseDate, toISODate } from '@/lib/dates'

export type Frequency = 'daily' | 'weekly' | 'monthly'

export interface RotationLike {
  id: string
  frequency: Frequency
  interval_count: number
  anchor_date: string
  anchor_seq: number
  generated_count: number
  member_order: string[]
  next_index: number
  is_active: boolean
  /** 'period' = the turn lasts the whole week/month; 'day' = due on one day. */
  turn_length?: 'day' | 'period'
}

export interface ProjectedTurn {
  rotationId: string
  seq: number
  /** One-day turns: the due date. Whole-period turns: the first day. */
  due: string
  /** Last day of the turn (same as `due` for one-day turns). */
  end: string
  memberId: string
}

/** Due date of the turn `steps` periods after the anchor. Never accumulates drift. */
export function rotationDue(frequency: Frequency, interval: number, anchorISO: string, steps: number): string {
  const anchor = parseDate(anchorISO)!
  if (frequency === 'daily') return toISODate(addDays(anchor, steps * interval))
  if (frequency === 'weekly') return toISODate(addDays(anchor, steps * interval * 7))
  // date-fns clamps to the month end exactly as PostgreSQL's date + interval does.
  return toISODate(addMonths(anchor, steps * interval))
}

export function lookaheadDays(frequency: Frequency, interval: number): number {
  const period = frequency === 'daily' ? interval : frequency === 'weekly' ? 7 * interval : 28 * interval
  return Math.min(7, period - 1)
}

/** Turns not yet on the board, from the next one up to (and including) `untilISO`. */
export function projectTurns(r: RotationLike, untilISO: string, max = 200): ProjectedTurn[] {
  const out: ProjectedTurn[] = []
  if (!r.is_active || r.member_order.length === 0) return out
  let idx = r.next_index % r.member_order.length
  for (let seq = r.generated_count; out.length < max; seq++) {
    const due = rotationDue(r.frequency, r.interval_count, r.anchor_date, seq - r.anchor_seq)
    if (due > untilISO) break
    const end = r.turn_length === 'period' ? toISODate(addDays(parseDate(rotationDue(r.frequency, r.interval_count, r.anchor_date, seq - r.anchor_seq + 1))!, -1)) : due
    out.push({ rotationId: r.id, seq, due, end, memberId: r.member_order[idx] })
    idx = (idx + 1) % r.member_order.length
  }
  return out
}

const ORDINAL = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`
}

/** "Every week on Monday", "Every 2 months on the 31st", "Every day". */
export function describeSchedule(frequency: Frequency, interval: number, anchorISO: string): string {
  const d = parseDate(anchorISO)
  const every = interval === 1 ? `Every ${frequency === 'daily' ? 'day' : frequency === 'weekly' ? 'week' : 'month'}` : `Every ${interval} ${frequency === 'daily' ? 'days' : frequency === 'weekly' ? 'weeks' : 'months'}`
  if (!d || frequency === 'daily') return every
  return frequency === 'weekly' ? `${every} on ${format(d, 'EEEE')}` : `${every} on the ${ORDINAL(d.getDate())}`
}
