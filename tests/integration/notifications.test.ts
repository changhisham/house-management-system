import { beforeAll, describe, expect, it } from 'vitest'
import { asSystem, call, createDatabase, one, rejects, rows, type DB } from './harness'
import { setupHousehold, type Household } from './fixtures'

let db: DB
let h: Household
let other: Household

const inbox = (userId: string, kind?: string) =>
  rows<{ id: string; kind: string; title: string; body: string | null; link: string; read_at: string | null; category: string }>(
    db, userId, `select * from notifications where ($1::text is null or kind = $1) order by created_at desc`, [kind ?? null])

async function clearAll() {
  await asSystem(db)
  await db.query(`delete from notifications`)
}

beforeAll(async () => {
  db = await createDatabase()
  h = await setupHousehold(db)
  other = await setupHousehold(db, '2')
})

describe('notifications', () => {
  it('tell each housemate what they owe, never the person who recorded it', async () => {
    await clearAll()
    const { aiman, ben, chloe } = h.members
    await call(db, h.users.chloe, 'record_expense', { p_household: h.householdId, p_category: h.expenseCategory, p_description: 'Groceries', p_amount: 90, p_spent_on: '2026-12-01', p_paid_by: chloe, p_split_method: 'equal', p_members: [aiman, ben, chloe] })
    const ben1 = await inbox(h.users.ben, 'owe:expense')
    expect(ben1).toHaveLength(1)
    expect(ben1[0]).toMatchObject({ title: 'You owe Chloe RM 30.00', category: 'money' })
    expect(ben1[0].link).toMatch(/^\/expenses\//)
    expect(await inbox(h.users.chloe)).toHaveLength(0)
  })

  it('tell the recipient about a repayment, and the payer when someone else records it', async () => {
    await clearAll()
    // Ben and Aiman each owe Chloe RM 30 for the groceries.
    await call(db, h.users.chloe, 'record_transfer', { p_household: h.householdId, p_from: h.members.ben, p_to: h.members.chloe, p_amount: 10, p_transferred_on: '2026-12-02', p_method: 'cash' })
    expect((await inbox(h.users.ben, 'repayment-recorded'))[0].title).toBe('Chloe confirmed receiving your RM 10.00')
    expect(await inbox(h.users.chloe)).toHaveLength(0)
    await clearAll()
    await call(db, h.users.aiman, 'record_transfer', { p_household: h.householdId, p_from: h.members.ben, p_to: h.members.chloe, p_amount: 5, p_transferred_on: '2026-12-02', p_method: 'cash' })
    expect((await inbox(h.users.ben, 'repayment-recorded'))[0].title).toBe('Aiman recorded your RM 5.00 payment to Chloe')
    expect((await inbox(h.users.chloe, 'repaid'))[0].title).toBe('Ben paid you RM 5.00')
    await clearAll()
    await call(db, h.users.aiman, 'record_transfer', { p_household: h.householdId, p_from: h.members.aiman, p_to: h.members.chloe, p_amount: 5, p_transferred_on: '2026-12-02', p_method: 'duitnow' })
    expect((await inbox(h.users.chloe, 'repaid'))[0].title).toBe('Aiman paid you RM 5.00')
    expect(await inbox(h.users.aiman)).toHaveLength(0)
  })

  it('announce your rotation turn even when you opened the app yourself', async () => {
    await clearAll()
    await call(db, h.users.ben, 'create_chore_rotation', { p_household: h.householdId, p_title: 'Bins', p_frequency: 'weekly', p_start_date: '2026-12-05', p_members: [h.members.ben, h.members.chloe] })
    expect((await inbox(h.users.ben, 'turn'))[0].title).toBe('Your turn: Bins')
  })

  it('tell you when someone else does your chore', async () => {
    await clearAll()
    const chore = await call<string>(db, h.users.aiman, 'create_chore', { p_household: h.householdId, p_title: 'Descale kettle', p_assigned_member: h.members.ben })
    expect((await inbox(h.users.ben, 'assigned'))[0].title).toBe('New chore for you: Descale kettle')
    await call(db, h.users.chloe, 'set_chore_status', { p_chore: chore, p_status: 'done' })
    const n = (await inbox(h.users.ben, 'done-for-you'))[0]
    expect(n).toMatchObject({ title: 'Chloe did Descale kettle', body: 'They covered it for you' })
  })

  it('bring everyone into a comment thread except the commenter', async () => {
    await clearAll()
    const notice = await call<string>(db, h.users.aiman, 'post_announcement', { p_household: h.householdId, p_title: 'Wi-Fi password', p_body: 'It’s on the fridge.' })
    expect(await inbox(h.users.ben, 'notice')).toHaveLength(1)
    expect(await inbox(h.users.aiman, 'notice')).toHaveLength(0)
    await call(db, h.users.ben, 'add_comment', { p_household: h.householdId, p_target_type: 'announcement', p_target_id: notice, p_body: 'Thanks!' })
    await call(db, h.users.chloe, 'add_comment', { p_household: h.householdId, p_target_type: 'announcement', p_target_id: notice, p_body: 'Got it' })
    expect((await inbox(h.users.aiman, 'comment')).map((n) => n.title)).toEqual(['Chloe commented on Wi-Fi password', 'Ben commented on Wi-Fi password'])
    expect((await inbox(h.users.ben, 'comment')).map((n) => n.title)).toEqual(['Chloe commented on Wi-Fi password'])
    expect(await inbox(h.users.chloe, 'comment')).toHaveLength(0)
  })

  it('respect muted categories', async () => {
    await clearAll()
    await call(db, h.users.chloe, 'set_notification_prefs', { p_household: h.householdId, p_muted: ['events'], p_push_off: ['money'] })
    await call(db, h.users.ben, 'create_event', { p_household: h.householdId, p_title: 'Movie night', p_start_at: '2026-12-20T12:00:00Z', p_end_at: '2026-12-20T14:00:00Z' })
    expect(await inbox(h.users.chloe)).toHaveLength(0)
    expect(await inbox(h.users.aiman, 'event')).toHaveLength(1)
    await rejects(call(db, h.users.chloe, 'set_notification_prefs', { p_household: h.householdId, p_muted: ['spam'], p_push_off: [] }), /Unknown notification category/)
    await call(db, h.users.chloe, 'set_notification_prefs', { p_household: h.householdId, p_muted: [], p_push_off: [] })
  })

  it('are private, read only through the app, and marked read per person', async () => {
    await clearAll()
    await call(db, h.users.ben, 'post_announcement', { p_household: h.householdId, p_title: 'Parcel', p_body: 'At the guardhouse' })
    const mine = await inbox(h.users.aiman)
    expect(mine).toHaveLength(1)
    // Nobody can read someone else's inbox, even in the same house.
    expect(await rows(db, h.users.chloe, `select * from notifications where id = $1`, [mine[0].id])).toHaveLength(0)
    expect(await rows(db, other.users.aiman, `select * from notifications`)).toHaveLength(0)
    await rejects(rows(db, h.users.aiman, `update notifications set read_at = now()`), /permission denied/)
    await rejects(rows(db, h.users.aiman, `insert into notifications (household_id, member_id, category, kind, title) values ($1, $2, 'house', 'x', 'x')`, [h.householdId, h.members.aiman]), /permission denied/)
    expect(await call<number>(db, h.users.aiman, 'mark_notifications_read', { p_household: h.householdId })).toBe(1)
    expect((await inbox(h.users.aiman))[0].read_at).not.toBeNull()
    expect((await inbox(h.users.chloe))[0].read_at).toBeNull()
  })

  it('keep push subscriptions per person, with keys never readable', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc123'
    await call(db, h.users.ben, 'save_push_subscription', { p_household: h.householdId, p_endpoint: endpoint, p_p256dh: 'key', p_auth: 'secret', p_user_agent: 'Test' })
    expect(await rows(db, h.users.ben, `select endpoint from push_subscriptions`)).toHaveLength(1)
    expect(await rows(db, h.users.chloe, `select endpoint from push_subscriptions`)).toHaveLength(0)
    await rejects(rows(db, h.users.ben, `select auth from push_subscriptions`), /permission denied/)
    await rejects(call(db, h.users.ben, 'save_push_subscription', { p_household: h.householdId, p_endpoint: 'http://insecure', p_p256dh: 'k', p_auth: 's' }), /Invalid push endpoint/)
    // Without push configured (no Vault secrets / pg_net), notifying still works.
    await call(db, h.users.aiman, 'post_announcement', { p_household: h.householdId, p_title: 'Push-free', p_body: 'ok' })
    expect((await inbox(h.users.ben, 'notice')).map((n) => n.title)).toContain('Push-free')
    await call(db, h.users.chloe, 'delete_push_subscription', { p_endpoint: endpoint })
    expect(await rows(db, h.users.ben, `select endpoint from push_subscriptions`)).toHaveLength(1)
    await call(db, h.users.ben, 'delete_push_subscription', { p_endpoint: endpoint })
    expect(await rows(db, h.users.ben, `select endpoint from push_subscriptions`)).toHaveLength(0)
  })

  it('stop when the house is deleted', async () => {
    await call(db, other.users.ben, 'post_announcement', { p_household: other.householdId, p_title: 'Bye', p_body: 'x' })
    await asSystem(db)
    const n = await one<{ n: number }>(db, `select count(*)::int n from notifications where household_id = $1`, [other.householdId])
    expect(n.n).toBeGreaterThan(0)
    await call(db, other.users.aiman, 'delete_household', { p_household: other.householdId, p_confirm_name: 'Jalan Ampang House2' })
    await asSystem(db)
    expect((await one<{ n: number }>(db, `select count(*)::int n from notifications where household_id = $1`, [other.householdId])).n).toBe(0)
  })
})
