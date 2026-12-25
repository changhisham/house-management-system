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

describe('house notes', () => {
  it('any housemate can add and edit, and blank notes are refused', async () => {
    const id = await call<string>(db, h.users.ben, 'save_house_note', { p_household: h.householdId, p_title: ' TNB ', p_body: 'Account no. 220012345678' })
    await call(db, h.users.chloe, 'save_house_note', { p_household: h.householdId, p_title: 'TNB', p_body: 'Account no. 220087654321', p_note: id })
    expect(await rows(db, h.users.ben, `select title, body from house_notes`)).toEqual([{ title: 'TNB', body: 'Account no. 220087654321' }])
    await rejects(call(db, h.users.ben, 'save_house_note', { p_household: h.householdId, p_title: ' ', p_body: 'x' }), /title/)
    await rejects(call(db, h.users.ben, 'save_house_note', { p_household: h.householdId, p_title: 'x', p_body: ' ' }), /Write a note/)
  })

  it('stays inside the house, out of the activity log, and only the adder or the owner can delete', async () => {
    const id = await call<string>(db, h.users.ben, 'save_house_note', { p_household: h.householdId, p_title: 'Wi-Fi', p_body: 'secret' })
    expect(await rows(db, other.users.ben, `select id from house_notes`)).toHaveLength(0)
    await rejects(call(db, other.users.ben, 'save_house_note', { p_household: h.householdId, p_title: 'x', p_body: 'x' }), /./)
    // Naming your own house doesn't let you edit another house's note.
    await rejects(call(db, other.users.ben, 'save_house_note', { p_household: other.householdId, p_title: 'x', p_body: 'x', p_note: id }), /not found/)
    await rejects(call(db, other.users.ben, 'delete_house_note', { p_note: id }), /./)
    await rejects(call(db, h.users.chloe, 'delete_house_note', { p_note: id }), /Only whoever added it/)
    await call(db, h.users.aiman, 'delete_house_note', { p_note: id })
    expect(await rows(db, h.users.ben, `select id from house_notes where id = $1`, [id])).toHaveLength(0)
    expect(await rows(db, h.users.ben, `select id from activity_logs where entity_type = 'house_notes'`)).toHaveLength(0)
  })
})
