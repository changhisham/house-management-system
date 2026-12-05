import { beforeEach, describe, expect, it } from 'vitest'
import { asSystem, call, createDatabase, one, rejects, rows, type DB } from './harness'
import { setupHousehold, type Household } from './fixtures'

let db: DB
let h: Household
let A: string, B: string, C: string // member ids
let ua: string, ub: string, uc: string // user ids

beforeEach(async () => {
  db = await createDatabase()
  h = await setupHousehold(db)
  ;({ aiman: A, ben: B, chloe: C } = h.members)
  ;({ aiman: ua, ben: ub, chloe: uc } = h.users)
})

const splits = (total: string, method: string, members: string[], values: unknown[] | null = null) =>
  rows<{ member_id: string; share_amount: string; percent_bp: number | null }>(
    db, ua, `select * from compute_splits($1, $2, $3, $4)`, [total, method, members, values],
  )

async function expense(payer: string, amount: string, method = 'equal', members = [A, B, C], values: unknown[] | null = null, user = ua) {
  return call<string>(db, user, 'record_expense', {
    p_household: h.householdId, p_category: h.expenseCategory, p_description: 'Groceries', p_amount: amount,
    p_spent_on: '2026-12-01', p_paid_by: payer, p_split_method: method, p_members: members, p_values: values,
  })
}

const pair = async (debtor: string, creditor: string) => {
  const r = await rows<{ amount: string }>(db, ua, `select amount from v_pair_balances where debtor_member_id = $1 and creditor_member_id = $2`, [debtor, creditor])
  return r[0]?.amount ?? '0.00'
}
const net = async (m: string) => (await rows<{ net: string }>(db, ua, `select net from v_member_balances where member_id = $1`, [m]))[0].net
const outstanding = async (debtor: string, creditor: string) =>
  (await rows<{ s: string }>(db, ua, `select coalesce(sum(outstanding),0)::numeric(12,2) s from v_obligations where debtor_member_id = $1 and creditor_member_id = $2`, [debtor, creditor]))[0].s
const transfer = (from: string, to: string, amount: string, extra: Record<string, unknown> = {}, user = ub) =>
  call<string>(db, user, 'record_transfer', { p_household: h.householdId, p_from: from, p_to: to, p_amount: amount, ...extra })

describe('split engine', () => {
  it('equal split distributes leftover sen deterministically and sums exactly', async () => {
    const s = await splits('100.00', 'equal', [A, B, C])
    expect(s.map((x) => x.share_amount)).toEqual(['33.34', '33.33', '33.33'])
    const s2 = await splits('0.02', 'equal', [A, B, C])
    expect(s2.map((x) => x.share_amount)).toEqual(['0.01', '0.01', '0.00'])
  })

  it('percentage split uses largest remainder and sums exactly', async () => {
    const s = await splits('100.00', 'percentage', [A, B, C], [3333, 3333, 3334])
    expect(s.map((x) => x.share_amount)).toEqual(['33.33', '33.33', '33.34'])
    const s2 = await splits('10.00', 'percentage', [A, B, C], [5000, 2500, 2500])
    expect(s2.map((x) => x.share_amount)).toEqual(['5.00', '2.50', '2.50'])
    const s3 = await splits('0.10', 'percentage', [A, B, C], [3334, 3333, 3333])
    expect(s3.reduce((a, x) => a + Math.round(Number(x.share_amount) * 100), 0)).toBe(10)
  })

  it('rejects percentages that do not add to 100%', async () => {
    await rejects(splits('100.00', 'percentage', [A, B, C], [3000, 3000, 3000]), /add up to 100%/)
  })

  it('custom split must equal the total', async () => {
    const s = await splits('150.00', 'custom', [A, B, C], ['70.00', '50.00', '30.00'])
    expect(s.map((x) => x.share_amount)).toEqual(['70.00', '50.00', '30.00'])
    await rejects(splits('150.00', 'custom', [A, B, C], ['70.00', '50.00', '20.00']), /add up to RM 140.00 but the total is RM 150.00/)
  })

  it('rejects duplicates, empty participant lists and sub-sen amounts', async () => {
    await rejects(splits('10.00', 'equal', [A, A]), /only once/)
    await rejects(splits('10.00', 'equal', []), /at least one/)
    await rejects(splits('10.001', 'equal', [A, B]), /2 decimal places/)
  })
})

