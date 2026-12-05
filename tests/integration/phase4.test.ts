import { beforeAll, describe, expect, it } from 'vitest'
import { asSystem, call, createDatabase, one, rejects, rows, type DB } from './harness'
import { setupHousehold, type Household } from './fixtures'

let db: DB
let h: Household
let other: Household
let repairsCategory: string

beforeAll(async () => {
  db = await createDatabase()
  h = await setupHousehold(db)
  other = await setupHousehold(db, '2')
  await asSystem(db)
  repairsCategory = (await one<{ id: string }>(db, `select id from expense_categories where household_id = $1 and name = 'Repairs'`, [h.householdId])).id
})

describe('notice board', () => {
  let notice: string

  it('posts a notice that the author has already read', async () => {
    notice = await call<string>(db, h.users.ben, 'post_announcement', { p_household: h.householdId, p_title: 'Water cut on Saturday', p_body: 'Air Selangor maintenance 9am to 5pm. Fill some buckets!', p_important: true })
    const asChloe = await rows<{ read_count: number; member_count: number; read_by_me: boolean; is_important: boolean; pinned_at: string | null }>(db, h.users.chloe, `select * from v_announcements where id = $1`, [notice])
    expect(asChloe[0]).toMatchObject({ read_count: 1, member_count: 3, read_by_me: false, is_important: true, pinned_at: null })
    const asBen = await rows<{ read_by_me: boolean }>(db, h.users.ben, `select read_by_me from v_announcements where id = $1`, [notice])
    expect(asBen[0].read_by_me).toBe(true)
  })

  it('tracks who has read it, once each', async () => {
    expect(await call<number>(db, h.users.chloe, 'mark_announcements_read', { p_household: h.householdId, p_announcements: [notice] })).toBe(1)
    expect(await call<number>(db, h.users.chloe, 'mark_announcements_read', { p_household: h.householdId })).toBe(0)
    const n = await rows<{ read_count: number }>(db, h.users.aiman, `select read_count from v_announcements where id = $1`, [notice])
    expect(n[0].read_count).toBe(2)
  })

  it('only the author edits; the author or owner pins and deletes', async () => {
    await rejects(call(db, h.users.chloe, 'update_announcement', { p_announcement: notice, p_title: 'x', p_body: 'y' }), /Only the person who posted/)
    await rejects(call(db, h.users.chloe, 'set_announcement_pinned', { p_announcement: notice, p_pinned: true }), /Only the person who posted it, or the owner/)
    await call(db, h.users.aiman, 'set_announcement_pinned', { p_announcement: notice, p_pinned: true })
    await call(db, h.users.ben, 'update_announcement', { p_announcement: notice, p_title: 'Water cut on Saturday (updated)', p_body: 'Now 10am to 4pm.', p_important: true })
    const a = (await rows<{ pinned_at: string | null; edited_at: string | null; title: string }>(db, h.users.ben, `select * from announcements where id = $1`, [notice]))[0]
    expect(a.pinned_at).not.toBeNull()
    expect(a.edited_at).not.toBeNull()
    await call(db, h.users.ben, 'add_comment', { p_household: h.householdId, p_target_type: 'announcement', p_target_id: notice, p_body: 'Buckets are in the store room.' })
    await rejects(call(db, h.users.chloe, 'delete_announcement', { p_announcement: notice }), /Only the person who posted it, or the owner/)
    await call(db, h.users.aiman, 'delete_announcement', { p_announcement: notice })
    expect(await rows(db, h.users.ben, `select id from comments where target_id = $1`, [notice])).toHaveLength(0)
  })
})

