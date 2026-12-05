import { asSystem, call, createUser, one, type DB } from './harness'

export interface Household {
  householdId: string
  users: { aiman: string; ben: string; chloe: string }
  members: { aiman: string; ben: string; chloe: string }
  billCategory: string
  expenseCategory: string
}

async function memberId(db: DB, householdId: string, userId: string) {
  await asSystem(db)
  return (await one<{ id: string }>(db, `select id from public.household_members where household_id = $1 and user_id = $2`, [householdId, userId])).id
}

/** Aiman creates the house and invites Ben and Chloe, who accept. */
export async function setupHousehold(db: DB, suffix = ''): Promise<Household> {
  const aiman = await createUser(db, `aiman${suffix}@example.com`, 'Aiman')
  const ben = await createUser(db, `ben${suffix}@example.com`, 'Ben')
  const chloe = await createUser(db, `chloe${suffix}@example.com`, 'Chloe')

  const householdId = await call<string>(db, aiman, 'create_household', { p_name: `Jalan Ampang House${suffix}` })
  for (const [user, email] of [
    [ben, `ben${suffix}@example.com`],
    [chloe, `chloe${suffix}@example.com`],
  ] as const) {
    await asSystem(db)
    const inv = await call<string>(db, aiman, 'create_invitation', { p_household: householdId, p_email: email })
    // create_invitation returns a composite row: (id, token, expires_at)
    const token = String(inv).replace(/^\(|\)$/g, '').split(',')[1]
    await call(db, user, 'accept_invitation', { p_token: token })
  }

  await asSystem(db)
  const billCategory = (await one<{ id: string }>(db, `select id from public.bill_categories where household_id = $1 and name = 'Electricity (TNB)'`, [householdId])).id
  const expenseCategory = (await one<{ id: string }>(db, `select id from public.expense_categories where household_id = $1 and name = 'Groceries'`, [householdId])).id

  return {
    householdId,
    users: { aiman, ben, chloe },
    members: {
      aiman: await memberId(db, householdId, aiman),
      ben: await memberId(db, householdId, ben),
      chloe: await memberId(db, householdId, chloe),
    },
    billCategory,
    expenseCategory,
  }
}
