import { beforeAll, describe, expect, it } from 'vitest'
import { asSystem, call, createDatabase, one, rejects, rows, type DB } from './harness'
import { setupHousehold, type Household } from './fixtures'

let db: DB
let h: Household
let other: Household
let thisMonth: string

const monthAdd = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 10)
}
// Run the monthly job as Ben opening the app on `day` (the app calls it as whoever opens it).
const syncAt = async (day: string) => {
  await asSystem(db)
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [h.users.ben])
  return (await one<{ r: { bills_created: number; bills_to_enter: number; rent_created: boolean } }>(db, `select public.sync_household_at($1, $2::date) r`, [h.householdId, day])).r
}
const billsTitled = (like: string) => rows<{ id: string; title: string; amount: string; due_date: string; status: string }>(db, h.users.ben, `select id, title, amount, due_date::text, status from bills where title like $1 order by due_date`, [like])

beforeAll(async () => {
  db = await createDatabase()
  h = await setupHousehold(db)
  other = await setupHousehold(db, '2')
  await asSystem(db)
  thisMonth = (await one<{ m: string }>(db, `select date_trunc('month', public.kl_today())::date::text m`)).m
})

describe('repeating bills', () => {
  let unifi: string
  let tnb: string

  it('a fixed-amount bill is created for this month straight away, once', async () => {
    const { aiman, ben, chloe } = h.members
    unifi = await call<string>(db, h.users.chloe, 'create_recurring_bill', {
      p_household: h.householdId, p_category: h.billCategory, p_title: 'Unifi', p_split_method: 'equal', p_members: [aiman, ben, chloe], p_amount: 139, p_provider: 'Unifi', p_due_day: 15,
    })
    const b = await billsTitled('Unifi %')
    expect(b).toHaveLength(1)
    expect(b[0]).toMatchObject({ amount: '139.00', status: 'unpaid', due_date: `${thisMonth.slice(0, 8)}15` })
    const splits = await rows<{ share_amount: string }>(db, h.users.ben, `select share_amount from bill_splits where bill_id = $1 order by share_amount desc`, [b[0].id])
    expect(splits.map((s) => s.share_amount)).toEqual(['46.34', '46.33', '46.33'])
    // Opening the app again changes nothing.
    expect(await syncAt(`${thisMonth.slice(0, 8)}20`)).toMatchObject({ bills_created: 0 })
    expect(await billsTitled('Unifi %')).toHaveLength(1)
  })

  it('a varying bill waits for its amount, then uses the saved split', async () => {
    const { aiman, ben, chloe } = h.members
    tnb = await call<string>(db, h.users.aiman, 'create_recurring_bill', {
      p_household: h.householdId, p_category: h.billCategory, p_title: 'TNB', p_split_method: 'percentage', p_members: [aiman, ben, chloe], p_values: [4000, 3000, 3000], p_due_day: 25,
    })
    expect(await billsTitled('TNB %')).toHaveLength(0)
    const run = (await rows<{ id: string; status: string }>(db, h.users.ben, `select id, status from recurring_bill_runs where recurring_bill_id = $1`, [tnb]))[0]
    expect(run.status).toBe('awaiting')
    expect((await rows(db, h.users.ben, `select 1 from notifications where kind = 'bill-to-enter'`)).length).toBe(1)
    const bill = await call<string>(db, h.users.ben, 'complete_recurring_run', { p_run: run.id, p_amount: 200 })
    const splits = await rows<{ share_amount: string }>(db, h.users.ben, `select share_amount from bill_splits where bill_id = $1 order by share_amount desc`, [bill])
    expect(splits.map((s) => s.share_amount)).toEqual(['80.00', '60.00', '60.00'])
    await rejects(call(db, h.users.ben, 'complete_recurring_run', { p_run: run.id, p_amount: 200 }), /already been dealt with/)
  })

  it('catches up on months nobody opened the app, and a month can be skipped', async () => {
    const created = await syncAt(monthAdd(thisMonth, 2))
    expect(created).toMatchObject({ bills_created: 2, bills_to_enter: 2 })
    expect((await billsTitled('Unifi %')).map((b) => b.due_date.slice(0, 7))).toEqual([0, 1, 2].map((n) => monthAdd(thisMonth, n).slice(0, 7)))
    const waiting = await rows<{ id: string }>(db, h.users.ben, `select id from recurring_bill_runs where recurring_bill_id = $1 and status = 'awaiting' order by period_month`, [tnb])
    expect(waiting).toHaveLength(2)
    await call(db, h.users.chloe, 'skip_recurring_run', { p_run: waiting[0].id, p_note: 'Landlord paid this one' })
    const left = await rows(db, h.users.ben, `select id from recurring_bill_runs where recurring_bill_id = $1 and status = 'awaiting'`, [tnb])
    expect(left).toHaveLength(1)
  })

  it('pausing and resuming never back-fills the paused months', async () => {
    await call(db, h.users.ben, 'set_recurring_active', { p_template: unifi, p_active: false })
    expect(await syncAt(monthAdd(thisMonth, 5))).toMatchObject({ bills_created: 0 })
    // Resume "now" (the function uses today's month), so no extra bills appear.
    await call(db, h.users.ben, 'set_recurring_active', { p_template: unifi, p_active: true })
    expect(await billsTitled('Unifi %')).toHaveLength(3)
  })

  it('rejects splits that can’t work', async () => {
    const { aiman, ben } = h.members
    await rejects(call(db, h.users.ben, 'create_recurring_bill', { p_household: h.householdId, p_category: h.billCategory, p_title: 'Water', p_split_method: 'custom', p_members: [aiman, ben], p_values: [10, 20] }), /Custom amounts need a fixed bill amount/)
    await rejects(call(db, h.users.ben, 'create_recurring_bill', { p_household: h.householdId, p_category: h.billCategory, p_title: 'Water', p_split_method: 'percentage', p_members: [aiman, ben], p_values: [5000, 4000] }), /100/)
    await rejects(call(db, h.users.ben, 'create_recurring_bill', { p_household: h.householdId, p_category: h.billCategory, p_title: 'Water', p_split_method: 'equal', p_members: [aiman, ben], p_due_day: 31 }), /due day/)
  })

  it('only the creator or owner can delete a template; its bills stay', async () => {
    await rejects(call(db, h.users.ben, 'delete_recurring_bill', { p_template: unifi }), /Only whoever set it up/)
    await call(db, h.users.chloe, 'delete_recurring_bill', { p_template: unifi })
    expect(await billsTitled('Unifi %')).toHaveLength(3)
    expect(await rows(db, other.users.aiman, `select id from recurring_bills`)).toHaveLength(0)
    await rejects(rows(db, h.users.ben, `insert into recurring_bills (household_id, category_id, title, split_method, members, next_month) values ($1, $2, 'x', 'equal', array[$3]::uuid[], '2026-12-01')`, [h.householdId, h.billCategory, h.members.ben]), /permission denied/)
  })
})

