/**
 * Occupancy eligibility for a bill period. All dates are ISO calendar
 * dates (YYYY-MM-DD) and ranges are inclusive on both ends, matching the
 * PostgreSQL `daterange(start, end, '[]')` checks in the database.
 */
export type ISODate = string

const DAY_MS = 86_400_000

function toUtcDay(d: ISODate): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d)
  if (!m) throw new Error(`Invalid date: ${d}`)
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS
}

export function daysInclusive(start: ISODate, end: ISODate): number {
  const n = toUtcDay(end) - toUtcDay(start) + 1
  if (n <= 0) throw new Error(`End date ${end} is before start date ${start}`)
  return n
}

/** Number of days an occupancy overlaps the bill period (0 = not eligible). */
export function overlapDays(
  occupancyStart: ISODate,
  occupancyEnd: ISODate | null,
  periodStart: ISODate,
  periodEnd: ISODate,
): number {
  const s = Math.max(toUtcDay(occupancyStart), toUtcDay(periodStart))
  const e = Math.min(occupancyEnd ? toUtcDay(occupancyEnd) : Number.POSITIVE_INFINITY, toUtcDay(periodEnd))
  return e >= s ? e - s + 1 : 0
}

export function isEligible(
  occupancyStart: ISODate,
  occupancyEnd: ISODate | null,
  periodStart: ISODate,
  periodEnd: ISODate,
): boolean {
  return overlapDays(occupancyStart, occupancyEnd, periodStart, periodEnd) > 0
}

export interface OccupancyLike {
  id: string
  occupant_id: string
  room_id: string
  start_date: ISODate
  end_date: ISODate | null
  bill_share_weight?: string | number | null
}

/**
 * Occupancies eligible for a period, one entry per occupant. If an occupant
 * moved rooms within the period, their overlap days are summed (occupancies
 * of one occupant never overlap — enforced by the database) and the
 * occupancy with the longest overlap is used as the reference.
 */
export function eligibleOccupancies<T extends OccupancyLike>(
  occupancies: T[],
  periodStart: ISODate,
  periodEnd: ISODate,
): Array<T & { eligible_days: number }> {
  const byOccupant = new Map<string, { ref: T; refDays: number; total: number }>()
  for (const o of occupancies) {
    const days = overlapDays(o.start_date, o.end_date, periodStart, periodEnd)
    if (days === 0) continue
    const prev = byOccupant.get(o.occupant_id)
    if (!prev) byOccupant.set(o.occupant_id, { ref: o, refDays: days, total: days })
    else {
      prev.total += days
      if (days > prev.refDays) Object.assign(prev, { ref: o, refDays: days })
    }
  }
  return [...byOccupant.values()].map((v) => ({ ...v.ref, eligible_days: v.total }))
}
