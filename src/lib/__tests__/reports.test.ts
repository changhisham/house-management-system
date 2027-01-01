import { describe, expect, it } from 'vitest'
import { payMonth, monthShares, monthsBetween, summarizeChores, summarizeCosts, summarizeMembers, summarizeTransfers } from '../reports'
import type { Chore, CostLine, MemberCost, Transfer } from '../types'

const range = { start: '2027-01-01', end: '2027-03-31' }

const line = (kind: CostLine['kind'], amount: string, spent_on: string, category_name: string = kind): CostLine => ({
  household_id: 'h', kind, source_id: `${kind}-${spent_on}-${amount}`, title: kind, category_name, category_color: '#000', spent_on, amount,
})

describe('monthsBetween', () => {
  it('lists every month in the range, across a year end', () => {
    expect(monthsBetween({ start: '2026-11-15', end: '2027-02-03' })).toEqual(['2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01'])
    expect(monthsBetween({ start: '2027-01-01', end: '2027-01-31' })).toEqual(['2027-01-01'])
  })
})

describe('summarizeCosts', () => {
  it('totals by kind, month and category in exact cents, ignoring costs outside the range', () => {
    const s = summarizeCosts([
      line('rent', '2500.00', '2027-01-01', 'Rent'),
      line('bill', '186.40', '2027-01-20', 'Electricity (TNB)'),
      line('bill', '0.10', '2027-02-02', 'Electricity (TNB)'),
      line('expense', '0.20', '2027-02-05', 'Groceries'),
      line('expense', '99.00', '2026-12-31', 'Groceries'),
    ], range)
    expect(s.totalCents).toBe(268670)
    expect(s.byKind).toEqual({ rent: 250000, bill: 18650, expense: 20 })
    expect(s.byMonth.map((m) => m.total)).toEqual([268640, 30, 0])
    expect(s.byCategory[0]).toMatchObject({ label: 'Rent', cents: 250000 })
    expect(s.byCategory.find((c) => c.label === 'Electricity (TNB)')).toMatchObject({ cents: 18650, count: 2 })
  })
})

describe('summarizeMembers', () => {
  it('compares each share with what was paid upfront', () => {
    const rows: MemberCost[] = [
      { household_id: 'h', member_id: 'a', kind: 'bill', source_id: 'b1', spent_on: '2027-01-20', share: '62.14', paid: '0' },
      { household_id: 'h', member_id: 'b', kind: 'bill', source_id: 'b1', spent_on: '2027-01-20', share: '62.13', paid: '0' },
      { household_id: 'h', member_id: 'c', kind: 'bill', source_id: 'b1', spent_on: '2027-01-20', share: '62.13', paid: '0' },
      { household_id: 'h', member_id: 'b', kind: 'bill', source_id: 'b1', spent_on: '2027-01-20', share: '0', paid: '186.40' },
    ]
    const s = summarizeMembers(rows, ['a', 'b', 'c'], range)
    expect(s.find((m) => m.memberId === 'b')).toEqual({ memberId: 'b', shareCents: 6213, paidCents: 18640, diffCents: 12427 })
    expect(s.reduce((a, m) => a + m.diffCents, 0)).toBe(0)
  })
})

describe('payMonth', () => {
  it('is the month after the billing period ends, or after the due date or the day it was added', () => {
    expect(payMonth({ billing_end: '2026-12-21', due_date: '2027-01-22', created_at: '2027-01-02T04:00:00Z' })).toBe('2027-01-01')
    expect(payMonth({ billing_end: null, due_date: '2026-12-01', created_at: '2026-11-28T04:00:00Z' })).toBe('2027-01-01')
    expect(payMonth({ billing_end: null, due_date: null, created_at: '2026-12-15T04:00:00Z' })).toBe('2027-01-01')
  })

  it('is the month it’s due when it’s paid in advance', () => {
    expect(payMonth({ billing_end: '2027-01-31', due_date: '2027-01-31', created_at: '2026-12-31T04:00:00Z' })).toBe('2027-01-01')
    expect(payMonth({ billing_end: '2027-03-31', due_date: '2027-01-05', created_at: '2026-12-31T04:00:00Z' })).toBe('2027-01-01')
  })
})