describe('remarks', () => {
  it('is discussed and resolved with a written outcome', async () => {
    const r = await call<string>(db, h.users.chloe, 'create_remark', { p_household: h.householdId, p_kind: 'complaint', p_title: 'Dishes left overnight', p_body: 'The sink is full most mornings.' })
    await call(db, h.users.ben, 'add_comment', { p_household: h.householdId, p_target_type: 'remark', p_target_id: r, p_body: 'Sorry, that was me. Will wash before bed.' })
    await call(db, h.users.ben, 'set_remark_status', { p_remark: r, p_status: 'discussing' })
    await rejects(call(db, h.users.ben, 'set_remark_status', { p_remark: r, p_status: 'resolved' }), /what was agreed/)
    await rejects(call(db, h.users.ben, 'set_remark_status', { p_remark: r, p_status: 'dismissed', p_resolution: 'nah' }), /Only the person who raised it/)
    await call(db, h.users.aiman, 'set_remark_status', { p_remark: r, p_status: 'resolved', p_resolution: 'Dishes are washed the same night.' })
    const row = (await rows<{ status: string; resolution: string; resolved_by_member_id: string; comment_count: number }>(db, h.users.chloe, `select * from v_remarks where id = $1`, [r]))[0]
    expect(row).toMatchObject({ status: 'resolved', resolution: 'Dishes are washed the same night.', resolved_by_member_id: h.members.aiman, comment_count: 1 })
    await rejects(call(db, h.users.chloe, 'update_remark', { p_remark: r, p_kind: 'complaint', p_title: 'x' }), /Reopen it/)
    await call(db, h.users.chloe, 'set_remark_status', { p_remark: r, p_status: 'open' })
    const reopened = (await rows<{ status: string; resolution: string | null; resolved_at: string | null }>(db, h.users.chloe, `select * from remarks where id = $1`, [r]))[0]
    expect(reopened).toMatchObject({ status: 'open', resolution: null, resolved_at: null })
  })

  it('becomes a chore exactly once', async () => {
    const r = await call<string>(db, h.users.aiman, 'create_remark', { p_household: h.householdId, p_kind: 'suggestion', p_title: 'Clean the aircon filters monthly' })
    const chore = await call<string>(db, h.users.ben, 'convert_remark_to_chore', { p_remark: r, p_title: 'Clean the aircon filters', p_assigned_member: h.members.ben, p_category: 'living_room' })
    const c = (await rows<{ title: string; assigned_member_id: string; description: string }>(db, h.users.ben, `select * from chores where id = $1`, [chore]))[0]
    expect(c).toMatchObject({ title: 'Clean the aircon filters', assigned_member_id: h.members.ben })
    expect(c.description).toContain('Clean the aircon filters monthly')
    const rem = (await rows<{ status: string; converted_to_type: string; converted_to_id: string }>(db, h.users.ben, `select * from remarks where id = $1`, [r]))[0]
    expect(rem).toMatchObject({ status: 'resolved', converted_to_type: 'chore', converted_to_id: chore })
    await rejects(call(db, h.users.ben, 'convert_remark_to_issue', { p_remark: r, p_title: 'x' }), /already been turned into a chore/)
  })

  it('becomes a maintenance issue linked back to the remark', async () => {
    const r = await call<string>(db, h.users.ben, 'create_remark', { p_household: h.householdId, p_kind: 'complaint', p_title: 'Shower drain is slow', p_body: 'Takes ages to empty.' })
    const issue = await call<string>(db, h.users.chloe, 'convert_remark_to_issue', { p_remark: r, p_title: 'Blocked shower drain', p_category: 'plumbing', p_location: 'Common bathroom', p_priority: 'high' })
    const i = (await rows<{ source_remark_id: string; reported_by_member_id: string; status: string; description: string }>(db, h.users.ben, `select * from maintenance_issues where id = $1`, [issue]))[0]
    expect(i).toMatchObject({ source_remark_id: r, reported_by_member_id: h.members.chloe, status: 'open', description: 'Takes ages to empty.' })
  })
})

