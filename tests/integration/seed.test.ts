import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { asSystem, createDatabase, createUser, one, type DB } from './harness'

let db: DB

beforeAll(async () => {
  db = await createDatabase()
  await createUser(db, 'aiman@demo.homebase.test', 'Aiman Hakim')
  await createUser(db, 'ben@demo.homebase.test', 'Benjamin Tan')
  await createUser(db, 'chloe@demo.homebase.test', 'Chloe Lim')
  await asSystem(db)
  await db.exec(readFileSync(path.resolve(import.meta.dirname, '../../supabase/seeds/demo_data.sql'), 'utf8'))
})

describe('demo seed', () => {
  it('creates a three-member house with rent, bills, expenses and repayments', async () => {
    const c = await one<{ m: number; b: number; e: number; r: number; t: number }>(db, `
      select (select count(*) from household_members)::int m, (select count(*) from bills)::int b,
             (select count(*) from shared_expenses)::int e, (select count(*) from rent_periods)::int r,
             (select count(*) from money_transfers)::int t`)
    expect(c).toEqual({ m: 3, b: 4, e: 4, r: 2, t: 6 })
  })

  it('leaves consistent balances and the expected rent states', async () => {
    const s = await one<{ s: string }>(db, `select sum(net)::numeric(12,2) s from v_member_balances`)
    expect(s.s).toBe('0.00')
    const states = await db.query<{ status: string }>(`select status from v_rent_periods order by period_month`)
    expect(states.rows.map((r) => r.status)).toEqual(['settled', 'collecting'])
  })

  it('sets up rotations with history, a covered turn and house events', async () => {
    const c = await one<{ rot: number; done: number; covered: number; overdue: number; events: number; comments: number }>(db, `
      select (select count(*) from chore_rotations)::int rot,
             (select count(*) from chores where status = 'done')::int done,
             (select count(*) from chores where rotation_member_id <> assigned_member_id)::int covered,
             (select count(*) from chores where status = 'todo' and due_date < current_date)::int overdue,
             (select count(*) from house_events)::int events,
             (select count(*) from comments)::int comments`)
    expect(c).toEqual({ rot: 4, done: 5, covered: 1, overdue: 1, events: 3, comments: 4 })
  })

  it('is safe to run twice', async () => {
    await db.exec(readFileSync(path.resolve(import.meta.dirname, '../../supabase/seeds/demo_data.sql'), 'utf8'))
    const c = await one<{ n: number }>(db, `select count(*)::int n from households`)
    expect(c.n).toBe(1)
  })
})
