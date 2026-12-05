import { beforeAll, describe, expect, it } from 'vitest'
import { asSystem, call, createDatabase, createUser, one, rejects, rows, type DB } from './harness'
import { setupHousehold, type Household } from './fixtures'

let db: DB
let h: Household
let other: Household

beforeAll(async () => {
  db = await createDatabase()
  h = await setupHousehold(db)
  other = await setupHousehold(db, '2')
})

describe('household creation & invitations', () => {
  it('creates the owner, the three members and default categories', async () => {
    const members = await rows<{ role: string }>(db, h.users.ben, `select role from household_members where household_id = $1 order by sort_order`, [h.householdId])
    expect(members.map((m) => m.role)).toEqual(['owner', 'member', 'member'])
    const cats = await rows(db, h.users.chloe, `select * from bill_categories where household_id = $1`, [h.householdId])
    expect(cats.length).toBe(6)
  })

  it('never exposes the invitation token hash to clients', async () => {
    await rejects(rows(db, h.users.aiman, `select token_hash from household_invitations`), /permission denied/)
  })

  it('only the owner can invite', async () => {
    await rejects(call(db, h.users.ben, 'create_invitation', { p_household: h.householdId, p_email: 'x@example.com' }), /Only the household owner/)
  })

  it('rejects an invitation accepted with a different email', async () => {
    const inv = await call<string>(db, h.users.aiman, 'create_invitation', { p_household: h.householdId, p_email: 'dan@example.com' })
    const token = String(inv).replace(/^\(|\)$/g, '').split(',')[1]
    const eve = await createUser(db, 'eve@example.com', 'Eve')
    await rejects(call(db, eve, 'accept_invitation', { p_token: token }), /sent to dan@example.com/)
    const preview = await rows<{ status: string; household_name: string }>(db, eve, `select * from invitation_preview($1)`, [token])
    expect(preview[0]).toMatchObject({ status: 'pending', household_name: 'Jalan Ampang House' })
  })

  it('does not accept a revoked or reused invitation', async () => {
    const inv = await call<string>(db, h.users.aiman, 'create_invitation', { p_household: h.householdId, p_email: 'fay@example.com' })
    const [id, token] = String(inv).replace(/^\(|\)$/g, '').split(',')
    await call(db, h.users.aiman, 'revoke_invitation', { p_invitation: id })
    const fay = await createUser(db, 'fay@example.com', 'Fay')
    await rejects(call(db, fay, 'accept_invitation', { p_token: token }), /cancelled/)
  })
})

describe('household isolation (RLS)', () => {
  it('members cannot see another household or its people', async () => {
    const hs = await rows(db, h.users.ben, `select id from households`)
    expect(hs.map((x) => (x as { id: string }).id)).toEqual([h.householdId])
    const ms = await rows(db, h.users.ben, `select id from household_members where household_id = $1`, [other.householdId])
    expect(ms).toHaveLength(0)
    const ps = await rows(db, h.users.ben, `select id from profiles where id = $1`, [other.users.aiman])
    expect(ps).toHaveLength(0)
  })

  it('cannot write financial records into another household', async () => {
    await rejects(
      call(db, h.users.ben, 'record_expense', {
        p_household: other.householdId, p_category: other.expenseCategory, p_description: 'Sneaky', p_amount: '10.00',
        p_spent_on: '2026-12-01', p_paid_by: h.members.ben, p_split_method: 'equal', p_members: [h.members.ben],
      }),
      /not a member/,
    )
  })

  it('cannot insert directly into finance tables', async () => {
    await rejects(
      rows(db, h.users.ben, `insert into obligations (household_id, source_type, source_id, debtor_member_id, creditor_member_id, amount, description)
        values ($1, 'adjustment', gen_random_uuid(), $2, $3, 1000, 'free money')`, [h.householdId, h.members.chloe, h.members.ben]),
      /permission denied/,
    )
  })

  it('anonymous users see nothing', async () => {
    await asSystem(db)
    await db.exec(`set role anon`)
    await rejects(db.query(`select * from households`), /permission denied/)
  })
})

describe('membership management', () => {
  it('only the owner can remove members, and the owner cannot be removed', async () => {
    await rejects(call(db, h.users.ben, 'remove_member', { p_member: h.members.chloe }), /Only the household owner/)
    await rejects(call(db, h.users.aiman, 'remove_member', { p_member: h.members.aiman }), /owner cannot be removed/)
  })

  it('the owner must transfer ownership before leaving', async () => {
    await rejects(call(db, h.users.aiman, 'leave_household', { p_household: h.householdId }), /Transfer ownership/)
  })

  it('members cannot delete the household; the owner must confirm the name', async () => {
    await rejects(call(db, h.users.ben, 'delete_household', { p_household: other.householdId, p_confirm_name: 'x' }), /not a member/)
    await rejects(call(db, other.users.aiman, 'delete_household', { p_household: other.householdId, p_confirm_name: 'wrong' }), /Type the household name/)
  })

  it('deleting a household with financial history purges it cleanly', async () => {
    await call(db, other.users.aiman, 'record_expense', {
      p_household: other.householdId, p_category: other.expenseCategory, p_description: 'Rice', p_amount: '30.00',
      p_spent_on: '2026-12-01', p_paid_by: other.members.aiman, p_split_method: 'equal',
      p_members: [other.members.aiman, other.members.ben, other.members.chloe],
    })
    await call(db, other.users.aiman, 'delete_household', { p_household: other.householdId, p_confirm_name: 'Jalan Ampang House2' })
    await asSystem(db)
    const left = await one<{ n: number }>(db, `select count(*)::int n from obligations where household_id = $1`, [other.householdId])
    expect(left.n).toBe(0)
  })
})
