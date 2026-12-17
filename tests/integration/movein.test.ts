import { beforeAll, describe, expect, it } from 'vitest'
import { call, createDatabase, rejects, rows, type DB } from './harness'
import { setupHousehold, type Household } from './fixtures'

let db: DB
let h: Household
let other: Household

beforeAll(async () => {
  db = await createDatabase()
  h = await setupHousehold(db)
  other = await setupHousehold(db, '2')
})

describe('move-in payments', () => {
  it('records, edits and refunds a payment, and rejects bad input', async () => {
    const id = await call<string>(db, h.users.ben, 'add_move_in_payment', { p_household: h.householdId, p_kind: 'security_deposit', p_amount: 2500, p_paid_on: '2026-11-20', p_paid_by: h.members.ben, p_refundable: true })
    await rejects(call(db, h.users.ben, 'add_move_in_payment', { p_household: h.householdId, p_kind: 'booking', p_amount: 0 }), /valid amount/)
    await rejects(call(db, h.users.ben, 'add_move_in_payment', { p_household: h.householdId, p_kind: 'nope', p_amount: 10 }), /what the payment was for/)
    await rejects(call(db, h.users.ben, 'add_move_in_payment', { p_household: h.householdId, p_kind: 'booking', p_amount: 10, p_refunded_on: '2027-01-01' }), /refundable/)
    await rejects(call(db, h.users.ben, 'add_move_in_payment', { p_household: h.householdId, p_kind: 'booking', p_amount: 10, p_paid_by: other.members.ben }), /member of this house/)
    await call(db, h.users.chloe, 'update_move_in_payment', { p_payment: id, p_kind: 'security_deposit', p_amount: 2500, p_refundable: true, p_refunded_on: '2027-06-30' })
    const r = (await rows<{ refunded_on: string | null }>(db, h.users.aiman, `select refunded_on::text from move_in_payments where id = $1`, [id]))[0]
    expect(r.refunded_on).toBe('2027-06-30')
  })

  it('stays inside the house, and only the adder or the owner can delete', async () => {
    const id = await call<string>(db, h.users.ben, 'add_move_in_payment', { p_household: h.householdId, p_kind: 'booking', p_amount: 500 })
    expect(await rows(db, other.users.ben, `select id from move_in_payments where household_id = $1`, [h.householdId])).toHaveLength(0)
    await rejects(call(db, other.users.ben, 'add_move_in_payment', { p_household: h.householdId, p_kind: 'booking', p_amount: 1 }), /./)
    await rejects(rows(db, h.users.ben, `update move_in_payments set amount = 1`), /permission denied/)
    await rejects(call(db, h.users.chloe, 'delete_move_in_payment', { p_payment: id }), /Only whoever added it/)
    await call(db, h.users.aiman, 'delete_move_in_payment', { p_payment: id })
  })
})
