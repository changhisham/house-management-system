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
    expect(c).toEqual({ m: 3, b: 4, e: 5, r: 2, t: 6 })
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
             (select count(*) from chores where status = 'todo' and due_date < public.kl_today())::int overdue,
             (select count(*) from house_events)::int events,
             (select count(*) from comments where target_type in ('chore', 'house_event'))::int comments`)
    expect(c).toEqual({ rot: 4, done: 5, covered: 1, overdue: 1, events: 3, comments: 4 })
  })

  it('fills the notice board, remarks and repairs', async () => {
    const c = await one<{ notices: number; pinned: number; unread_chloe: number; remarks: number; converted: number; issues: number; shared: number }>(db, `
      select (select count(*) from announcements)::int notices,
             (select count(*) from announcements where pinned_at is not null)::int pinned,
             (select count(*) from announcements a where not exists (
                select 1 from announcement_reads r join household_members m on m.id = r.member_id join profiles p on p.id = m.user_id
                where r.announcement_id = a.id and p.email = 'chloe@demo.homebase.test'))::int unread_chloe,
             (select count(*) from remarks)::int remarks,
             (select count(*) from remarks where converted_to_id is not null)::int converted,
             (select count(*) from maintenance_issues)::int issues,
             (select count(*) from maintenance_issues where expense_id is not null)::int shared`)
    expect(c).toEqual({ notices: 3, pinned: 1, unread_chloe: 1, remarks: 4, converted: 2, issues: 5, shared: 1 })
  })

  it('lists the inventory, linked to its expense and repairs', async () => {
    const c = await one<{ items: number; landlord: number; personal: number; linked_expense: number; item_issues: number }>(db, `
      select (select count(*) from inventory_items)::int items,
             (select count(*) from inventory_items where ownership = 'landlord')::int landlord,
             (select count(*) from inventory_items where ownership = 'personal')::int personal,
             (select count(*) from inventory_items where expense_id is not null)::int linked_expense,
             (select count(*) from maintenance_issues where inventory_item_id is not null)::int item_issues`)
    expect(c).toEqual({ items: 6, landlord: 3, personal: 1, linked_expense: 1, item_issues: 1 })
    // Reports and the dashboard agree, and only count costs.
    const r = await one<{ lines: string; monthly: string; shares: string }>(db, `
      select (select sum(amount)::numeric(12,2)::text from v_cost_lines) lines,
             (select sum(amount)::numeric(12,2)::text from v_monthly_spending) monthly,
             (select sum(share)::numeric(12,2)::text from v_member_costs) shares`)
    expect(r.lines).toBe(r.monthly)
    expect(r.shares).toBe(r.lines)
  })

  it('is safe to run twice', async () => {
    await db.exec(readFileSync(path.resolve(import.meta.dirname, '../../supabase/seeds/demo_data.sql'), 'utf8'))
    const c = await one<{ n: number }>(db, `select count(*)::int n from households`)
    expect(c.n).toBe(1)
  })
})
