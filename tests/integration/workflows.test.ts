/**
 * Integration tests: run the real migrations on PostgreSQL (PGlite) and
 * exercise critical workflows through the same RPCs the app calls, as
 * authenticated users with RLS and grants in force.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { asSystem, asUser, createAdmin, createDatabase, one, type DB } from './harness'

let db: DB
let owner: string, finance: string, viewer: string, maint: string
let propertyId: string
let roomA: string, roomB: string, roomC: string
let alice: string, bob: string, carol: string
let aliceOcc: string, bobOcc: string
let tnbCategory: string

async function expectError(p: Promise<unknown>, match: RegExp) {
  await expect(p).rejects.toThrow(match)
}

async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const keys = Object.keys(args)
  const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as result`
  const res = await db.query<{ result: T }>(sql, keys.map((k) => args[k]))
  return res.rows[0].result
}

async function outstanding(lineId: string) {
  const r = await one<{ v: string }>(db, `select public.line_outstanding($1)::text as v`, [lineId])
  return r.v
}

async function createBill(amount: string, opts: { start?: string; end?: string; estimate?: boolean } = {}) {
  await asUser(db, finance)
  const { id } = await one<{ id: string }>(
    db,
    `insert into public.bills (property_id, bill_category_id, title, period_start, period_end, due_date, amount, is_estimate)
     values ($1, $2, 'TNB', $3, $4, $5, $6, $7) returning id`,
    [propertyId, tnbCategory, opts.start ?? '2026-11-01', opts.end ?? '2026-11-30', '2026-12-15', amount, opts.estimate ?? false],
  )
  return id
}

async function finalizedBill(amount: string, lines: Array<{ occupant_id: string; occupancy_id: string; amount: string }>, owner_remainder = '0') {
  const billId = await createBill(amount)
  const allocId = await rpc<string>('save_allocation_draft', {
    p_bill_id: billId,
    p_method: 'equal',
    p_proration: 'none',
    p_vacancy_policy: 'redistribute',
    p_owner_remainder: owner_remainder,
    p_lines: JSON.stringify(lines),
  })
  await rpc('finalize_bill_allocation', { p_allocation_id: allocId })
  const res = await db.query<{ id: string; occupant_id: string }>(
    `select id, occupant_id from public.bill_allocation_lines where allocation_id = $1`,
    [allocId],
  )
  const lineFor = (occ: string) => res.rows.find((r) => r.occupant_id === occ)!.id
  return { billId, allocId, lineFor }
}

beforeAll(async () => {
  db = await createDatabase()
  owner = await createAdmin(db, 'owner@example.com', 'owner')
  finance = await createAdmin(db, 'finance@example.com', 'finance_admin')
  viewer = await createAdmin(db, 'viewer@example.com', 'viewer')
  maint = await createAdmin(db, 'maint@example.com', 'maintenance_admin')

  await asUser(db, owner)
  propertyId = (await one<{ id: string }>(db, `insert into public.properties (name) values ('Test House') returning id`)).id
  const rooms = await db.query<{ id: string }>(
    `insert into public.rooms (property_id, name, max_occupants) values ($1,'A',1),($1,'B',1),($1,'C',2) returning id`,
    [propertyId],
  )
  ;[roomA, roomB, roomC] = rooms.rows.map((r) => r.id)
  const occ = await db.query<{ id: string }>(
    `insert into public.occupants (property_id, full_name) values ($1,'Alice'),($1,'Bob'),($1,'Carol') returning id`,
    [propertyId],
  )
  ;[alice, bob, carol] = occ.rows.map((r) => r.id)
  aliceOcc = await rpc<string>('move_in_occupant', { p_occupant_id: alice, p_room_id: roomA, p_start_date: '2026-01-01' })
  bobOcc = await rpc<string>('move_in_occupant', { p_occupant_id: bob, p_room_id: roomB, p_start_date: '2026-11-16' })
  tnbCategory = (await one<{ id: string }>(db, `select id from public.bill_categories where code = 'tnb'`)).id
})

describe('occupancy integrity', () => {
  it('rejects overlapping occupancies for the same occupant', async () => {
    await asUser(db, owner)
    await expectError(
      rpc('move_in_occupant', { p_occupant_id: alice, p_room_id: roomC, p_start_date: '2026-06-01' }),
      /overlapping/,
    )
  })

  it('enforces room capacity', async () => {
    await asUser(db, owner)
    await expectError(rpc('move_in_occupant', { p_occupant_id: carol, p_room_id: roomA, p_start_date: '2026-06-01' }), /capacity/)
  })

  it('maintenance admins cannot create occupants', async () => {
    await asUser(db, maint)
    await expectError(
      db.query(`insert into public.occupants (property_id, full_name) values ($1, 'X')`, [propertyId]),
      /row-level security/,
    )
  })
})

describe('bill allocation workflow', () => {
  it('finalizes a valid allocation and opens the bill', async () => {
    const { billId, allocId } = await finalizedBill('300.00', [
      { occupant_id: alice, occupancy_id: aliceOcc, amount: '200.00' },
      { occupant_id: bob, occupancy_id: bobOcc, amount: '100.00' },
    ])
    const bill = await one<{ status: string; collection_status: string }>(
      db,
      `select status, collection_status from public.v_bill_summary where id = $1`,
      [billId],
    )
    expect(bill).toEqual({ status: 'open', collection_status: 'unpaid' })
    // idempotent finalize
    expect(await rpc('finalize_bill_allocation', { p_allocation_id: allocId })).toBe(allocId)
  })

  it('rejects totals that do not match the bill', async () => {
    const billId = await createBill('300.00')
    const allocId = await rpc<string>('save_allocation_draft', {
      p_bill_id: billId,
      p_method: 'fixed',
      p_proration: 'none',
      p_vacancy_policy: 'redistribute',
      p_owner_remainder: '0',
      p_lines: JSON.stringify([{ occupant_id: alice, occupancy_id: aliceOcc, amount: '250.00' }]),
    })
    await expectError(rpc('finalize_bill_allocation', { p_allocation_id: allocId }), /difference 50\.00/)
  })

  it('rejects occupants not resident during the period', async () => {
    const billId = await createBill('100.00', { start: '2026-10-01', end: '2026-10-31' })
    await expectError(
      rpc('save_allocation_draft', {
        p_bill_id: billId,
        p_method: 'equal',
        p_proration: 'none',
        p_vacancy_policy: 'redistribute',
        p_owner_remainder: '0',
        p_lines: JSON.stringify([{ occupant_id: bob, occupancy_id: bobOcc, amount: '100.00' }]),
      }),
      /not eligible/,
    )
    // Without occupancy reference the finalize step still catches it
    const allocId = await rpc<string>('save_allocation_draft', {
      p_bill_id: billId,
      p_method: 'equal',
      p_proration: 'none',
      p_vacancy_policy: 'redistribute',
      p_owner_remainder: '0',
      p_lines: JSON.stringify([{ occupant_id: bob, amount: '100.00' }]),
    })
    await expectError(rpc('finalize_bill_allocation', { p_allocation_id: allocId }), /did not occupy/)
  })

  it('refuses to finalize estimated bills', async () => {
    const billId = await createBill('100.00', { estimate: true })
    const allocId = await rpc<string>('save_allocation_draft', {
      p_bill_id: billId,
      p_method: 'equal',
      p_proration: 'none',
      p_vacancy_policy: 'redistribute',
      p_owner_remainder: '100.00',
      p_lines: '[]',
    })
    await expectError(rpc('finalize_bill_allocation', { p_allocation_id: allocId }), /estimate/)
  })

  it('makes finalized allocations and bill amounts immutable', async () => {
    const { billId, allocId, lineFor } = await finalizedBill('90.00', [{ occupant_id: alice, occupancy_id: aliceOcc, amount: '90.00' }])
    await asSystem(db) // even the superuser cannot bypass the guard triggers
    await expectError(db.query(`update public.bill_allocation_lines set amount = 1 where id = $1`, [lineFor(alice)]), /immutable/)
    await expectError(db.query(`delete from public.bill_allocations where id = $1`, [allocId]), /immutable/)
    await expectError(db.query(`update public.bills set amount = 1 where id = $1`, [billId]), /locked/)
    // non-financial fields can still be edited
    await asUser(db, finance)
    await db.query(`update public.bills set notes = 'paid via JomPAY' where id = $1`, [billId])
  })

  it('direct writes to allocation tables are blocked for app users', async () => {
    await asUser(db, owner)
    const billId = await createBill('10.00')
    await asUser(db, owner)
    await expectError(
      db.query(`insert into public.bill_allocations (bill_id, method) values ($1, 'equal')`, [billId]),
      /permission denied/,
    )
  })

  it('writes audit records with reasons for finalization', async () => {
    await asUser(db, owner)
    const rows = await db.query<{ reason: string; actor_email: string }>(
      `select reason, actor_email from public.audit_logs where entity_type = 'bill_allocations' and action = 'update'
       order by occurred_at desc limit 1`,
    )
    expect(rows.rows[0]).toEqual({ reason: 'Allocation finalized', actor_email: 'finance@example.com' })
  })
})

describe('payments, credits, refunds and reversals', () => {
  let line: string
  beforeAll(async () => {
    const r = await finalizedBill('150.00', [{ occupant_id: alice, occupancy_id: aliceOcc, amount: '150.00' }])
    line = r.lineFor(alice)
  })

  it('records a partial payment and reduces the outstanding balance', async () => {
    await asUser(db, finance)
    const id = await rpc<string>('record_payment', {
      p_occupant_id: alice,
      p_amount: '50.00',
      p_payment_method: 'duitnow',
      p_paid_at: '2026-12-01',
      p_allocations: JSON.stringify([{ allocation_line_id: line, amount: '50.00' }]),
      p_idempotency_key: 'pay-1',
    })
    expect(await outstanding(line)).toBe('100.00')
    // replay with same idempotency key returns the same payment, no double posting
    const again = await rpc<string>('record_payment', {
      p_occupant_id: alice,
      p_amount: '50.00',
      p_payment_method: 'duitnow',
      p_paid_at: '2026-12-01',
      p_allocations: JSON.stringify([{ allocation_line_id: line, amount: '50.00' }]),
      p_idempotency_key: 'pay-1',
    })
    expect(again).toBe(id)
    expect(await outstanding(line)).toBe('100.00')
  })

  it('rejects allocating more than outstanding', async () => {
    await expectError(
      rpc('record_payment', {
        p_occupant_id: alice,
        p_amount: '120.00',
        p_payment_method: 'cash',
        p_paid_at: '2026-12-01',
        p_allocations: JSON.stringify([{ allocation_line_id: line, amount: '120.00' }]),
      }),
      /exceeds outstanding/,
    )
  })

  it('rejects unallocated money unless the credit flow is explicit', async () => {
    const args = {
      p_occupant_id: alice,
      p_amount: '130.00',
      p_payment_method: 'bank_transfer',
      p_paid_at: '2026-12-02',
      p_allocations: JSON.stringify([{ allocation_line_id: line, amount: '100.00' }]),
    }
    await expectError(rpc('record_payment', args), /Unallocated amount of 30\.00/)
    await rpc('record_payment', { ...args, p_excess_to_credit: true, p_idempotency_key: 'pay-2' })
    expect(await outstanding(line)).toBe('0.00')
    const bal = await one<{ credit_balance: string; outstanding: string }>(
      db,
      `select credit_balance::text, outstanding::text from public.v_occupant_balances where occupant_id = $1`,
      [alice],
    )
    expect(bal.credit_balance).toBe('30.00')
  })

  it('cannot reverse a payment whose credit was already refunded, and refunds respect credit', async () => {
    await expectError(
      rpc('refund_credit', { p_occupant_id: alice, p_amount: '31.00', p_payment_method: 'cash', p_reason: 'Moving out' }),
      /exceeds available credit/,
    )
    await rpc('refund_credit', { p_occupant_id: alice, p_amount: '30.00', p_payment_method: 'cash', p_reason: 'Return overpayment' })
    const pay2 = await one<{ id: string }>(db, `select id from public.payments where idempotency_key = 'pay-2'`)
    await expectError(rpc('reverse_payment', { p_payment_id: pay2.id, p_reason: 'Bounced' }), /already been used or refunded/)
  })

  it('reverses a payment without deleting it and restores the balance (idempotent)', async () => {
    const pay1 = await one<{ id: string }>(db, `select id from public.payments where idempotency_key = 'pay-1'`)
    const rev = await rpc<string>('reverse_payment', { p_payment_id: pay1.id, p_reason: 'Duplicate entry' })
    expect(await outstanding(line)).toBe('50.00')
    expect(await rpc('reverse_payment', { p_payment_id: pay1.id, p_reason: 'again' })).toBe(rev)
    expect(await outstanding(line)).toBe('50.00')
    const rows = await db.query(`select kind from public.payments where id in ($1, $2)`, [pay1.id, rev])
    expect(rows.rows).toHaveLength(2)
  })

  it('never allows deleting or editing payments', async () => {
    await asSystem(db)
    const p = await one<{ id: string }>(db, `select id from public.payments limit 1`)
    await expectError(db.query(`delete from public.payments where id = $1`, [p.id]), /immutable/)
    await expectError(db.query(`update public.payments set amount = 1 where id = $1`, [p.id]), /immutable/)
  })

  it('applies credit to balances', async () => {
    await asUser(db, finance)
    await rpc('record_payment', {
      p_occupant_id: alice,
      p_amount: '20.00',
      p_payment_method: 'cash',
      p_paid_at: '2026-12-03',
      p_allocations: '[]',
      p_excess_to_credit: true,
    })
    await rpc('apply_credit', { p_occupant_id: alice, p_allocations: JSON.stringify([{ allocation_line_id: line, amount: '20.00' }]) })
    expect(await outstanding(line)).toBe('30.00')
    await expectError(
      rpc('apply_credit', { p_occupant_id: alice, p_allocations: JSON.stringify([{ allocation_line_id: line, amount: '5.00' }]) }),
      /Credit available is 0/,
    )
  })

  it('adjusts finalized amounts only through auditable adjustments', async () => {
    await expectError(
      rpc('create_adjustment', {
        p_occupant_id: alice,
        p_adjustment_type: 'waiver',
        p_amount: '-40.00',
        p_reason: 'Goodwill',
        p_allocation_line_id: line,
      }),
      /Maximum reduction is 30\.00/,
    )
    await rpc('create_adjustment', {
      p_occupant_id: alice,
      p_adjustment_type: 'waiver',
      p_amount: '-10.00',
      p_reason: 'Goodwill discount',
      p_allocation_line_id: line,
    })
    expect(await outstanding(line)).toBe('20.00')
    const charge = await rpc<string>('create_adjustment', {
      p_occupant_id: alice,
      p_adjustment_type: 'charge',
      p_amount: '25.00',
      p_reason: 'Lost key replacement',
      p_description: 'Key replacement',
    })
    const r = await one<{ outstanding: string }>(
      db,
      `select outstanding::text from public.v_receivables where adjustment_id = $1`,
      [charge],
    )
    expect(r.outstanding).toBe('25.00')
  })

  it('enforces permissions server-side', async () => {
    await asUser(db, viewer)
    await expectError(
      rpc('record_payment', { p_occupant_id: alice, p_amount: '1.00', p_payment_method: 'cash', p_paid_at: '2026-12-01' }),
      /permission/,
    )
    const visible = await db.query(`select id from public.payments`)
    expect(visible.rows.length).toBeGreaterThan(0)

    await asUser(db, maint)
    const hidden = await db.query(`select id from public.payments`)
    expect(hidden.rows).toHaveLength(0)

    await asUser(db, owner)
    await expectError(
      db.query(
        `insert into public.payments (property_id, occupant_id, amount, payment_method, paid_at, receipt_number)
         values ($1, $2, 10, 'cash', current_date, 'X')`,
        [propertyId, alice],
      ),
      /permission denied/,
    )
  })
})

describe('recurring bills, tasks and reports', () => {
  it('generates recurring bills idempotently', async () => {
    await asUser(db, finance)
    await db.query(
      `insert into public.recurring_bill_rules (property_id, bill_category_id, name, frequency, anchor_date, estimated_amount)
       values ($1, $2, 'Unifi', 'monthly', '2026-09-01', 129.00)`,
      [propertyId, tnbCategory],
    )
    const first = await rpc<number>('generate_recurring_bills', { p_property_id: propertyId, p_until: '2026-12-05' })
    const second = await rpc<number>('generate_recurring_bills', { p_property_id: propertyId, p_until: '2026-12-05' })
    expect(first).toBe(4) // Sep, Oct, Nov, Dec
    expect(second).toBe(0)
  })

  it('creates the next instance when a recurring task is completed', async () => {
    await asUser(db, maint)
    const t = await one<{ id: string }>(
      db,
      `insert into public.tasks (property_id, title, task_type, due_date, recurrence)
       values ($1, 'Take out bins', 'chore', '2026-12-01', 'weekly') returning id`,
      [propertyId],
    )
    const next = await rpc<string>('complete_task', { p_task_id: t.id })
    const n = await one<{ due_date: string }>(db, `select due_date::text from public.tasks where id = $1`, [next])
    expect(n.due_date).toBe('2026-12-08')
    expect(await rpc('complete_task', { p_task_id: t.id })).toBeNull()
  })

  it('reports house costs without counting collections as income', async () => {
    await asUser(db, finance)
    const cat = await one<{ id: string }>(db, `select id from public.expense_categories where code = 'cleaning'`)
    await db.query(
      `insert into public.expenses (property_id, expense_category_id, description, expense_date, amount)
       values ($1, $2, 'Deep clean', '2026-11-20', 80.00)`,
      [propertyId, cat.id],
    )
    const row = await one<Record<string, string>>(
      db,
      `select bill_costs::text, expense_costs::text, house_costs::text, collected::text, refunds::text
       from public.report_monthly_financials($1, '2026-11-01', '2026-12-31') where month = '2026-11-01'`,
      [propertyId],
    )
    expect(Number(row.house_costs)).toBe(Number(row.bill_costs) + Number(row.expense_costs))
    expect(row.expense_costs).toBe('80.00')
    const dec = await one<Record<string, string>>(
      db,
      `select collected::text, refunds::text, house_costs::text from public.report_monthly_financials($1, '2026-11-01', '2026-12-31')
       where month = '2026-12-01'`,
      [propertyId],
    )
    // Dec: payments 50 + 130 + 20 − reversal 50 = 150 collected; refunds 30
    expect(dec.collected).toBe('150.00')
    expect(dec.refunds).toBe('30.00')
  })

  it('creates deduplicated notifications', async () => {
    await asUser(db, finance)
    const a = await rpc<number>('refresh_notifications', { p_property_id: propertyId })
    const b = await rpc<number>('refresh_notifications', { p_property_id: propertyId })
    expect(a).toBeGreaterThan(0)
    expect(b).toBe(0)
  })
})

describe('administrator protections', () => {
  it('prevents removing the last owner and non-owners granting owner', async () => {
    await asUser(db, owner)
    await expectError(
      db.query(`delete from public.role_assignments where profile_id = $1`, [owner]),
      /At least one Owner/,
    )
    await asUser(db, finance)
    await expectError(
      db.query(`insert into public.role_assignments (profile_id, role_id) select $1, id from public.roles where key = 'owner'`, [finance]),
      /row-level security|Only an Owner/,
    )
  })

  it('users cannot elevate their own account status', async () => {
    await asUser(db, viewer)
    await expectError(db.query(`update public.profiles set status = 'disabled' where id = $1`, [viewer]), /cannot change/)
  })
})