describe('bills', () => {
  it('an unpaid bill creates no obligations; paying it creates them for everyone but the payer', async () => {
    const bill = await call<string>(db, ub, 'create_bill', {
      p_household: h.householdId, p_category: h.billCategory, p_title: 'TNB November', p_amount: '186.40',
      p_split_method: 'equal', p_members: [A, B, C], p_due_date: '2026-12-15',
    })
    expect(await pair(B, A)).toBe('0.00')
    await call(db, ub, 'mark_bill_paid', { p_bill: bill, p_paid_by: A, p_paid_on: '2026-12-10' })
    // 186.40 / 3 = 62.14, 62.13, 62.13 → A paid, so B owes 62.13 and C owes 62.13
    expect(await pair(B, A)).toBe('62.13')
    expect(await pair(C, A)).toBe('62.13')
    expect(await net(A)).toBe('124.26')
    await rejects(call(db, ub, 'mark_bill_paid', { p_bill: bill, p_paid_by: B, p_paid_on: '2026-12-10' }), /already marked as paid/)
  })

  it('paid bills are immutable; unpaid bills can be re-split', async () => {
    const bill = await call<string>(db, ub, 'create_bill', {
      p_household: h.householdId, p_category: h.billCategory, p_title: 'Water', p_amount: '30.00',
      p_split_method: 'equal', p_members: [A, B, C],
    })
    await call(db, ub, 'update_bill', {
      p_bill: bill, p_category: h.billCategory, p_title: 'Water', p_amount: '40.00', p_split_method: 'custom',
      p_members: [A, B, C], p_values: ['20.00', '10.00', '10.00'],
    })
    await call(db, ub, 'mark_bill_paid', { p_bill: bill, p_paid_by: B, p_paid_on: '2026-12-10' })
    expect(await pair(A, B)).toBe('20.00')
    await rejects(
      call(db, ub, 'update_bill', { p_bill: bill, p_category: h.billCategory, p_title: 'Water', p_amount: '99.00', p_split_method: 'custom', p_members: [A, B, C], p_values: ['33.00', '33.00', '33.00'] }),
      /amount and split are final/,
    )
    await asSystem(db)
    await rejects(db.query(`update bills set amount = 1 where id = $1`, [bill]), /amount and split are final/)
    await rejects(db.query(`delete from obligations`), /cannot be deleted/)
  })

  it('voiding a paid bill reverses its obligations and keeps history', async () => {
    const bill = await call<string>(db, ub, 'create_bill', {
      p_household: h.householdId, p_category: h.billCategory, p_title: 'Internet', p_amount: '129.00',
      p_split_method: 'equal', p_members: [A, B, C], p_paid_by: C, p_paid_on: '2026-12-02',
    })
    expect(await pair(A, C)).toBe('43.00')
    await rejects(call(db, ua, 'void_bill', { p_bill: bill, p_reason: '' }), /reason/)
    await call(db, ua, 'void_bill', { p_bill: bill, p_reason: 'Duplicate entry' })
    expect(await pair(A, C)).toBe('0.00')
    const obs = await rows<{ status: string }>(db, ua, `select status from v_obligations where source_id = $1`, [bill])
    expect(obs.map((o) => o.status)).toEqual(['reversed', 'reversed'])
  })

  it('idempotency key prevents a double-submitted bill', async () => {
    const args = {
      p_household: h.householdId, p_category: h.billCategory, p_title: 'Sewerage', p_amount: '8.00',
      p_split_method: 'equal', p_members: [A, B, C], p_paid_by: A, p_paid_on: '2026-12-02', p_idempotency_key: 'k-1',
    }
    const first = await call<string>(db, ua, 'create_bill', args)
    const second = await call<string>(db, ua, 'create_bill', args)
    expect(second).toBe(first)
    expect(await pair(B, A)).toBe('2.67') // 8.00 → 2.67, 2.67, 2.66 in member order
  })
})

describe('shared expenses', () => {
  it('equal, percentage and custom expenses create the right obligations', async () => {
    await expense(A, '90.00') // B,C owe A 30 each
    await expense(B, '60.00', 'percentage', [A, B, C], [5000, 2500, 2500]) // A owes B 30, C owes B 15
    await expense(C, '25.00', 'custom', [A, C], ['20.00', '5.00']) // A owes C 20
    expect(await pair(B, A)).toBe('0.00') // 30 vs 30 nets to zero
    expect(await pair(C, A)).toBe('10.00') // 30 − 20
    expect(await pair(C, B)).toBe('15.00')
    expect(await net(A)).toBe('10.00')
    expect(await net(B)).toBe('15.00')
    expect(await net(C)).toBe('-25.00')
  })

  it('member nets always sum to zero', async () => {
    await expense(A, '91.37')
    await expense(B, '12.05', 'percentage', [A, B, C], [1000, 4500, 4500])
    await expense(C, '7.77', 'equal', [B, C])
    const all = await rows<{ s: string }>(db, ua, `select sum(net)::numeric(12,2) s from v_member_balances where household_id = $1`, [h.householdId])
    expect(all[0].s).toBe('0.00')
  })

  it('a member cannot be the only participant and still create debt for others', async () => {
    await expense(A, '10.00', 'equal', [A])
    expect(await net(A)).toBe('0.00')
  })
})