describe('maintenance', () => {
  let issue: string

  it('moves to scheduled when a visit is booked, and resolves with a cost', async () => {
    issue = await call<string>(db, h.users.aiman, 'report_issue', { p_household: h.householdId, p_title: 'Kitchen tap leaking', p_category: 'plumbing', p_location: 'Kitchen', p_priority: 'high', p_responsibility: 'household' })
    await rejects(call(db, h.users.ben, 'update_issue', { p_issue: issue, p_title: 'Kitchen tap leaking', p_contractor_phone: 'call me' }), /valid phone/)
    await call(db, h.users.ben, 'update_issue', {
      p_issue: issue, p_title: 'Kitchen tap leaking', p_category: 'plumbing', p_location: 'Kitchen', p_priority: 'high', p_responsibility: 'household',
      p_assigned_member: h.members.ben, p_contractor_name: 'Ah Seng Plumbing', p_contractor_phone: '+60 12-888 1234',
      p_scheduled_for: '2027-01-10T02:00:00Z', p_estimated_cost: 120,
    })
    let i = (await rows<{ status: string; assigned_member_id: string }>(db, h.users.ben, `select * from maintenance_issues where id = $1`, [issue]))[0]
    expect(i).toMatchObject({ status: 'scheduled', assigned_member_id: h.members.ben })
    await rejects(call(db, h.users.ben, 'set_issue_status', { p_issue: issue, p_status: 'resolved', p_actual_cost: 10.005 }), /valid cost/)
    await call(db, h.users.ben, 'set_issue_status', { p_issue: issue, p_status: 'resolved', p_actual_cost: 150, p_note: 'Replaced the cartridge' })
    i = (await rows<typeof i & { resolved_at: string | null; actual_cost: string }>(db, h.users.ben, `select * from maintenance_issues where id = $1`, [issue]))[0]
    expect(i).toMatchObject({ status: 'resolved', actual_cost: '150.00' })
    expect((i as { resolved_at: string | null }).resolved_at).not.toBeNull()
  })

  it('shares a house-paid repair as an expense, atomically and once', async () => {
    const { aiman, ben, chloe } = h.members
    const args = { p_issue: issue, p_category: repairsCategory, p_paid_by: ben, p_amount: 150, p_spent_on: '2027-01-10', p_split_method: 'equal', p_members: [aiman, ben, chloe], p_idempotency_key: 'repair-1' }
    const e1 = await call<string>(db, h.users.ben, 'record_maintenance_expense', args)
    // A double-tap returns the same expense rather than charging twice.
    expect(await call<string>(db, h.users.ben, 'record_maintenance_expense', args)).toBe(e1)
    await rejects(call(db, h.users.ben, 'record_maintenance_expense', { ...args, p_idempotency_key: 'repair-2' }), /already shared/)
    const owed = await rows<{ debtor_member_id: string; amount: string }>(db, h.users.chloe, `select debtor_member_id, amount from obligations where source_type = 'expense' and source_id = $1 order by debtor_member_id`, [e1])
    expect(owed.map((o) => o.amount).sort()).toEqual(['50.00', '50.00'])
    const v = (await rows<{ expense_id: string; expense_status: string }>(db, h.users.chloe, `select expense_id, expense_status from v_maintenance where id = $1`, [issue]))[0]
    expect(v).toMatchObject({ expense_id: e1, expense_status: 'recorded' })
    // The cost is locked while it's shared.
    await rejects(call(db, h.users.ben, 'set_issue_status', { p_issue: issue, p_status: 'resolved', p_actual_cost: 99 }), /already shared/)
    await rejects(call(db, h.users.ben, 'update_issue', { p_issue: issue, p_title: 'Kitchen tap leaking', p_responsibility: 'landlord' }), /Void that expense first/)
    await rejects(call(db, h.users.aiman, 'delete_issue', { p_issue: issue }), /Void that expense first/)
    // Once voided, it can be recorded again.
    await call(db, h.users.ben, 'void_expense', { p_expense: e1, p_reason: 'Wrong amount' })
    const e2 = await call<string>(db, h.users.ben, 'record_maintenance_expense', { ...args, p_amount: 140, p_idempotency_key: 'repair-3' })
    expect(e2).not.toBe(e1)
  })

  it('refuses to share a landlord-paid repair', async () => {
    const i = await call<string>(db, h.users.chloe, 'report_issue', { p_household: h.householdId, p_title: 'Aircon not cooling', p_category: 'aircon', p_responsibility: 'landlord' })
    await rejects(call(db, h.users.chloe, 'record_maintenance_expense', { p_issue: i, p_category: repairsCategory, p_paid_by: h.members.chloe, p_amount: 80, p_spent_on: '2027-01-01', p_split_method: 'equal', p_members: [h.members.aiman, h.members.ben, h.members.chloe] }), /landlord is paying/)
    await rejects(call(db, h.users.ben, 'delete_issue', { p_issue: i }), /Only the person who reported it/)
    await call(db, h.users.chloe, 'delete_issue', { p_issue: i })
  })
})

describe('phase 4 isolation', () => {
  it('other households see nothing and cannot write directly', async () => {
    for (const t of ['announcements', 'v_announcements', 'remarks', 'v_remarks', 'maintenance_issues', 'v_maintenance', 'announcement_reads']) {
      expect(await rows(db, other.users.ben, `select 1 from ${t} where household_id = $1`, [h.householdId]), t).toHaveLength(0)
    }
    await rejects(rows(db, h.users.ben, `insert into announcements (household_id, title, body) values ($1, 'x', 'y')`, [h.householdId]), /permission denied/)
    await rejects(rows(db, h.users.ben, `update maintenance_issues set actual_cost = 1`), /permission denied/)
    await rejects(rows(db, h.users.ben, `insert into announcement_reads (announcement_id, member_id, household_id) values (gen_random_uuid(), $1, $2)`, [h.members.ben, h.householdId]), /permission denied/)
    await rejects(call(db, other.users.ben, 'report_issue', { p_household: h.householdId, p_title: 'x' }), /not a member/)
  })
})
