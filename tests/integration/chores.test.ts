import { beforeAll, describe, expect, it } from 'vitest'
import { asSystem, call, createDatabase, one, rejects, rows, type DB } from './harness'
import { setupHousehold, type Household } from './fixtures'

let db: DB
let h: Household
let other: Household
let today: string

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Generate turns as if the app were opened on `day`. */
async function generateAt(rotation: string, day: string) {
  await asSystem(db)
  return (await one<{ n: number }>(db, `select public.generate_rotation_turns($1, $2::date) as n`, [rotation, day])).n
}

async function turns(rotation: string) {
  await asSystem(db)
  return (
    await db.query<{ occurrence_seq: number; due_date: string; assigned_member_id: string | null; rotation_member_id: string; status: string; id: string }>(
      `select id, occurrence_seq, due_date::text, assigned_member_id, rotation_member_id, status from chores where rotation_id = $1 order by occurrence_seq`,
      [rotation],
    )
  ).rows
}

async function rotation(id: string) {
  await asSystem(db)
  return one<{ next_index: number; generated_count: number; member_order: string[]; is_active: boolean; next_due: string | null; next_member_id: string | null }>(
    db,
    `select next_index, generated_count, member_order, is_active, next_due::text, next_member_id from v_chore_rotations where id = $1`,
    [id],
  )
}

beforeAll(async () => {
  db = await createDatabase()
  h = await setupHousehold(db)
  other = await setupHousehold(db, '2')
  today = (await one<{ d: string }>(db, `select public.kl_today()::text d`)).d
})