describe('monthShares', () => {
  const cost = (member_id: string, kind: MemberCost['kind'], share: string, source_id = 's', paid = '0'): MemberCost => ({ household_id: 'h', member_id, kind, source_id, spent_on: '2027-01-20', share, paid })
  it('lists rent and every bill per person, ignoring who paid upfront', () => {
    const s = monthShares([cost('a', 'rent', '800.00'), cost('a', 'bill', '62.14', 'tnb'), cost('a', 'bill', '0.10', 'water'), cost('a', 'bill', '0', 'tnb', '186.40'), cost('a', 'expense', '9.00'), cost('gone', 'bill', '5.00', 'tnb')], ['a', 'b'])
    expect(s).toEqual([
      { memberId: 'a', rentCents: 80000, bills: { tnb: 6214, water: 10 }, totalCents: 86224 },
      { memberId: 'b', rentCents: 0, bills: {}, totalCents: 0 },
      { memberId: 'gone', rentCents: 0, bills: { tnb: 500 }, totalCents: 500 },
    ])
  })
})

describe('summarizeTransfers', () => {
  const t = (over: Partial<Transfer>): Transfer => ({
    id: Math.random().toString(), household_id: 'h', from_member_id: 'b', to_member_id: 'a', amount: '100.00', transferred_on: '2027-01-05', method: 'duitnow',
    reference: null, note: null, offset_group: null, reversed_at: null, reversal_reason: null, created_by: null, created_at: '', allocated: '0', unallocated: '0', ...over,
  })
  it('counts real repayments only: not net-offs, not reversed ones', () => {
    const s = summarizeTransfers([t({}), t({ method: 'offset', amount: '50.00' }), t({ reversed_at: '2027-01-06', amount: '30.00' }), t({ from_member_id: 'c', amount: '20.00', transferred_on: '2027-02-01' })], range)
    expect(s.totalCents).toBe(12000)
    expect(s.rows).toHaveLength(2)
    expect(s.byPair[0]).toMatchObject({ from: 'b', to: 'a', cents: 10000, count: 1 })
    expect(s.byMonth.map((m) => m.cents)).toEqual([10000, 2000, 0])
  })
})

describe('summarizeChores', () => {
  const c = (over: Partial<Chore>): Chore => ({
    id: Math.random().toString(), household_id: 'h', rotation_id: null, occurrence_seq: null, title: 'x', description: null, starts_on: null, category: 'kitchen', priority: 'medium',
    due_date: null, assigned_member_id: null, rotation_member_id: null, status: 'todo', status_note: null, completed_at: null, completed_by_member_id: null,
    remind_days_before: null, created_by: null, created_at: '', updated_at: '', ...over,
  })
  it('credits whoever did it, tracks on-time, covered turns, skips and overdue', () => {
    const s = summarizeChores([
      c({ status: 'done', completed_by_member_id: 'a', completed_at: '2027-01-03T10:00:00Z', due_date: '2027-01-03', rotation_member_id: 'a' }),
      c({ status: 'done', completed_by_member_id: 'c', completed_at: '2027-01-12T10:00:00Z', due_date: '2027-01-10', rotation_member_id: 'b', category: 'garbage' }),
      c({ status: 'skipped', rotation_member_id: 'b', due_date: '2027-01-17' }),
      c({ status: 'todo', assigned_member_id: 'c', due_date: '2027-03-01' }),
      c({ status: 'done', completed_by_member_id: 'a', completed_at: '2026-12-20T10:00:00Z' }),
    ], ['a', 'b', 'c'], range, '2027-03-10')
    const by = Object.fromEntries(s.members.map((m) => [m.memberId, m]))
    expect(by.a).toMatchObject({ done: 1, onTime: 1, late: 0 })
    expect(by.c).toMatchObject({ done: 1, late: 1, covered: 1, overdueNow: 1 })
    expect(by.b).toMatchObject({ done: 0, skipped: 1 })
    expect(s.totalDone).toBe(2)
    expect(s.onTimeRate).toBe(50)
  })
})