describe('reimbursements', () => {
  it('supports partial and multiple repayments, allocated oldest first', async () => {
    await expense(A, '90.00') // B owes A 30 (#1)
    await expense(A, '30.00') // B owes A 10 (#2)
    await transfer(B, A, '25.00')
    expect(await outstanding(B, A)).toBe('15.00')
    const obs = await rows<{ status: string; outstanding: string }>(
      db, ua, `select status, outstanding from v_obligations where debtor_member_id = $1 order by created_at`, [B],
    )
    expect(obs).toEqual([{ status: 'partial', outstanding: '5.00' }, { status: 'open', outstanding: '10.00' }])
    await transfer(B, A, '5.00')
    await transfer(B, A, '10.00')
    expect(await outstanding(B, A)).toBe('0.00')
    expect(await pair(B, A)).toBe('0.00')
  })

  it('allocates explicitly to chosen obligations', async () => {
    await expense(A, '90.00')
    await expense(A, '30.00')
    const [first, second] = await rows<{ id: string }>(db, ua, `select id from obligations where debtor_member_id = $1 order by created_at`, [B])
    await transfer(B, A, '10.00', { p_allocations: [{ obligation_id: second.id, amount: '10.00' }] })
    const st = await rows<{ status: string }>(db, ua, `select status from v_obligations where id = $1`, [second.id])
    expect(st[0].status).toBe('settled')
    await rejects(transfer(B, A, '5.00', { p_allocations: [{ obligation_id: second.id, amount: '5.00' }] }), /only RM 0.00 is outstanding/)
    await rejects(transfer(B, A, '5.00', { p_allocations: [{ obligation_id: first.id, amount: '3.00' }] }), /must add up to RM 5.00/)
  })

  it('prevents overpayment', async () => {
    await expense(A, '90.00')
    await rejects(transfer(B, A, '30.01'), /more than Ben owes Aiman \(RM 30.00 outstanding\)/)
    await rejects(transfer(C, B, '1.00', {}, uc), /doesn't owe Ben anything/)
  })

  it('prevents duplicate settlement with an idempotency key', async () => {
    await expense(A, '90.00')
    const t1 = await transfer(B, A, '30.00', { p_idempotency_key: 'tap-1' })
    const t2 = await transfer(B, A, '30.00', { p_idempotency_key: 'tap-1' })
    expect(t2).toBe(t1)
    const n = await rows<{ n: number }>(db, ua, `select count(*)::int n from money_transfers`)
    expect(n[0].n).toBe(1)
  })

  it('reimbursements are never counted as household spending', async () => {
    await expense(A, '90.00')
    await transfer(B, A, '30.00')
    await transfer(C, A, '30.00', {}, uc)
    const s = await rows<{ total: string }>(db, ua, `select sum(amount)::numeric(12,2) total from v_monthly_spending where household_id = $1`, [h.householdId])
    expect(s[0].total).toBe('90.00')
    const paid = await rows<{ paid_for_household: string }>(db, ua, `select paid_for_household from v_member_balances where member_id = $1`, [A])
    expect(paid[0].paid_for_household).toBe('90.00')
  })

  it('only the payer, the recipient or the owner may record a repayment', async () => {
    await expense(A, '90.00')
    await rejects(transfer(B, A, '10.00', {}, uc), /Only the payer, the recipient or the household owner/)
    await transfer(B, A, '10.00', {}, ua) // recipient (also owner)
  })

  it('reversing a transfer reopens the debts', async () => {
    await expense(A, '90.00')
    const t = await transfer(B, A, '30.00')
    await call(db, ub, 'reverse_transfer', { p_transfer: t, p_reason: 'Bank transfer bounced' })
    expect(await outstanding(B, A)).toBe('30.00')
    expect(await pair(B, A)).toBe('30.00')
  })

  it('voiding a part-paid expense releases the money as credit that can be applied later', async () => {
    const e1 = await expense(A, '90.00')
    const t = await transfer(B, A, '20.00')
    await call(db, ua, 'void_expense', { p_expense: e1, p_reason: 'Wrong amount' })
    const tr = await rows<{ unallocated: string }>(db, ua, `select unallocated from v_transfers where id = $1`, [t])
    expect(tr[0].unallocated).toBe('20.00')
    // Pair net: B paid A 20 with nothing owed → A owes B 20
    expect(await pair(A, B)).toBe('20.00')
    await expense(A, '60.00') // B owes A 20
    expect(await pair(A, B)).toBe('0.00')
    await call(db, ub, 'apply_transfer_credit', { p_transfer: t })
    expect(await outstanding(B, A)).toBe('0.00')
  })

  it('net-off cancels mutual debts without moving money', async () => {
    await expense(A, '90.00') // B owes A 30
    await expense(B, '30.00') // A owes B 10
    expect(await pair(B, A)).toBe('20.00')
    await call(db, ub, 'net_off_pair', { p_household: h.householdId, p_a: A, p_b: B })
    expect(await outstanding(A, B)).toBe('0.00')
    expect(await outstanding(B, A)).toBe('20.00')
    expect(await pair(B, A)).toBe('20.00') // net unchanged
  })
})

describe('rent', () => {
  const createRent = (collector: string, amounts = ['900.00', '800.00', '700.00']) =>
    call<string>(db, ua, 'create_rent_period', {
      p_household: h.householdId, p_period_month: '2026-12-01', p_total_rent: '2400.00', p_due_date: '2026-12-05',
      p_collector: collector, p_members: [A, B, C], p_amounts: amounts,
    })
  const status = async (id: string) =>
    (await rows<{ status: string; landlord_paid: string; contributions_outstanding: string; contributions_collected: string }>(
      db, ua, `select status, landlord_paid, contributions_outstanding, contributions_collected from v_rent_periods where id = $1`, [id],
    ))[0]

  it('snapshots custom contributions that must sum to the rent', async () => {
    await rejects(createRent(A, ['900.00', '800.00', '600.00']), /add up to RM 2,300.00/)
    const id = await createRent(A)
    await asSystem(db)
    await db.query(`update household_members set default_rent_contribution = 5000 where id = $1`, [B])
    const c = await rows<{ amount: string }>(db, ua, `select amount from rent_contributions where rent_period_id = $1 and member_id = $2`, [id, B])
    expect(c[0].amount).toBe('800.00')
    await rejects(createRent(A), /already been set up/)
  })

  it('is settled only after contributions are in AND the landlord is paid', async () => {
    const id = await createRent(A)
    expect((await status(id)).status).toBe('open')
    await transfer(B, A, '800.00')
    expect((await status(id)).status).toBe('collecting')
    await transfer(C, A, '300.00', {}, uc)
    await transfer(C, A, '400.00', {}, uc) // partial + multiple
    let s = await status(id)
    expect(s).toMatchObject({ status: 'collected', contributions_outstanding: '0.00', contributions_collected: '2400.00' })
    await call(db, ua, 'record_rent_payment', { p_period: id, p_paid_by: A, p_amount: '1400.00', p_paid_on: '2026-12-04' })
    expect((await status(id)).status).toBe('collected')
    await rejects(call(db, ua, 'record_rent_payment', { p_period: id, p_paid_by: A, p_amount: '1000.01', p_paid_on: '2026-12-04' }), /more than the total rent \(RM 1,000.00 remaining\)/)
    await call(db, ua, 'record_rent_payment', { p_period: id, p_paid_by: A, p_amount: '1000.00', p_paid_on: '2026-12-04' })
    s = await status(id)
    expect(s).toMatchObject({ status: 'settled', landlord_paid: '2400.00' })
  })

  it('landlord paid before everyone contributed shows landlord_paid, not settled', async () => {
    const id = await createRent(A)
    await call(db, ua, 'record_rent_payment', { p_period: id, p_paid_by: A, p_amount: '2400.00', p_paid_on: '2026-12-04' })
    expect((await status(id)).status).toBe('landlord_paid')
    expect(await pair(B, A)).toBe('800.00')
  })

  it('a member paying the landlord directly is auto-offset against their contribution', async () => {
    const id = await createRent(A)
    await call(db, ub, 'record_rent_payment', { p_period: id, p_paid_by: B, p_amount: '800.00', p_paid_on: '2026-12-03' })
    const mine = await rows<{ paid: string; outstanding: string }>(db, ua, `select paid, outstanding from v_rent_contributions where rent_period_id = $1 and member_id = $2`, [id, B])
    expect(mine[0]).toEqual({ paid: '800.00', outstanding: '0.00' })
    expect(await pair(B, A)).toBe('0.00')
    expect(await pair(A, B)).toBe('0.00')
    // Voiding that landlord payment re-opens Ben's contribution.
    const pay = (await rows<{ id: string }>(db, ua, `select id from rent_payments where rent_period_id = $1`, [id]))[0].id
    await call(db, ua, 'void_rent_payment', { p_payment: pay, p_reason: 'Payment failed' })
    expect(await pair(B, A)).toBe('800.00')
    expect((await status(id)).landlord_paid).toBe('0.00')
  })

  it('cannot void a month with landlord payments; voiding releases contributions', async () => {
    const id = await createRent(A)
    await transfer(B, A, '800.00')
    const pay = await call<string>(db, ua, 'record_rent_payment', { p_period: id, p_paid_by: A, p_amount: '100.00', p_paid_on: '2026-12-04' })
    await rejects(call(db, ua, 'void_rent_period', { p_period: id, p_reason: 'Wrong month' }), /landlord payments for this month first/)
    await call(db, ua, 'void_rent_payment', { p_payment: pay, p_reason: 'Typo' })
    await call(db, ua, 'void_rent_period', { p_period: id, p_reason: 'Wrong month' })
    expect((await status(id)).status).toBe('void')
    // Ben's 800 is now credit with Aiman
    expect(await pair(A, B)).toBe('800.00')
  })
})

describe('adjustments & audit', () => {
  it('adjustments create and reverse obligations with a reason', async () => {
    await rejects(call(db, ua, 'record_adjustment', { p_household: h.householdId, p_debtor: B, p_creditor: A, p_amount: '5.00', p_reason: '' }), /reason/)
    const adj = await call<string>(db, ua, 'record_adjustment', { p_household: h.householdId, p_debtor: B, p_creditor: A, p_amount: '5.00', p_reason: 'Forgot to split parking' })
    expect(await pair(B, A)).toBe('5.00')
    await call(db, ub, 'reverse_adjustment', { p_adjustment: adj, p_reason: 'Already settled in cash' })
    expect(await pair(B, A)).toBe('0.00')
  })

  it('writes an activity log entry with the actor for financial changes', async () => {
    const e = await expense(A, '12.00', 'equal', [A, B, C], null, ub)
    await call(db, uc, 'void_expense', { p_expense: e, p_reason: 'Mistake' })
    await asSystem(db)
    const logs = await db.query<{ action: string; actor_id: string }>(
      `select action, actor_id from activity_logs where entity_type = 'shared_expenses' and entity_id = $1 order by created_at`, [e],
    )
    expect(logs.rows.map((r) => r.action)).toEqual(['insert', 'void'])
    expect(logs.rows.map((r) => r.actor_id)).toEqual([ub, uc])
  })

  it('direct table writes cannot rewrite transfers even for the table owner', async () => {
    await expense(A, '90.00')
    const t = await transfer(B, A, '30.00')
    await asSystem(db)
    await rejects(db.query(`update money_transfers set amount = 1 where id = $1`, [t]), /final and cannot be edited/)
    await rejects(db.query(`update transfer_allocations set amount = 1`), /final and cannot be edited/)
    const one_ = await one<{ n: number }>(db, `select count(*)::int n from money_transfers`)
    expect(one_.n).toBe(1)
  })
})

describe('debt simplification', () => {
  it('reduces a chain to one transfer without changing anyone’s net, and can be undone', async () => {
    await expense(B, '20.00', 'custom', [A, B], ['10.00', '10.00']) // A owes B 10
    await expense(C, '20.00', 'custom', [B, C], ['10.00', '10.00']) // B owes C 10
    const before = [await net(A), await net(B), await net(C)]
    expect(before).toEqual(['-10.00', '0.00', '10.00'])
    const group = await call<string>(db, ub, 'simplify_debts', { p_household: h.householdId })
    expect([await net(A), await net(B), await net(C)]).toEqual(before)
    expect(await outstanding(A, B)).toBe('0.00')
    expect(await outstanding(B, C)).toBe('0.00')
    expect(await outstanding(A, C)).toBe('10.00')
    // The direct transfer A → C is now allowed and settles everything.
    await transfer(A, C, '10.00', {}, ua)
    expect([await net(A), await net(B), await net(C)]).toEqual(['0.00', '0.00', '0.00'])
    // Undo: the original items re-open; Aiman's 10 to Chloe becomes credit.
    await call(db, ub, 'undo_simplification', { p_group: group })
    expect(await outstanding(A, B)).toBe('10.00')
    expect(await outstanding(B, C)).toBe('10.00')
    expect([await net(A), await net(B), await net(C)]).toEqual(['0.00', '0.00', '0.00'])
  })

  it('refuses when nobody owes anything', async () => {
    await rejects(call(db, ua, 'simplify_debts', { p_household: h.householdId }), /nothing to simplify/)
  })
})
