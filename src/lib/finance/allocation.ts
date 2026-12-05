/**
 * Bill allocation engine.
 *
 * Splits a bill (integer cents) across eligible occupants using:
 *   - equal       : equal shares, scaled by each occupancy's share weight
 *   - percentage  : each occupant pays a percentage of the bill
 *   - fixed       : each occupant pays a fixed amount
 *
 * Proration ('daily') scales each share by days occupied / days in period.
 * Vacancy policy for prorated equal splits:
 *   - redistribute  : the whole bill is spread across occupied person-days
 *   - owner_absorbs : occupants pay only for their days; vacant days become
 *                     an explicit owner/house remainder
 *
 * All arithmetic is exact (BigInt rationals + largest-remainder rounding),
 * so line totals always reconcile to the cent. The database re-validates
 * totals and eligibility on finalize; this module powers live previews.
 */
import type { Cents } from '../money'
import { daysInclusive, overlapDays, type ISODate } from './eligibility'

export type AllocationMethod = 'equal' | 'percentage' | 'fixed'
export type Proration = 'none' | 'daily'
export type VacancyPolicy = 'redistribute' | 'owner_absorbs'

export interface Participant {
  occupantId: string
  occupancyId?: string | null
  roomId?: string | null
  name?: string
  startDate: ISODate
  endDate: ISODate | null
  /** equal: share weight (default 1). Up to 3 decimals. */
  weight?: number
  /** percentage: 0–100, up to 4 decimals. */
  percent?: number
  /** fixed: amount in cents. */
  fixedCents?: Cents
  exempt?: boolean
  /** Override eligible days (e.g. occupant moved rooms mid-period). */
  eligibleDaysOverride?: number
}

export interface AllocationInput {
  billCents: Cents
  periodStart: ISODate
  periodEnd: ISODate
  method: AllocationMethod
  proration: Proration
  vacancyPolicy: VacancyPolicy
  /** Allow any unallocated amount to be recorded as owner/house remainder. */
  allowOwnerRemainder: boolean
  participants: Participant[]
}

export interface AllocationLine {
  occupantId: string
  occupancyId: string | null
  roomId: string | null
  name?: string
  basisValue: number | null
  eligibleDays: number
  periodDays: number
  amountCents: Cents
}

export interface AllocationResult {
  lines: AllocationLine[]
  allocatedCents: Cents
  ownerRemainderCents: Cents
  /** bill − allocated − ownerRemainder. Must be 0 to finalize. */
  differenceCents: Cents
  excluded: Array<{ occupantId: string; name?: string; reason: string }>
  errors: string[]
  isValid: boolean
}

const WEIGHT_SCALE = 1000n // weights to 3 decimals
const PERCENT_SCALE = 10000n // percentages to 4 decimals

