import { describe, expect, it } from 'vitest'
import { computeTax } from '../tax'

describe('computeTax', () => {
  it('adds a single SST', () => {
    const r = computeTax(10000, [{ name: 'SST', bp: 600, onTop: false }])
    expect(r.taxCents).toBe(600)
    expect(r.totalCents).toBe(10600)
  })

  it('charges each tax on the amount before tax by default', () => {
    const r = computeTax(10000, [
      { name: 'Service charge', bp: 1000, onTop: false },
      { name: 'SST', bp: 600, onTop: false },
    ])
    expect(r.lines.map((l) => l.cents)).toEqual([1000, 600])
    expect(r.totalCents).toBe(11600)
  })

  it('can charge a tax on top of the ones above it', () => {
    const r = computeTax(10000, [
      { name: 'Service charge', bp: 1000, onTop: false },
      { name: 'SST', bp: 600, onTop: true },
    ])
    expect(r.lines[1].cents).toBe(660)
    expect(r.totalCents).toBe(11660)
  })

  it('rounds each charge to the nearest sen', () => {
    const r = computeTax(4590, [{ name: 'SST', bp: 600, onTop: false }]) // 2.754
    expect(r.lines[0].cents).toBe(275)
    expect(computeTax(4575, [{ name: 'SST', bp: 600, onTop: false }]).lines[0].cents).toBe(275) // 2.745 → 2.75
  })

  it('works with no taxes and odd percentages', () => {
    expect(computeTax(1234, []).totalCents).toBe(1234)
    expect(computeTax(10000, [{ name: 'X', bp: 1250, onTop: false }]).totalCents).toBe(11250)
  })
})
