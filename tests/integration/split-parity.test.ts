/**
 * The TypeScript split engine (used for live previews) must produce exactly
 * what the database stores. Run both over many random inputs.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { computeSplit, type SplitMethod } from '@/lib/finance/split'
import { fromCents } from '@/lib/money'
import { createDatabase, rows, type DB } from './harness'
import { setupHousehold, type Household } from './fixtures'

let db: DB
let h: Household

beforeAll(async () => {
  db = await createDatabase()
  h = await setupHousehold(db)
})

function randomBp(n: number): number[] {
  const cuts = Array.from({ length: n - 1 }, () => Math.floor(Math.random() * 10001)).sort((a, b) => a - b)
  return [...cuts, 10000].map((c, i) => c - (i === 0 ? 0 : cuts[i - 1]))
}

describe('SQL ↔ TS split parity', () => {
  it('matches for 150 random equal / percentage splits', async () => {
    const ids = [h.members.aiman, h.members.ben, h.members.chloe]
    for (let i = 0; i < 150; i++) {
      const total = 1 + Math.floor(Math.random() * 5_000_000)
      const members = ids.slice(0, 1 + (i % 3))
      const method: SplitMethod = i % 2 ? 'equal' : 'percentage'
      const values = method === 'percentage' ? randomBp(members.length) : []
      const ts = computeSplit(total, method, members, values)
      const sql = await rows<{ share_amount: string }>(db, h.users.aiman, `select share_amount from compute_splits($1, $2, $3, $4)`, [
        fromCents(total), method, members, method === 'percentage' ? values : null,
      ])
      expect(ts.ok).toBe(true)
      if (ts.ok) expect(ts.shares.map((s) => fromCents(s.cents))).toEqual(sql.map((r) => r.share_amount))
    }
  })
})