function scaled(value: number, scale: bigint, label: string): bigint {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${label} must be a non-negative number`)
  const s = Math.round(value * Number(scale))
  if (Math.abs(s - value * Number(scale)) > 1e-6) {
    throw new Error(`${label} has too many decimal places`)
  }
  return BigInt(s)
}

/** Round a non-negative rational n/d half-up to an integer. */
function roundHalfUp(n: bigint, d: bigint): bigint {
  return (2n * n + d) / (2n * d)
}

/**
 * Distribute `total` (integer) proportionally to `weights` with exact
 * largest-remainder rounding. Ties go to the earlier index. Sum === total.
 */
export function largestRemainder(total: bigint, weights: bigint[]): bigint[] {
  if (total < 0n) throw new Error('total must be non-negative')
  const sum = weights.reduce((a, b) => a + b, 0n)
  if (weights.length === 0) return []
  if (sum === 0n) {
    if (total !== 0n) throw new Error('Cannot distribute a non-zero total across zero weights')
    return weights.map(() => 0n)
  }
  const floors = weights.map((w) => (total * w) / sum)
  const rems = weights.map((w, i) => ({ i, r: (total * w) % sum }))
  let leftover = total - floors.reduce((a, b) => a + b, 0n)
  rems.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1))
  for (const { i } of rems) {
    if (leftover === 0n) break
    floors[i] += 1n
    leftover -= 1n
  }
  return floors
}

export function allocateBill(input: AllocationInput): AllocationResult {
  const errors: string[] = []
  const excluded: AllocationResult['excluded'] = []

  if (!Number.isSafeInteger(input.billCents) || input.billCents < 0) {
    return emptyResult(input, ['Bill amount must be a non-negative amount.'])
  }

  let periodDays: number
  try {
    periodDays = daysInclusive(input.periodStart, input.periodEnd)
  } catch (e) {
    return emptyResult(input, [(e as Error).message])
  }

  // 1. Eligibility
  const eligible: Array<Participant & { days: number }> = []
  const seen = new Set<string>()
  for (const p of input.participants) {
    if (seen.has(p.occupantId)) {
      errors.push(`${p.name ?? 'An occupant'} is listed more than once.`)
      continue
    }
    seen.add(p.occupantId)
    const days = p.eligibleDaysOverride ?? overlapDays(p.startDate, p.endDate, input.periodStart, input.periodEnd)
    if (days <= 0) {
      excluded.push({ occupantId: p.occupantId, name: p.name, reason: 'Not in residence during bill period' })
      continue
    }
    if (p.exempt) {
      excluded.push({ occupantId: p.occupantId, name: p.name, reason: 'Exempt by contribution arrangement' })
      continue
    }
    eligible.push({ ...p, days: Math.min(days, periodDays) })
  }

  const bill = BigInt(input.billCents)
  const pDays = BigInt(periodDays)
  const prorate = input.proration === 'daily'
  let amounts: bigint[] = []
  let basis: Array<number | null> = []

  try {
    if (input.method === 'equal') {
      const weights = eligible.map((p) => scaled(p.weight ?? 1, WEIGHT_SCALE, `Weight for ${p.name ?? 'occupant'}`))
      basis = eligible.map((p) => p.weight ?? 1)
      const effective = eligible.map((p, i) => weights[i] * (prorate ? BigInt(p.days) : 1n))
      if (prorate && input.vacancyPolicy === 'owner_absorbs') {
        // Occupants pay for their own days as if everyone were full-period
        const fullPeriod = weights.reduce((a, w) => a + w * pDays, 0n)
        const used = effective.reduce((a, b) => a + b, 0n)
        const target = fullPeriod === 0n ? 0n : roundHalfUp(bill * used, fullPeriod)
        amounts = largestRemainder(target, effective)
      } else {
        amounts = eligible.length ? largestRemainder(bill, effective) : []
      }
    } else if (input.method === 'percentage') {
      const pcts = eligible.map((p) => scaled(p.percent ?? 0, PERCENT_SCALE, `Percentage for ${p.name ?? 'occupant'}`))
      basis = eligible.map((p) => p.percent ?? 0)
      const totalPct = pcts.reduce((a, b) => a + b, 0n)
      if (totalPct > 100n * PERCENT_SCALE) {
        errors.push(`Percentages total ${formatPct(totalPct)}%, which exceeds 100%.`)
      } else {
        // raw_i = bill * pct_i/(100*S) * days_i/periodDays  → common denominator D
        const D = 100n * PERCENT_SCALE * (prorate ? pDays : 1n)
        const nums = eligible.map((p, i) => bill * pcts[i] * (prorate ? BigInt(p.days) : 1n))
        const target = roundHalfUp(nums.reduce((a, b) => a + b, 0n), D)
        amounts = largestRemainder(target, nums)
      }
    } else {
      basis = eligible.map((p) => (p.fixedCents ?? 0) / 100)
      amounts = eligible.map((p) => {
        const f = BigInt(p.fixedCents ?? 0)
        if (f < 0n) throw new Error(`Fixed amount for ${p.name ?? 'occupant'} cannot be negative`)
        return prorate ? roundHalfUp(f * BigInt(p.days), pDays) : f
      })
    }
  } catch (e) {
    errors.push((e as Error).message)
    amounts = eligible.map(() => 0n)
  }

  const lines: AllocationLine[] = eligible.map((p, i) => ({
    occupantId: p.occupantId,
    occupancyId: p.occupancyId ?? null,
    roomId: p.roomId ?? null,
    name: p.name,
    basisValue: basis[i] ?? null,
    eligibleDays: p.days,
    periodDays,
    amountCents: Number(amounts[i] ?? 0n),
  }))

  const allocated = lines.reduce((a, l) => a + l.amountCents, 0)
  const gap = input.billCents - allocated
  let ownerRemainder = 0

  if (gap < 0) {
    errors.push(`Allocations exceed the bill by ${(Math.abs(gap) / 100).toFixed(2)}.`)
  } else if (gap > 0) {
    const ownerAbsorbs = input.method === 'equal' && prorate && input.vacancyPolicy === 'owner_absorbs'
    if (input.allowOwnerRemainder || ownerAbsorbs) {
      ownerRemainder = gap
    } else if (eligible.length === 0) {
      errors.push('No eligible occupants for this bill period. Enable owner/house remainder to finalize.')
    } else {
      errors.push(
        `Allocations are ${(gap / 100).toFixed(2)} short of the bill. Adjust the split or assign the remainder to the owner/house.`,
      )
    }
  }

  const difference = input.billCents - allocated - ownerRemainder
  return {
    lines,
    allocatedCents: allocated,
    ownerRemainderCents: ownerRemainder,
    differenceCents: difference,
    excluded,
    errors,
    isValid: errors.length === 0 && difference === 0,
  }
}

function formatPct(scaledPct: bigint): string {
  return (Number(scaledPct) / Number(PERCENT_SCALE)).toString()
}

function emptyResult(input: AllocationInput, errors: string[]): AllocationResult {
  return {
    lines: [],
    allocatedCents: 0,
    ownerRemainderCents: 0,
    differenceCents: input.billCents,
    excluded: [],
    errors,
    isValid: false,
  }
}

/**
 * Validate manually edited line amounts (custom amounts after preview).
 * Mirrors the database finalize check.
 */
export function validateManualLines(
  billCents: Cents,
  lineCents: Cents[],
  ownerRemainderCents: Cents,
): { differenceCents: Cents; errors: string[] } {
  const errors: string[] = []
  if (lineCents.some((c) => !Number.isSafeInteger(c) || c < 0)) errors.push('Line amounts must be zero or more.')
  if (!Number.isSafeInteger(ownerRemainderCents) || ownerRemainderCents < 0) {
    errors.push('Owner remainder must be zero or more.')
  }
  const diff = billCents - lineCents.reduce((a, b) => a + b, 0) - ownerRemainderCents
  if (diff !== 0) {
    errors.push(
      diff > 0
        ? `Lines are ${(diff / 100).toFixed(2)} short of the bill amount.`
        : `Lines exceed the bill amount by ${(-diff / 100).toFixed(2)}.`,
    )
  }
  return { differenceCents: diff, errors }
}
