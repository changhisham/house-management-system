import { describe, expect, it } from 'vitest'
import { daysInRange } from '../dates'

describe('daysInRange', () => {
  it('lists every day of a whole-week turn', () => {
    expect(daysInRange('2026-12-28', '2027-01-03', '2026-12-01', '2027-01-31')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'])
  })
  it('keeps a turn that started before the range and cuts one that ends after it', () => {
    expect(daysInRange('2026-12-21', '2026-12-28', '2026-12-27', '2027-01-31')).toEqual(['2026-12-27', '2026-12-28'])
    expect(daysInRange('2026-12-30', '2027-01-05', '2026-12-01', '2026-12-31')).toEqual(['2026-12-30', '2026-12-31'])
  })
  it('gives one day for a one-day chore and none outside the range', () => {
    expect(daysInRange('2026-12-28', '2026-12-28', '2026-12-01', '2026-12-31')).toEqual(['2026-12-28'])
    expect(daysInRange('2026-11-01', '2026-11-07', '2026-12-01', '2026-12-31')).toEqual([])
  })
})
