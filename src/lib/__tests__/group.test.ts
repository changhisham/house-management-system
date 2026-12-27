import { describe, expect, it } from 'vitest'
import { groupRows } from '@/lib/group'

describe('groupRows', () => {
  const rows = [{ g: 'paid', n: 1 }, { g: 'unpaid', n: 2 }, { g: 'paid', n: 3 }, { g: 'other', n: 4 }]
  it('keeps every row, in order, under its label', () => {
    expect(groupRows(rows, (r) => r.g).map((x) => [x.label, x.rows.map((r) => r.n)])).toEqual([['paid', [1, 3]], ['unpaid', [2]], ['other', [4]]])
  })
  it('puts fixed labels first, skips empty ones and never drops unknown labels', () => {
    expect(groupRows(rows, (r) => r.g, ['void', 'unpaid', 'paid']).map((x) => x.label)).toEqual(['unpaid', 'paid', 'other'])
  })
})