describe('automatic rent', () => {
  it('does nothing until it’s switched on with a collector', async () => {
    expect(await syncAt(monthAdd(thisMonth, 1))).toMatchObject({ rent_created: false })
    await asSystem(db)
    await db.query(`update household_settings set auto_rent = true, rent_due_day = 5 where household_id = $1`, [h.householdId])
    expect(await syncAt(monthAdd(thisMonth, 1))).toMatchObject({ rent_created: false }) // no collector, no shares yet
  })

  it('creates each month’s rent from everyone’s usual share, once', async () => {
    const { aiman, ben, chloe } = h.members
    for (const [m, amt] of [[aiman, 950], [ben, 800], [chloe, 750]] as const) await call(db, h.users.aiman, 'update_member', { p_member: m, p_default_rent: amt })
    await asSystem(db)
    await db.query(`update household_settings set rent_collector_member_id = $2 where household_id = $1`, [h.householdId, aiman])
    const month = monthAdd(thisMonth, 1)
    expect(await syncAt(month)).toMatchObject({ rent_created: true })
    expect(await syncAt(month)).toMatchObject({ rent_created: false })
    const p = await rows<{ id: string; total_rent: string; due_date: string; collector_member_id: string }>(db, h.users.ben, `select id, total_rent, due_date::text, collector_member_id from rent_periods where period_month = $1`, [month])
    expect(p).toHaveLength(1)
    expect(p[0]).toMatchObject({ total_rent: '2500.00', due_date: `${month.slice(0, 8)}05`, collector_member_id: aiman })
    const owed = await rows<{ amount: string }>(db, h.users.ben, `select amount from obligations where source_type = 'rent' and source_id = $1 order by amount desc`, [p[0].id])
    expect(owed.map((o) => o.amount)).toEqual(['800.00', '750.00'])
  })

  it('never recreates a month someone deliberately voided', async () => {
    const month = monthAdd(thisMonth, 1)
    const p = (await rows<{ id: string }>(db, h.users.aiman, `select id from rent_periods where period_month = $1`, [month]))[0]
    await call(db, h.users.aiman, 'void_rent_period', { p_period: p.id, p_reason: 'Moved out early' })
    expect(await syncAt(month)).toMatchObject({ rent_created: false })
    expect(await syncAt(monthAdd(thisMonth, 2))).toMatchObject({ rent_created: true })
  })
})