describe('chore rotation', () => {
  let rot: string

  it('creates the turns that are due, in member order', async () => {
    const { aiman, ben, chloe } = h.members
    rot = await call<string>(db, h.users.ben, 'create_chore_rotation', {
      p_household: h.householdId, p_title: 'Take out the garbage', p_frequency: 'weekly',
      p_start_date: addDays(today, -14), p_members: [aiman, ben, chloe], p_category: 'garbage',
    })
    const t = await turns(rot)
    // Due 14 and 7 days ago and today. Next week's turn is 7 days out, beyond the 6-day lookahead.
    expect(t.map((x) => x.due_date)).toEqual([addDays(today, -14), addDays(today, -7), today])
    expect(t.map((x) => x.assigned_member_id)).toEqual([aiman, ben, chloe])
    const r = await rotation(rot)
    expect(r).toMatchObject({ generated_count: 3, next_index: 0, next_due: addDays(today, 7), next_member_id: aiman })
  })

  it('is idempotent when the app syncs again', async () => {
    expect(await call<number>(db, h.users.chloe, 'sync_chores', { p_household: h.householdId })).toBe(0)
    expect(await turns(rot)).toHaveLength(3)
  })

  it('manual reassignment never moves the rotation sequence', async () => {
    const { aiman, ben, chloe } = h.members
    const t = await turns(rot)
    // Ben's turn (seq 1) is covered by Chloe.
    await call(db, h.users.ben, 'assign_chore', { p_chore: t[1].id, p_member: chloe })
    expect((await rotation(rot)).next_index).toBe(0)
    // Three weeks later the sequence carries on A, B, C regardless.
    await generateAt(rot, addDays(today, 15))
    const after = await turns(rot)
    expect(after.map((x) => x.rotation_member_id)).toEqual([aiman, ben, chloe, aiman, ben, chloe])
    expect(after[1]).toMatchObject({ assigned_member_id: chloe, rotation_member_id: ben })
    expect(after[3].assigned_member_id).toBe(aiman)
    expect(after.map((x) => x.due_date)).toEqual([-14, -7, 0, 7, 14, 21].map((n) => addDays(today, n)))
  })

  it('edits the order and who goes next without touching existing turns', async () => {
    const { aiman, ben, chloe } = h.members
    const before = await turns(rot)
    const r = await rotation(rot)
    await call(db, h.users.aiman, 'update_chore_rotation', {
      p_rotation: rot, p_title: 'Garbage & recycling', p_frequency: 'weekly', p_interval: 1,
      p_next_due: r.next_due, p_members: [chloe, ben, aiman], p_next_member: ben, p_category: 'garbage',
    })
    const after = await rotation(rot)
    expect(after).toMatchObject({ member_order: [chloe, ben, aiman], next_member_id: ben, next_due: r.next_due })
    const t = await turns(rot)
    expect(t.map((x) => x.assigned_member_id)).toEqual(before.map((x) => x.assigned_member_id))
    // Open turns pick up the new title; finished history would keep the old one.
    expect((await rows<{ title: string }>(db, h.users.chloe, `select distinct title from chores where rotation_id = $1`, [rot])).map((x) => x.title)).toEqual(['Garbage & recycling'])
    await generateAt(rot, addDays(today, 22))
    const next = (await turns(rot)).at(-1)!
    expect(next).toMatchObject({ rotation_member_id: ben, due_date: addDays(today, 28) })
  })

  it('re-anchors the schedule when the next date changes', async () => {
    const { aiman, ben } = h.members
    const r = await rotation(rot)
    const shifted = addDays(r.next_due!, 3)
    await call(db, h.users.aiman, 'update_chore_rotation', {
      p_rotation: rot, p_title: 'Garbage & recycling', p_frequency: 'weekly', p_interval: 2,
      p_next_due: shifted, p_members: [aiman, ben, h.members.chloe], p_category: 'garbage',
    })
    const after = await rotation(rot)
    expect(after.next_due).toBe(shifted)
    await generateAt(rot, addDays(shifted, 14))
    const t = await turns(rot)
    expect(t.slice(-2).map((x) => x.due_date)).toEqual([shifted, addDays(shifted, 14)])
  })

  it('keeps the next turn correct when a housemate leaves', async () => {
    const { aiman, ben, chloe } = h.members
    const id = await call<string>(db, h.users.aiman, 'create_chore_rotation', {
      p_household: h.householdId, p_title: 'Mop the floors', p_frequency: 'weekly', p_start_date: today,
      p_members: [aiman, ben, chloe], p_category: 'floor',
    })
    // Turn 0 is Aiman's, so Ben is next.
    expect((await rotation(id)).next_member_id).toBe(ben)
    // Aiman (before the cursor) leaving must not shift it: Ben is still next.
    // Aiman is the owner, so hand ownership to Chloe first.
    await call(db, h.users.aiman, 'transfer_ownership', { p_household: h.householdId, p_new_owner: chloe })
    await call(db, h.users.aiman, 'leave_household', { p_household: h.householdId })
    const r = await rotation(id)
    expect(r).toMatchObject({ member_order: [ben, chloe], next_member_id: ben })
    // Aiman's open chores are unassigned, not silently given to someone.
    const open = await rows<{ assigned_member_id: string | null; rotation_member_id: string }>(db, h.users.ben,
      `select assigned_member_id, rotation_member_id from chores where rotation_id = $1 and status = 'todo'`, [id])
    expect(open).toEqual([{ assigned_member_id: null, rotation_member_id: aiman }])
  })
})

