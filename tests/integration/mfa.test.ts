import { beforeAll, describe, expect, it } from 'vitest'
import { asSystem, createDatabase, rejects, type DB } from './harness'
import { setupHousehold, type Household } from './fixtures'

let db: DB
let h: Household

/** Act as a user whose session is at the given assurance level. */
async function as(userId: string, aal: 'aal1' | 'aal2') {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${userId}', false);
    select set_config('request.jwt.claims', '{"sub":"${userId}","aal":"${aal}"}', false); set role authenticated;`)
}
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows

beforeAll(async () => {
  db = await createDatabase()
  h = await setupHousehold(db)
  await asSystem(db)
  await db.query(`select set_config('request.jwt.claims', '', false)`)
})

describe('optional two-step login', () => {
  it('changes nothing for people who haven’t turned it on', async () => {
    await as(h.users.ben, 'aal1')
    expect((await q(`select id from household_members where household_id = $1`, [h.householdId])).length).toBe(3)
  })

  it('an unfinished setup (unverified factor) doesn’t count', async () => {
    await asSystem(db)
    await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'unverified')`, [h.users.ben])
    await as(h.users.ben, 'aal1')
    expect((await q(`select id from household_members where household_id = $1`, [h.householdId])).length).toBe(3)
  })

  it('once it’s on, a password-only session sees and changes nothing, even through the API', async () => {
    await asSystem(db)
    await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [h.users.ben])
    await as(h.users.ben, 'aal1')
    expect(await q(`select id from households`)).toEqual([])
    expect(await q(`select id from household_members where household_id = $1`, [h.householdId])).toHaveLength(1) // only his own row
    expect(await q(`select id from bill_categories`)).toEqual([])
    expect(await q(`select id from profiles where id <> $1`, [h.users.ben])).toEqual([])
    await rejects(q(`select public.record_expense(p_household => $1, p_category => $2, p_description => 'x', p_amount => 10, p_spent_on => '2026-12-01', p_paid_by => $3, p_split_method => 'equal', p_members => array[$3]::uuid[])`,
      [h.householdId, h.expenseCategory, h.members.ben]), /two-step login code/)
    await rejects(q(`select public.post_announcement($1, 'x', 'y')`, [h.householdId]), /two-step login code/)
  })

  it('after the code is entered (aal2), everything works again', async () => {
    await as(h.users.ben, 'aal2')
    expect((await q(`select id from households`)).length).toBe(1)
    expect((await q(`select id from household_members where household_id = $1`, [h.householdId])).length).toBe(3)
    const r = await q<{ id: string }>(`select public.post_announcement($1, 'Two-step works', 'ok') id`, [h.householdId])
    expect(r[0].id).toBeTruthy()
  })

  it('housemates without it are unaffected by Ben turning it on', async () => {
    await as(h.users.chloe, 'aal1')
    expect((await q(`select id from household_members where household_id = $1`, [h.householdId])).length).toBe(3)
  })

  it('the checks themselves aren’t callable from the API', async () => {
    await as(h.users.ben, 'aal2')
    await rejects(q(`select public.mfa_satisfied()`), /permission denied/)
  })
})
