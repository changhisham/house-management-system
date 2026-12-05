import { beforeAll, describe, expect, it } from 'vitest'
import { asSystem, call, createDatabase, one, rejects, rows, type DB } from './harness'
import { setupHousehold, type Household } from './fixtures'

let db: DB
let h: Household
let other: Household

beforeAll(async () => {
  db = await createDatabase()
  h = await setupHousehold(db)
  other = await setupHousehold(db, '2')
})

async function totalsAs(userId: string) {
  const r = await rows<{ cost: string; share: string; paid: string }>(db, userId,
    `select (select coalesce(sum(amount), 0)::numeric(12,2) from v_cost_lines)::text cost,
            (select coalesce(sum(share), 0)::numeric(12,2) from v_member_costs)::text share,
            (select coalesce(sum(paid), 0)::numeric(12,2) from v_member_costs)::text paid`)
  return r[0]
}

describe('reports', () => {
  it('count every cost once: shares add up to the costs, and what was paid upfront too', async () => {
    const { aiman, ben, chloe } = h.members
    const all = [aiman, ben, chloe]
    // Rent RM 2,500: Aiman collects and pays the landlord.
    const rent = await call<string>(db, h.users.aiman, 'create_rent_period', { p_household: h.householdId, p_period_month: '2027-01-01', p_total_rent: 2500, p_due_date: '2027-01-05', p_collector: aiman, p_members: all, p_amounts: [950, 800, 750] })
    await call(db, h.users.aiman, 'record_rent_payment', { p_period: rent, p_paid_by: aiman, p_amount: 2500, p_paid_on: '2027-01-04', p_method: 'bank_transfer' })
    // A paid bill, an unpaid bill and an expense.
    await call(db, h.users.ben, 'create_bill', { p_household: h.householdId, p_category: h.billCategory, p_title: 'TNB Jan', p_amount: 186.4, p_split_method: 'equal', p_members: all, p_paid_by: ben, p_paid_on: '2027-01-20' })
    await call(db, h.users.ben, 'create_bill', { p_household: h.householdId, p_category: h.billCategory, p_title: 'Water Jan', p_amount: 42.6, p_split_method: 'equal', p_members: all, p_due_date: '2027-01-25' })
    await call(db, h.users.chloe, 'record_expense', { p_household: h.householdId, p_category: h.expenseCategory, p_description: 'Groceries', p_amount: 123.45, p_spent_on: '2027-01-10', p_paid_by: chloe, p_split_method: 'equal', p_members: all })
    const t = await totalsAs(h.users.ben)
    expect(t.cost).toBe('2852.45') // 2500 + 186.40 + 42.60 + 123.45
    expect(t.share).toBe(t.cost)
    expect(t.paid).toBe('2809.85') // everything except the unpaid water bill
  })

  it('never count repayments, net-offs, simplification or reversals as spending', async () => {
    const { aiman, ben, chloe } = h.members
    const before = await totalsAs(h.users.chloe)
    // Real repayments, including one that is later reversed.
    await call(db, h.users.ben, 'record_transfer', { p_household: h.householdId, p_from: ben, p_to: aiman, p_amount: 800, p_transferred_on: '2027-01-06', p_method: 'duitnow' })
    const t2 = await call<string>(db, h.users.chloe, 'record_transfer', { p_household: h.householdId, p_from: chloe, p_to: aiman, p_amount: 300, p_transferred_on: '2027-01-07', p_method: 'cash' })
    await call(db, h.users.chloe, 'reverse_transfer', { p_transfer: t2, p_reason: 'Recorded twice' })
    // Netting and simplifying are bookkeeping, not spending.
    await call(db, h.users.aiman, 'net_off_pair', { p_household: h.householdId, p_a: ben, p_b: chloe })
    await call(db, h.users.aiman, 'simplify_debts', { p_household: h.householdId })
    await call(db, h.users.aiman, 'record_adjustment', { p_household: h.householdId, p_debtor: chloe, p_creditor: ben, p_amount: 5, p_reason: 'Coffee' })
    expect(await totalsAs(h.users.chloe)).toEqual(before)
    // And the dashboard's monthly view agrees with the report.
    const m = (await rows<{ s: string }>(db, h.users.chloe, `select sum(amount)::numeric(12,2)::text s from v_monthly_spending`))[0]
    expect(m.s).toBe(before.cost)
  })

  it('drop voided costs from every figure', async () => {
    const e = await call<string>(db, h.users.aiman, 'record_expense', { p_household: h.householdId, p_category: h.expenseCategory, p_description: 'Mistake', p_amount: 99, p_spent_on: '2027-01-11', p_paid_by: h.members.aiman, p_split_method: 'equal', p_members: [h.members.aiman, h.members.ben] })
    const withIt = await totalsAs(h.users.aiman)
    await call(db, h.users.aiman, 'void_expense', { p_expense: e, p_reason: 'Typo' })
    const after = await totalsAs(h.users.aiman)
    expect(Number(withIt.cost) - Number(after.cost)).toBeCloseTo(99, 2)
    expect(after.share).toBe(after.cost)
  })

  it('a shared repair cost appears once, as an expense', async () => {
    const before = await totalsAs(h.users.ben)
    await asSystem(db)
    const repairs = (await one<{ id: string }>(db, `select id from expense_categories where household_id = $1 and name = 'Repairs'`, [h.householdId])).id
    const issue = await call<string>(db, h.users.ben, 'report_issue', { p_household: h.householdId, p_title: 'Door handle', p_responsibility: 'household' })
    await call(db, h.users.ben, 'set_issue_status', { p_issue: issue, p_status: 'resolved', p_actual_cost: 45 })
    await call(db, h.users.ben, 'record_maintenance_expense', { p_issue: issue, p_category: repairs, p_paid_by: h.members.ben, p_amount: 45, p_spent_on: '2027-01-12', p_split_method: 'equal', p_members: [h.members.aiman, h.members.ben, h.members.chloe] })
    const after = await totalsAs(h.users.ben)
    expect(Number(after.cost) - Number(before.cost)).toBeCloseTo(45, 2)
  })

  it('are private to the household', async () => {
    expect((await totalsAs(other.users.aiman)).cost).toBe('0.00')
  })
})

