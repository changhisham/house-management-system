import { describe, expect, it } from 'vitest'
import { autoAllocate, validatePaymentAllocations, type Receivable } from '../paymentAllocation'
import { creditBalance, houseSummary, occupantBalance, receivableTotals } from '../balances'
import { daysInclusive, eligibleOccupancies, isEligible, overlapDays } from '../eligibility'
import { formatMoney, fromCents, parseMoneyInput, toCents } from '../../money'

const recv = (id: string, due: string, cents: number, kind: Receivable['kind'] = 'bill_line'): Receivable => ({
  id,
  kind,
  dueDate: due,
  description: id,
  outstandingCents: cents,
})

describe('money', () => {
  it('parses decimals exactly', () => {
    expect(toCents('0.1')).toBe(10)
    expect(toCents('1234.56')).toBe(123456)
    expect(toCents(0.29)).toBe(29)
    expect(toCents('-5.05')).toBe(-505)
    expect(toCents('12.50')).toBe(1250)
    expect(toCents(null)).toBe(0)
  })
  it('rejects more than 2 decimals', () => {
    expect(() => toCents('1.234')).toThrow()
  })
  it('round-trips', () => {
    for (const c of [0, 1, 99, 100, 123456, -505]) expect(toCents(fromCents(c))).toBe(c)
  })
  it('validates input', () => {
    expect(parseMoneyInput('1,200.5')).toBe(120050)
    expect(() => parseMoneyInput('12.345')).toThrow()
    expect(() => parseMoneyInput('abc')).toThrow()
  })
  it('formats MYR', () => {
    expect(formatMoney(123450)).toBe('RM 1,234.50')
    expect(formatMoney(-500)).toBe('−RM 5.00')
  })
})

describe('occupancy eligibility', () => {
  it('counts inclusive days', () => {
    expect(daysInclusive('2026-11-01', '2026-11-30')).toBe(30)
    expect(daysInclusive('2028-02-01', '2028-02-29')).toBe(29)
  })
  it('computes overlap', () => {
    expect(overlapDays('2026-11-10', null, '2026-11-01', '2026-11-30')).toBe(21)
    expect(overlapDays('2026-10-01', '2026-11-05', '2026-11-01', '2026-11-30')).toBe(5)
    expect(overlapDays('2026-12-01', null, '2026-11-01', '2026-11-30')).toBe(0)
    expect(overlapDays('2026-11-30', '2026-11-30', '2026-11-01', '2026-11-30')).toBe(1)
  })
  it('move-out on first day of period is still eligible for one day', () => {
    expect(isEligible('2026-01-01', '2026-11-01', '2026-11-01', '2026-11-30')).toBe(true)
    expect(isEligible('2026-01-01', '2026-10-31', '2026-11-01', '2026-11-30')).toBe(false)
  })
  it('sums days for occupants who moved rooms mid-period', () => {
    const rows = eligibleOccupancies(
      [
        { id: 'o1', occupant_id: 'a', room_id: 'r1', start_date: '2026-01-01', end_date: '2026-11-10' },
        { id: 'o2', occupant_id: 'a', room_id: 'r2', start_date: '2026-11-11', end_date: null },
        { id: 'o3', occupant_id: 'b', room_id: 'r3', start_date: '2026-12-01', end_date: null },
      ],
      '2026-11-01',
      '2026-11-30',
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].eligible_days).toBe(30)
    expect(rows[0].id).toBe('o2') // longest overlap (20 days)
  })
})

