import { describe, expect, it } from 'vitest'
import { allocateBill, largestRemainder, validateManualLines, type AllocationInput, type Participant } from '../allocation'

const base = (over: Partial<AllocationInput> = {}): AllocationInput => ({
  billCents: 30000,
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  method: 'equal',
  proration: 'none',
  vacancyPolicy: 'redistribute',
  allowOwnerRemainder: false,
  participants: [],
  ...over,
})

const p = (id: string, start = '2026-01-01', end: string | null = null, extra: Partial<Participant> = {}): Participant => ({
  occupantId: id,
  name: id,
  startDate: start,
  endDate: end,
  ...extra,
})

describe('largestRemainder', () => {
  it('always sums exactly to the total', () => {
    const out = largestRemainder(100n, [1n, 1n, 1n])
    expect(out.reduce((a, b) => a + b, 0n)).toBe(100n)
    expect(out).toEqual([34n, 33n, 33n])
  })
  it('gives leftover cents to the largest remainders', () => {
    expect(largestRemainder(10n, [1n, 2n])).toEqual([3n, 7n])
  })
  it('handles zero total', () => {
    expect(largestRemainder(0n, [1n, 2n])).toEqual([0n, 0n])
  })
  it('rejects non-zero total over zero weights', () => {
    expect(() => largestRemainder(5n, [0n, 0n])).toThrow()
  })
})

describe('equal allocation', () => {
  it('splits evenly with exact cents', () => {
    const r = allocateBill(base({ billCents: 10000, participants: [p('a'), p('b'), p('c')] }))
    expect(r.lines.map((l) => l.amountCents)).toEqual([3334, 3333, 3333])
    expect(r.allocatedCents).toBe(10000)
    expect(r.differenceCents).toBe(0)
    expect(r.isValid).toBe(true)
  })

  it('respects share weights', () => {
    const r = allocateBill(base({ billCents: 30000, participants: [p('a', undefined, null, { weight: 2 }), p('b')] }))
    expect(r.lines.map((l) => l.amountCents)).toEqual([20000, 10000])
  })

  it('excludes occupants outside the period and exempt occupants', () => {
    const r = allocateBill(
      base({
        participants: [p('a'), p('b', '2026-12-05'), p('c', '2025-01-01', '2026-10-31'), p('d', undefined, null, { exempt: true })],
      }),
    )
    expect(r.lines.map((l) => l.occupantId)).toEqual(['a'])
    expect(r.lines[0].amountCents).toBe(30000)
    expect(r.excluded.map((e) => e.occupantId).sort()).toEqual(['b', 'c', 'd'])
  })

  it('daily proration redistributes vacant days among occupants', () => {
    // a: full 30 days, b: moved in on the 16th (15 days)
    const r = allocateBill(base({ billCents: 30000, proration: 'daily', participants: [p('a'), p('b', '2026-11-16')] }))
    expect(r.lines.map((l) => l.eligibleDays)).toEqual([30, 15])
    expect(r.lines.map((l) => l.amountCents)).toEqual([20000, 10000])
    expect(r.ownerRemainderCents).toBe(0)
    expect(r.isValid).toBe(true)
  })

  it('daily proration with owner_absorbs leaves vacancy to the owner', () => {
    const r = allocateBill(
      base({ billCents: 30000, proration: 'daily', vacancyPolicy: 'owner_absorbs', participants: [p('a'), p('b', '2026-11-16')] }),
    )
    // full-period equivalent: 2 people → 150 each; b pays half
    expect(r.lines.map((l) => l.amountCents)).toEqual([15000, 7500])
    expect(r.ownerRemainderCents).toBe(7500)
    expect(r.allocatedCents + r.ownerRemainderCents).toBe(30000)
    expect(r.isValid).toBe(true)
  })

  it('flags no eligible occupants unless owner remainder allowed', () => {
    expect(allocateBill(base({ participants: [] })).isValid).toBe(false)
    const ok = allocateBill(base({ participants: [], allowOwnerRemainder: true }))
    expect(ok.isValid).toBe(true)
    expect(ok.ownerRemainderCents).toBe(30000)
  })

  it('rejects duplicate occupants', () => {
    const r = allocateBill(base({ participants: [p('a'), p('a')] }))
    expect(r.isValid).toBe(false)
    expect(r.errors[0]).toMatch(/more than once/)
  })

  it('reconciles awkward amounts across many occupants', () => {
    const participants = Array.from({ length: 7 }, (_, i) => p(`o${i}`))
    const r = allocateBill(base({ billCents: 12345, participants }))
    expect(r.lines.reduce((a, l) => a + l.amountCents, 0)).toBe(12345)
    const amounts = r.lines.map((l) => l.amountCents)
    expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThanOrEqual(1)
  })
})