describe('whole-week turns', () => {
  it('each turn covers the whole week, appears when the week starts, and passes on weekly', async () => {
    const { aiman, ben, chloe } = other.members
    // Weeks started 14 and 7 days ago, and today: three weeks so far.
    const id = await call<string>(db, other.users.aiman, 'create_chore_rotation', {
      p_household: other.householdId, p_title: 'Bins week', p_frequency: 'weekly', p_start_date: addDays(today, -14),
      p_members: [aiman, ben, chloe], p_turn_length: 'period',
    })
    await asSystem(db)
    const t = (await db.query<{ starts_on: string; due_date: string; rotation_member_id: string }>(
      `select starts_on::text, due_date::text, rotation_member_id from chores where rotation_id = $1 order by occurrence_seq`, [id])).rows
    expect(t).toEqual([
      { starts_on: addDays(today, -14), due_date: addDays(today, -8), rotation_member_id: aiman },
      { starts_on: addDays(today, -7), due_date: addDays(today, -1), rotation_member_id: ben },
      { starts_on: today, due_date: addDays(today, 6), rotation_member_id: chloe },
    ])
    // Next week's turn isn't on the board yet; the rotation shows who's on duty now.
    const r = await one<{ current_member_id: string; current_until: string; next_member_id: string; next_due: string }>(db,
      `select current_member_id, current_until::text, next_member_id, next_due::text from v_chore_rotations where id = $1`, [id])
    expect(r).toEqual({ current_member_id: chloe, current_until: addDays(today, 6), next_member_id: aiman, next_due: addDays(today, 7) })
    // When next week starts, Aiman's week appears.
    await generateAt(id, addDays(today, 7))
    const last = (await db.query<{ starts_on: string; due_date: string; rotation_member_id: string }>(
      `select starts_on::text, due_date::text, rotation_member_id from chores where rotation_id = $1 order by occurrence_seq desc limit 1`, [id])).rows[0]
    expect(last).toEqual({ starts_on: addDays(today, 7), due_date: addDays(today, 13), rotation_member_id: aiman })
  })

  it('an existing one-day rotation can switch to whole weeks; turns already on the board keep their dates', async () => {
    const { aiman, ben } = other.members
    const id = await call<string>(db, other.users.ben, 'create_chore_rotation', {
      p_household: other.householdId, p_title: 'Sweep', p_frequency: 'weekly', p_start_date: today, p_members: [aiman, ben],
    })
    await asSystem(db)
    const before = (await db.query<{ due_date: string; starts_on: string | null }>(`select due_date::text, starts_on::text from chores where rotation_id = $1`, [id])).rows
    expect(before).toEqual([{ due_date: today, starts_on: null }])
    const monday = addDays(today, 7)
    await call(db, other.users.ben, 'update_chore_rotation', {
      p_rotation: id, p_title: 'Sweep', p_frequency: 'weekly', p_interval: 1, p_next_due: monday, p_members: [aiman, ben], p_turn_length: 'period',
    })
    await asSystem(db)
    expect((await one<{ turn_length: string; next_due: string }>(db, `select turn_length, next_due::text from v_chore_rotations where id = $1`, [id]))).toEqual({ turn_length: 'period', next_due: monday })
    expect((await db.query(`select 1 from chores where rotation_id = $1`, [id])).rows).toHaveLength(1)
    await generateAt(id, monday)
    const week = (await db.query<{ starts_on: string; due_date: string }>(`select starts_on::text, due_date::text from chores where rotation_id = $1 and starts_on is not null`, [id])).rows
    expect(week).toEqual([{ starts_on: monday, due_date: addDays(monday, 6) }])
  })
})