describe('payment allocation', () => {
  const receivables = [recv('nov', '2026-11-20', 5000), recv('oct', '2026-10-20', 3000), recv('charge', '2026-11-01', 2000, 'charge')]

  it('auto-allocates oldest first', () => {
    const r = autoAllocate(7000, receivables)
    expect(r.allocations).toEqual([
      { receivableId: 'oct', kind: 'bill_line', amountCents: 3000 },
      { receivableId: 'charge', kind: 'charge', amountCents: 2000 },
      { receivableId: 'nov', kind: 'bill_line', amountCents: 2000 },
    ])
    expect(r.excessCents).toBe(0)
  })

  it('reports excess when payment exceeds all outstanding', () => {
    const r = autoAllocate(12000, receivables)
    expect(r.allocatedCents).toBe(10000)
    expect(r.excessCents).toBe(2000)
  })

  it('never allocates more than outstanding', () => {
    const errors = validatePaymentAllocations(5000, [{ receivableId: 'oct', kind: 'bill_line', amountCents: 3500 }], receivables, true).errors
    expect(errors.join()).toMatch(/exceeds its outstanding/)
  })

  it('never allocates more than the payment', () => {
    const v = validatePaymentAllocations(
      4000,
      [
        { receivableId: 'oct', kind: 'bill_line', amountCents: 3000 },
        { receivableId: 'nov', kind: 'bill_line', amountCents: 2000 },
      ],
      receivables,
      false,
    )
    expect(v.errors.join()).toMatch(/exceed the payment/)
  })

  it('requires the explicit credit flow for unallocated money', () => {
    const allocations = [{ receivableId: 'oct', kind: 'bill_line' as const, amountCents: 3000 }]
    expect(validatePaymentAllocations(4000, allocations, receivables, false).errors.join()).toMatch(/unallocated/)
    const ok = validatePaymentAllocations(4000, allocations, receivables, true)
    expect(ok.errors).toEqual([])
    expect(ok.excessCents).toBe(1000)
  })

  it('rejects duplicate targets and zero payments', () => {
    const dup = validatePaymentAllocations(
      2000,
      [
        { receivableId: 'oct', kind: 'bill_line', amountCents: 1000 },
        { receivableId: 'oct', kind: 'bill_line', amountCents: 1000 },
      ],
      receivables,
      false,
    )
    expect(dup.errors.join()).toMatch(/more than once/)
    expect(() => autoAllocate(0, receivables)).toThrow()
  })
})

describe('balances from ledger', () => {
  it('computes outstanding including adjustments, reversals and credit', () => {
    const t = receivableTotals({
      id: 'x',
      dueDate: '2026-11-20',
      originalCents: 10000,
      adjustmentsCents: [-1000],
      paymentAllocationsCents: [5000, 3000, -3000], // second payment reversed
      creditAppliedCents: [1000],
    })
    expect(t.chargedCents).toBe(9000)
    expect(t.paidCents).toBe(6000)
    expect(t.outstandingCents).toBe(3000)
  })

  it('computes credit balance and validates signs', () => {
    expect(
      creditBalance([
        { type: 'overpayment', amountCents: 5000 },
        { type: 'applied', amountCents: -2000 },
        { type: 'refund', amountCents: -1000 },
      ]),
    ).toBe(2000)
    expect(() => creditBalance([{ type: 'refund', amountCents: 100 }])).toThrow()
  })

  it('aggregates an occupant balance with overdue', () => {
    const b = occupantBalance(
      [
        { id: 'a', dueDate: '2026-10-20', originalCents: 3000, adjustmentsCents: [], paymentAllocationsCents: [1000], creditAppliedCents: [] },
        { id: 'b', dueDate: '2026-12-20', originalCents: 4000, adjustmentsCents: [], paymentAllocationsCents: [], creditAppliedCents: [] },
      ],
      [{ type: 'overpayment', amountCents: 500 }],
      '2026-12-05',
    )
    expect(b).toEqual({
      chargedCents: 7000,
      paidCents: 1000,
      outstandingCents: 6000,
      overdueCents: 2000,
      creditCents: 500,
      netCents: 5500,
    })
  })

  it('keeps costs, allocations and collections separate (no double counting)', () => {
    const s = houseSummary({
      billCents: [30000],
      expenseCents: [5000],
      allocatedCents: [27000],
      ownerRemainderCents: [3000],
      paymentsNetCents: [20000, -5000],
      refundsCents: [1000],
    })
    expect(s.houseCostsCents).toBe(35000) // collections NOT added
    expect(s.allocatedCents + s.ownerShareCents).toBe(30000) // bills only, never expenses
    expect(s.collectedCents).toBe(15000)
  })
})