describe('percentage allocation', () => {
  it('allocates by percentage when totals reach 100%', () => {
    const r = allocateBill(
      base({
        method: 'percentage',
        billCents: 10001,
        participants: [p('a', undefined, null, { percent: 50 }), p('b', undefined, null, { percent: 30 }), p('c', undefined, null, { percent: 20 })],
      }),
    )
    expect(r.allocatedCents).toBe(10001)
    expect(r.lines.map((l) => l.amountCents)).toEqual([5001, 3000, 2000])
    expect(r.isValid).toBe(true)
  })

  it('reports the shortfall when under 100% and remainder not allowed', () => {
    const r = allocateBill(
      base({ method: 'percentage', participants: [p('a', undefined, null, { percent: 40 }), p('b', undefined, null, { percent: 40 })] }),
    )
    expect(r.isValid).toBe(false)
    expect(r.differenceCents).toBe(6000)
  })

  it('assigns the remainder to owner when allowed', () => {
    const r = allocateBill(
      base({
        method: 'percentage',
        allowOwnerRemainder: true,
        participants: [p('a', undefined, null, { percent: 40 }), p('b', undefined, null, { percent: 40 })],
      }),
    )
    expect(r.isValid).toBe(true)
    expect(r.ownerRemainderCents).toBe(6000)
  })

  it('rejects totals over 100%', () => {
    const r = allocateBill(
      base({ method: 'percentage', participants: [p('a', undefined, null, { percent: 70 }), p('b', undefined, null, { percent: 40 })] }),
    )
    expect(r.isValid).toBe(false)
    expect(r.errors[0]).toMatch(/exceeds 100%/)
  })

  it('supports fractional percentages exactly', () => {
    const r = allocateBill(
      base({
        method: 'percentage',
        billCents: 10000,
        participants: [
          p('a', undefined, null, { percent: 33.3333 }),
          p('b', undefined, null, { percent: 33.3333 }),
          p('c', undefined, null, { percent: 33.3334 }),
        ],
      }),
    )
    expect(r.allocatedCents).toBe(10000)
    expect(r.isValid).toBe(true)
  })
})

describe('fixed allocation', () => {
  it('validates totals against the bill', () => {
    const exact = allocateBill(
      base({ method: 'fixed', participants: [p('a', undefined, null, { fixedCents: 20000 }), p('b', undefined, null, { fixedCents: 10000 })] }),
    )
    expect(exact.isValid).toBe(true)

    const over = allocateBill(
      base({ method: 'fixed', participants: [p('a', undefined, null, { fixedCents: 20000 }), p('b', undefined, null, { fixedCents: 15000 })] }),
    )
    expect(over.isValid).toBe(false)
    expect(over.differenceCents).toBe(-5000)
  })

  it('records explicit owner remainder when short and allowed', () => {
    const r = allocateBill(
      base({ method: 'fixed', allowOwnerRemainder: true, participants: [p('a', undefined, null, { fixedCents: 10000 })] }),
    )
    expect(r.ownerRemainderCents).toBe(20000)
    expect(r.isValid).toBe(true)
  })

  it('prorates fixed amounts by days', () => {
    const r = allocateBill(
      base({
        method: 'fixed',
        proration: 'daily',
        allowOwnerRemainder: true,
        participants: [p('a', '2026-11-21', null, { fixedCents: 15000 })],
      }),
    )
    expect(r.lines[0].eligibleDays).toBe(10)
    expect(r.lines[0].amountCents).toBe(5000)
    expect(r.ownerRemainderCents).toBe(25000)
  })
})

describe('validateManualLines', () => {
  it('reports differences', () => {
    expect(validateManualLines(1000, [500, 400], 100).errors).toEqual([])
    expect(validateManualLines(1000, [500, 400], 0).differenceCents).toBe(100)
    expect(validateManualLines(1000, [600, 500], 0).errors[0]).toMatch(/exceed/)
  })
})