describe('inventory', () => {
  let item: string

  it('adds shared and personal items with validation', async () => {
    item = await call<string>(db, h.users.aiman, 'add_inventory_item', { p_household: h.householdId, p_name: 'Rice cooker', p_category: 'kitchen', p_purchase_date: '2026-11-25', p_purchase_price: 189, p_warranty_until: '2027-11-25', p_location: 'Kitchen' })
    await call(db, h.users.ben, 'add_inventory_item', { p_household: h.householdId, p_name: 'Air fryer', p_category: 'appliance', p_ownership: 'personal', p_owner: h.members.ben })
    await rejects(call(db, h.users.ben, 'add_inventory_item', { p_household: h.householdId, p_name: 'Fan', p_ownership: 'personal' }), /owner must be an active member/)
    await rejects(call(db, h.users.ben, 'add_inventory_item', { p_household: h.householdId, p_name: 'Fan', p_ownership: 'landlord', p_owner: h.members.ben }), /Only personal items/)
    await rejects(call(db, h.users.ben, 'add_inventory_item', { p_household: h.householdId, p_name: 'Fan', p_purchase_date: '2026-10-10', p_warranty_until: '2026-10-01' }), /warranty can’t end before/)
    await rejects(call(db, h.users.ben, 'add_inventory_item', { p_household: h.householdId, p_name: 'Fan', p_purchase_price: -1 }), /valid price/)
  })

  it('links to a live shared expense of the same house only', async () => {
    await asSystem(db)
    const theirs = await call<string>(db, other.users.aiman, 'record_expense', { p_household: other.householdId, p_category: other.expenseCategory, p_description: 'x', p_amount: 10, p_spent_on: '2027-01-01', p_paid_by: other.members.aiman, p_split_method: 'equal', p_members: [other.members.aiman] })
    await rejects(call(db, h.users.aiman, 'update_inventory_item', { p_item: item, p_name: 'Rice cooker', p_category: 'kitchen', p_expense: theirs }), /doesn’t exist/)
  })

  it('reports a repair for an item and keeps the link', async () => {
    const issue = await call<string>(db, h.users.chloe, 'report_item_issue', { p_item: item, p_title: 'Rice cooker won’t switch to warm', p_category: 'appliance' })
    const i = (await rows<{ inventory_item_id: string; location: string }>(db, h.users.chloe, `select inventory_item_id, location from maintenance_issues where id = $1`, [issue]))[0]
    expect(i).toEqual({ inventory_item_id: item, location: 'Kitchen' })
  })

  it('is marked gone instead of deleted by others, and restored', async () => {
    await rejects(call(db, h.users.chloe, 'delete_inventory_item', { p_item: item }), /Mark it as gone/)
    await call(db, h.users.chloe, 'set_item_disposed', { p_item: item, p_disposed: true, p_note: 'Gave it away' })
    let it = (await rows<{ status: string; disposal_note: string | null }>(db, h.users.ben, `select status, disposal_note from inventory_items where id = $1`, [item]))[0]
    expect(it).toEqual({ status: 'disposed', disposal_note: 'Gave it away' })
    await call(db, h.users.ben, 'set_item_disposed', { p_item: item, p_disposed: false })
    it = (await rows<typeof it>(db, h.users.ben, `select status, disposal_note from inventory_items where id = $1`, [item]))[0]
    expect(it).toEqual({ status: 'in_use', disposal_note: null })
  })

  it('is private and only writable through the app’s functions', async () => {
    expect(await rows(db, other.users.ben, `select id from inventory_items where household_id = $1`, [h.householdId])).toHaveLength(0)
    await rejects(rows(db, h.users.ben, `update inventory_items set purchase_price = 1`), /permission denied/)
  })
})

describe('documents', () => {
  let doc: string

  it('any housemate can rename a file; only the uploader or owner can remove it', async () => {
    const r = await rows<{ id: string }>(db, h.users.ben,
      `insert into documents (household_id, title, category, storage_path, file_name, mime_type, size_bytes, uploaded_by, created_by, expires_on, notes)
       values ($1::uuid, 'Tenancy agreement', 'agreement', $1::text || '/general/tenancy.pdf', 'tenancy.pdf', 'application/pdf', 1000, $2, $2, '2027-11-30', 'Signed copy') returning id`,
      [h.householdId, h.users.ben])
    doc = r[0].id
    await rows(db, h.users.chloe, `update documents set title = 'Tenancy agreement 2026–27' where id = $1`, [doc])
    await rejects(rows(db, h.users.chloe, `update documents set deleted_at = now() where id = $1`, [doc]), /row-level security/)
    // The owner (Aiman) can remove it.
    await rows(db, h.users.aiman, `update documents set deleted_at = now() where id = $1`, [doc])
    await asSystem(db)
    const d = await one<{ title: string; deleted: boolean; expires_on: string }>(db, `select title, deleted_at is not null deleted, expires_on::text from documents where id = $1`, [doc])
    expect(d).toEqual({ title: 'Tenancy agreement 2026–27', deleted: true, expires_on: '2027-11-30' })
  })
})
