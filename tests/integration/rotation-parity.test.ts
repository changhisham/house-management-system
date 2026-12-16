/**
 * The calendar previews future rotation turns in TypeScript. They must land
 * on exactly the dates and people the database will later generate.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { projectTurns, rotationDue, type Frequency } from '@/lib/chores/rotation'
import { asSystem, call, createDatabase, one, type DB } from './harness'
import { setupHousehold, type Household } from './fixtures'

let db: DB
let h: Household

beforeAll(async () => {
  db = await createDatabase()
  h = await setupHousehold(db)
})

const FREQS: Frequency[] = ['daily', 'weekly', 'monthly']

describe('SQL ↔ TS rotation parity', () => {
  it('due dates match for 300 random schedules, including month ends and leap years', async () => {
    await asSystem(db)
    const cases = Array.from({ length: 300 }, (_, i) => {
      const day = i % 5 === 0 ? 28 + (i % 4) : 1 + Math.floor(Math.random() * 28)
      const month = 1 + Math.floor(Math.random() * 12)
      const anchor = `${2026 + (i % 4)}-${String(month).padStart(2, '0')}-${String(Math.min(day, new Date(2026 + (i % 4), month, 0).getDate())).padStart(2, '0')}`
      return { f: FREQS[i % 3], k: 1 + Math.floor(Math.random() * 12), anchor, steps: Math.floor(Math.random() * 60) }
    })
    for (const c of cases) {
      const sql = await one<{ d: string }>(db, `select public.rotation_due($1, $2, $3::date, $4)::text d`, [c.f, c.k, c.anchor, c.steps])
      expect(rotationDue(c.f, c.k, c.anchor, c.steps), JSON.stringify(c)).toBe(sql.d)
    }
  })

  it('projected turns are exactly what the server generates later', async () => {
    const { aiman, ben, chloe } = h.members
    await asSystem(db)
    const today = (await one<{ d: string }>(db, `select public.kl_today()::text d`)).d
    const id = await call<string>(db, h.users.aiman, 'create_chore_rotation', {
      p_household: h.householdId, p_title: 'Clean the bathroom', p_frequency: 'weekly', p_interval: 1,
      p_start_date: today, p_members: [ben, chloe, aiman],
    })
    await asSystem(db)
    const r = await one<Parameters<typeof projectTurns>[0]>(db, `select id, frequency, interval_count, anchor_date::text, anchor_seq, generated_count, member_order, next_index, is_active from chore_rotations where id = $1`, [id])
    const until = new Date(`${today}T00:00:00Z`)
    until.setUTCDate(until.getUTCDate() + 70)
    const untilISO = until.toISOString().slice(0, 10)
    const projected = projectTurns(r, untilISO)
    await db.query(`select public.generate_rotation_turns($1, ($2::date - 6))`, [id, untilISO]) // weekly lookahead is 6 days
    const actual = (await db.query<{ occurrence_seq: number; due_date: string; rotation_member_id: string }>(
      `select occurrence_seq, due_date::text, rotation_member_id from chores where rotation_id = $1 and occurrence_seq >= $2 order by occurrence_seq`, [id, r.generated_count],
    )).rows
    expect(projected.length).toBeGreaterThan(5)
    expect(actual.map((a) => [a.occurrence_seq, a.due_date, a.rotation_member_id])).toEqual(projected.map((p) => [p.seq, p.due, p.memberId]))
  })
})

describe('SQL ↔ TS whole-period turns', () => {
  it('projected weekly and monthly whole-period turns match what the server generates', async () => {
    const { aiman, ben, chloe } = h.members
    await asSystem(db)
    const today = (await one<{ d: string }>(db, `select public.kl_today()::text d`)).d
    for (const [frequency, interval, start] of [['weekly', 1, today], ['weekly', 2, today], ['monthly', 1, '2027-01-31']] as const) {
      const id = await call<string>(db, h.users.aiman, 'create_chore_rotation', {
        p_household: h.householdId, p_title: `Duty ${frequency}${interval}`, p_frequency: frequency, p_interval: interval,
        p_start_date: start, p_members: [ben, chloe, aiman], p_turn_length: 'period',
      })
      await asSystem(db)
      const r = await one<Parameters<typeof projectTurns>[0]>(db, `select id, frequency, interval_count, anchor_date::text, anchor_seq, generated_count, member_order, next_index, is_active, turn_length from chore_rotations where id = $1`, [id])
      const projected = projectTurns(r, '2027-08-01')
      // Whole-period turns appear when the period starts, so "today" = the last projected start.
      await db.query(`select public.generate_rotation_turns($1, $2::date)`, [id, projected.at(-1)!.due])
      const actual = (await db.query<{ occurrence_seq: number; starts_on: string; due_date: string; rotation_member_id: string }>(
        `select occurrence_seq, starts_on::text, due_date::text, rotation_member_id from chores where rotation_id = $1 and occurrence_seq >= $2 order by occurrence_seq`, [id, r.generated_count])).rows
      expect(projected.length).toBeGreaterThan(3)
      expect(actual.map((a) => [a.occurrence_seq, a.starts_on, a.due_date, a.rotation_member_id])).toEqual(projected.map((p) => [p.seq, p.due, p.end, p.memberId]))
    }
  })
})
