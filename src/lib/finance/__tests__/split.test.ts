import { describe, expect, it } from 'vitest'
import { bpToPercentString, computeSplit, evenPercentages, parsePercentToBp } from '../split'
import { suggestSettlements } from '../settle'

const M = ['a', 'b', 'c']
const cents = (r: ReturnType<typeof computeSplit>) => (r.ok ? r.shares.map((s) => s.cents) : r.error)

describe('computeSplit', () => {
  it('equal: leftover sen go to the first members in order', () => {
    expect(cents(computeSplit(10000, 'equal', M))).toEqual([3334, 3333, 3333])
    expect(cents(computeSplit(2, 'equal', M))).toEqual([1, 1, 0])
    expect(cents(computeSplit(18640, 'equal', M))).toEqual([6214, 6213, 6213])
  })

  it('percentage: largest remainder, exact total', () => {
    expect(cents(computeSplit(10000, 'percentage', M, [3333, 3333, 3334]))).toEqual([3333, 3333, 3334])
    expect(cents(computeSplit(1000, 'percentage', M, [5000, 2500, 2500]))).toEqual([500, 250, 250])
    for (const total of [1, 7, 10, 99, 101, 12345, 99999999]) {
      const r = computeSplit(total, 'percentage', M, [3334, 3333, 3333])
      expect(r.ok && r.shares.reduce((a, s) => a + s.cents, 0)).toBe(total)
    }
  })

  it('percentage: rejects totals other than 100%', () => {
    expect(cents(computeSplit(100, 'percentage', M, [3000, 3000, 3000]))).toMatch(/add up to 100% \(currently 90.00%\)/)
  })

  it('custom: must match the total', () => {
    expect(cents(computeSplit(15000, 'custom', M, [7000, 5000, 3000]))).toEqual([7000, 5000, 3000])
    expect(cents(computeSplit(15000, 'custom', M, [7000, 5000, 2000]))).toMatch(/RM 140.00 but the total is RM 150.00/)
  })

  it('validates participants', () => {
    expect(cents(computeSplit(100, 'equal', []))).toMatch(/at least one/)
    expect(cents(computeSplit(100, 'equal', ['a', 'a']))).toMatch(/only once/)
    expect(cents(computeSplit(0, 'equal', M))).toMatch(/greater than zero/)
  })

  it('equal split is exact for many random totals and group sizes', () => {
    for (let i = 0; i < 500; i++) {
      const total = 1 + Math.floor(Math.random() * 1_000_000)
      const ids = Array.from({ length: 1 + (i % 6) }, (_, k) => `m${k}`)
      const r = computeSplit(total, 'equal', ids)
      expect(r.ok && r.shares.reduce((a, s) => a + s.cents, 0)).toBe(total)
      if (r.ok) expect(Math.max(...r.shares.map((s) => s.cents)) - Math.min(...r.shares.map((s) => s.cents))).toBeLessThanOrEqual(1)
    }
  })
})

describe('percent helpers', () => {
  it('parses and formats basis points', () => {
    expect(parsePercentToBp('33.33')).toBe(3333)
    expect(parsePercentToBp('50')).toBe(5000)
    expect(parsePercentToBp('100.01')).toBeNull()
    expect(parsePercentToBp('1.234')).toBeNull()
    expect(bpToPercentString(3334)).toBe('33.34')
    expect(bpToPercentString(5000)).toBe('50')
    expect(evenPercentages(3)).toEqual([3334, 3333, 3333])
  })
})

describe('suggestSettlements', () => {
  it('uses at most n − 1 transfers and zeroes everyone', () => {
    const s = suggestSettlements([
      { memberId: 'a', cents: 5000 },
      { memberId: 'b', cents: -2000 },
      { memberId: 'c', cents: -3000 },
    ])
    expect(s).toEqual([
      { from: 'c', to: 'a', cents: 3000 },
      { from: 'b', to: 'a', cents: 2000 },
    ])
  })

  it('returns nothing when everyone is square, and refuses unbalanced input', () => {
    expect(suggestSettlements([{ memberId: 'a', cents: 0 }])).toEqual([])
    expect(() => suggestSettlements([{ memberId: 'a', cents: 1 }])).toThrow()
  })
})