describe('rotation dates', () => {
  it('monthly turns on the 31st never drift', async () => {
    await asSystem(db)
    const res = await db.query<{ d: string }>(`select public.rotation_due('monthly', 1, '2027-01-31', s)::text d from generate_series(0, 3) s`)
    expect(res.rows.map((r) => r.d)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
  })

  it('paused rotations resume from the next date without a backlog', async () => {
    const { ben, chloe } = h.members
    const id = await call<string>(db, h.users.ben, 'create_chore_rotation', {
      p_household: h.householdId, p_title: 'Water the plants', p_frequency: 'daily', p_start_date: addDays(today, -2),
      p_members: [ben, chloe],
    })
    expect(await turns(id)).toHaveLength(3)
    await call(db, h.users.ben, 'set_rotation_active', { p_rotation: id, p_active: false })
    expect(await generateAt(id, addDays(today, 30))).toBe(0)
    await call(db, h.users.chloe, 'set_rotation_active', { p_rotation: id, p_active: true })
    const r = await rotation(id)
    expect(r.is_active).toBe(true)
    expect(r.next_due! > today).toBe(true)
    expect(await turns(id)).toHaveLength(3)
  })
})

describe('chores', () => {
  let chore: string

  it('creates, starts, completes and reopens a one-off chore', async () => {
    const { ben, chloe } = h.members
    chore = await call<string>(db, h.users.chloe, 'create_chore', {
      p_household: h.householdId, p_title: 'Buy a new mop', p_due_date: addDays(today, 2), p_assigned_member: ben, p_priority: 'high',
    })
    await call(db, h.users.ben, 'set_chore_status', { p_chore: chore, p_status: 'in_progress' })
    await call(db, h.users.chloe, 'set_chore_status', { p_chore: chore, p_status: 'done', p_note: 'Got it at Mr DIY', p_completed_by: ben })
    let c = (await rows<{ status: string; completed_by_member_id: string; completed_at: string | null; status_note: string }>(db, h.users.ben, `select * from chores where id = $1`, [chore]))[0]
    expect(c).toMatchObject({ status: 'done', completed_by_member_id: ben, status_note: 'Got it at Mr DIY' })
    expect(c.completed_at).not.toBeNull()
    await call(db, h.users.ben, 'set_chore_status', { p_chore: chore, p_status: 'todo' })
    c = (await rows<typeof c>(db, h.users.ben, `select * from chores where id = $1`, [chore]))[0]
    expect(c).toMatchObject({ status: 'todo', completed_at: null })
    expect(chloe).toBeTruthy()
  })

  it('keeps a history of every status change', async () => {
    const log = await rows<{ action: string }>(db, h.users.ben, `select action from activity_logs where entity_id = $1 order by created_at`, [chore])
    expect(log.map((l) => l.action)).toEqual(['insert', 'status:in_progress', 'status:done', 'status:todo'])
  })

  it('rotation turns are skipped, not cancelled, and keep their date', async () => {
    await asSystem(db)
    const turn = await one<{ id: string; due_date: string }>(db, `select id, due_date::text from chores where rotation_id is not null and household_id = $1 and status = 'todo' limit 1`, [h.householdId])
    await rejects(call(db, h.users.ben, 'set_chore_status', { p_chore: turn.id, p_status: 'cancelled' }), /Skip a rotation turn/)
    await rejects(call(db, h.users.ben, 'update_chore', { p_chore: turn.id, p_title: 'x', p_due_date: addDays(turn.due_date, 1) }), /keeps its scheduled date/)
    await call(db, h.users.ben, 'set_chore_status', { p_chore: turn.id, p_status: 'skipped', p_note: 'Away this week' })
  })

  it('validates assignees and permissions', async () => {
    await rejects(call(db, h.users.ben, 'create_chore', { p_household: h.householdId, p_title: 'x', p_assigned_member: other.members.ben }), /active member/)
    await rejects(call(db, other.users.ben, 'set_chore_status', { p_chore: chore, p_status: 'done' }), /not a member/)
    await rejects(call(db, h.users.ben, 'delete_chore', { p_chore: chore }), /Only the owner/)
    await rejects(call(db, h.users.ben, 'create_chore_rotation', {
      p_household: h.householdId, p_title: 'x', p_frequency: 'weekly', p_start_date: today, p_members: [h.members.ben, h.members.ben],
    }), /only once/)
  })

  it('other households cannot see chores, and direct writes are blocked', async () => {
    expect(await rows(db, other.users.aiman, `select id from chores where household_id = $1`, [h.householdId])).toHaveLength(0)
    expect(await rows(db, other.users.aiman, `select id from v_chore_rotations where household_id = $1`, [h.householdId])).toHaveLength(0)
    await rejects(rows(db, h.users.ben, `update chores set status = 'done' where id = $1`, [chore]), /permission denied/)
    await rejects(rows(db, h.users.ben, `insert into chores (household_id, title) values ($1, 'x')`, [h.householdId]), /permission denied/)
  })

  it('the creator of a one-off chore can delete it', async () => {
    await call(db, h.users.chloe, 'delete_chore', { p_chore: chore })
    expect(await rows(db, h.users.chloe, `select id from chores where id = $1`, [chore])).toHaveLength(0)
  })
})

describe('house events & comments', () => {
  let event: string

  it('creates and edits events with validation', async () => {
    event = await call<string>(db, h.users.ben, 'create_event', {
      p_household: h.householdId, p_title: 'Landlord inspection', p_start_at: `${addDays(today, 5)}T10:00:00+08:00`,
      p_end_at: `${addDays(today, 5)}T11:00:00+08:00`, p_category: 'landlord', p_remind_minutes_before: 1440,
    })
    await rejects(call(db, h.users.ben, 'create_event', {
      p_household: h.householdId, p_title: 'Backwards', p_start_at: `${today}T10:00:00Z`, p_end_at: `${today}T09:00:00Z`,
    }), /end after it starts/)
    await rejects(call(db, h.users.ben, 'create_event', {
      p_household: h.householdId, p_title: 'x', p_start_at: `${today}T10:00:00Z`, p_end_at: `${today}T11:00:00Z`, p_recurrence_until: addDays(today, 9),
    }), /Only repeating events/)
    await call(db, h.users.chloe, 'update_event', {
      p_event: event, p_title: 'Landlord inspection (aircon)', p_start_at: `${addDays(today, 5)}T10:00:00+08:00`,
      p_end_at: `${addDays(today, 5)}T12:00:00+08:00`, p_category: 'landlord',
    })
  })

  it('only the creator or owner can delete an event', async () => {
    // Chloe became the owner earlier; Ben created the event.
    const ownEvent = await call<string>(db, h.users.ben, 'create_event', {
      p_household: h.householdId, p_title: 'Movie night', p_start_at: `${today}T20:00:00Z`, p_end_at: `${today}T23:00:00Z`, p_category: 'gathering',
    })
    const someoneElses = await call<string>(db, h.users.chloe, 'create_event', {
      p_household: h.householdId, p_title: 'Chloe’s parents visit', p_start_at: `${today}T12:00:00Z`, p_end_at: `${today}T15:00:00Z`, p_category: 'visitor',
    })
    await rejects(call(db, h.users.ben, 'delete_event', { p_event: someoneElses }), /Only the owner/)
    await call(db, h.users.ben, 'delete_event', { p_event: ownEvent })
    await call(db, h.users.chloe, 'delete_event', { p_event: someoneElses })
  })

  it('threads comments, with edits by the author only and soft deletes', async () => {
    const c1 = await call<string>(db, h.users.ben, 'add_comment', { p_household: h.householdId, p_target_type: 'house_event', p_target_id: event, p_body: 'I can be home at 10.' })
    const c2 = await call<string>(db, h.users.chloe, 'add_comment', { p_household: h.householdId, p_target_type: 'house_event', p_target_id: event, p_body: 'Thanks!', p_parent: c1 })
    // A reply to a reply attaches to the top-level comment.
    const c3 = await call<string>(db, h.users.ben, 'add_comment', { p_household: h.householdId, p_target_type: 'house_event', p_target_id: event, p_body: 'np', p_parent: c2 })
    await asSystem(db)
    expect((await one<{ parent_id: string }>(db, `select parent_id from comments where id = $1`, [c3])).parent_id).toBe(c1)
    await rejects(call(db, h.users.chloe, 'edit_comment', { p_comment: c1, p_body: 'hacked' }), /your own/)
    await call(db, h.users.ben, 'edit_comment', { p_comment: c1, p_body: 'I can be home at 10:30.' })
    await call(db, h.users.ben, 'delete_comment', { p_comment: c3 })
    const list = await rows<{ body: string; edited_at: string | null; deleted_at: string | null }>(db, h.users.chloe, `select body, edited_at, deleted_at from comments where target_id = $1 order by created_at`, [event])
    expect(list[0].body).toBe('I can be home at 10:30.')
    expect(list[0].edited_at).not.toBeNull()
    expect(list[2]).toMatchObject({ body: '' })
    expect(list[2].deleted_at).not.toBeNull()
  })

  it('cannot comment on another household’s items', async () => {
    await rejects(call(db, other.users.ben, 'add_comment', { p_household: other.householdId, p_target_type: 'house_event', p_target_id: event, p_body: 'hi' }), /does not exist/)
    expect(await rows(db, other.users.ben, `select id from comments`)).toHaveLength(0)
    expect(await rows(db, other.users.ben, `select id from house_events`)).toHaveLength(0)
  })
})
