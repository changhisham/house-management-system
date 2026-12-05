/**
 * The demo seed must load cleanly on top of the migrations, produce
 * reconciled finalized allocations, and be fully removable without
 * touching production data.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { asSystem, createDatabase, type DB } from './harness'

const seedDir = path.resolve(import.meta.dirname, '../../supabase/seeds')
let db: DB

beforeAll(async () => {
  db = await createDatabase()
  await asSystem(db)
  await db.exec(`insert into public.properties (name) values ('Production House')`)
  await db.exec(readFileSync(path.join(seedDir, 'demo_seed.sql'), 'utf8'))
})

describe('demo seed', () => {
  it('creates a tagged demo property with data in every module', async () => {
    const r = await db.query<Record<string, number>>(`
      select (select count(*) from public.rooms)::int rooms,
             (select count(*) from public.occupants)::int occupants,
             (select count(*) from public.bills)::int bills,
             (select count(*) from public.payments)::int payments,
             (select count(*) from public.expenses)::int expenses,
             (select count(*) from public.maintenance_requests)::int maintenance,
             (select count(*) from public.assets)::int assets,
             (select count(*) from public.tasks)::int tasks,
             (select count(*) from public.house_events)::int events`)
    const c = r.rows[0]
    expect(c.rooms).toBe(5)
    expect(c.occupants).toBe(6)
    for (const v of Object.values(c)) expect(v).toBeGreaterThan(0)
  })

  it('every finalized allocation reconciles exactly to its bill', async () => {
    const r = await db.query<{ bad: number; finalized: number }>(`
      select count(*) filter (where b.amount <> a.owner_remainder + coalesce((select sum(amount) from public.bill_allocation_lines l where l.allocation_id = a.id), 0))::int bad,
             count(*)::int finalized
      from public.bill_allocations a join public.bills b on b.id = a.bill_id where a.status = 'finalized'`)
    expect(r.rows[0].finalized).toBe(10)
    expect(r.rows[0].bad).toBe(0)
  })

  it('produces the intended balance scenarios', async () => {
    const r = await db.query<{ full_name: string; outstanding: string; credit_balance: string }>(
      `select full_name, outstanding::text, credit_balance::text from public.v_occupant_balances order by full_name`,
    )
    const by = Object.fromEntries(r.rows.map((x) => [x.full_name, x]))
    expect(by['Priya Rajendran'].credit_balance).toBe('20.00')
    expect(Number(by['Daniel Wong Kah Wai'].outstanding)).toBeGreaterThan(0)
    expect(Number(by['Hafiz Iskandar'].outstanding)).toBeGreaterThan(0)
    expect(Number(by['Tan Mei Ling'].outstanding)).toBeGreaterThan(0) // reversed transfer
    expect(by['Nur Farah Nadia'].outstanding).toBe('0.00')
  })

  it('demo reset removes only demo data', async () => {
    await db.exec(readFileSync(path.join(seedDir, 'demo_reset.sql'), 'utf8'))
    const r = await db.query<{ name: string }>(`select name from public.properties`)
    expect(r.rows.map((x) => x.name)).toEqual(['Production House'])
    const left = await db.query<{ n: number }>(`select (select count(*) from public.payments) + (select count(*) from public.bills) as n`)
    expect(Number(left.rows[0].n)).toBe(0)
  })
})
