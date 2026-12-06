/**
 * Schema-wide security audit. These rules hold for every table, view and
 * function, so a future migration can't quietly break them.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { asSystem, createDatabase, type DB } from './harness'

let db: DB

beforeAll(async () => {
  db = await createDatabase()
  await asSystem(db)
})

const q = async <T>(sql: string) => (await db.query<T>(sql)).rows

describe('security audit', () => {
  it('every table has row-level security on', async () => {
    const off = await q<{ t: string }>(`select c.relname t from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`)
    expect(off.map((r) => r.t)).toEqual([])
  })

  it('every view runs with the caller’s permissions (security_invoker)', async () => {
    const bad = await q<{ v: string }>(`select c.relname v from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'v' and not coalesce('security_invoker=true' = any (c.reloptions), false)`)
    expect(bad.map((r) => r.v)).toEqual([])
  })

  it('signed-out visitors can read or write nothing', async () => {
    const grants = await q<{ t: string; p: string }>(`select table_name t, privilege_type p from information_schema.role_table_grants
      where table_schema = 'public' and grantee in ('anon', 'PUBLIC')`)
    expect(grants).toEqual([])
    const cols = await q<{ t: string }>(`select distinct table_name t from information_schema.column_privileges where table_schema = 'public' and grantee in ('anon', 'PUBLIC')`)
    expect(cols).toEqual([])
  })

  it('signed-out visitors can call only the invitation preview', async () => {
    const fns = await q<{ f: string }>(`select p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') order by 1`)
    expect(fns.map((r) => r.f)).toEqual(['invitation_preview'])
  })

  it('every SECURITY DEFINER function pins its search_path', async () => {
    const bad = await q<{ f: string }>(`select p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`)
    expect(bad.map((r) => r.f)).toEqual([])
  })

  it('internal helpers (triggers, notify, turn generation, push) are not callable by users', async () => {
    const internal = ['notify', 'dispatch_push', 'generate_rotation_turns', 'actor_member', 'everyone', 'log_activity', 'create_obligation',
      'reverse_obligation', 'allocate_transfer', 'insert_transfer', 'lock_pair', 'seed_household_defaults', 'on_member_left', 'guard_financial_row', 'mfa_satisfied', 'require_mfa', 'sync_household_at', 'run_recurring_bill', 'validate_recurring']
    const callable = await q<{ f: string }>(`select distinct p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = any (array['${internal.join("','")}']) and has_function_privilege('authenticated', p.oid, 'execute')`)
    expect(callable.map((r) => r.f)).toEqual([])
  })

  it('users write directly only to the few non-financial tables meant for it', async () => {
    const writable = await q<{ t: string }>(`select distinct table_name t from information_schema.column_privileges
      where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT', 'UPDATE', 'DELETE')
      union select distinct table_name from information_schema.role_table_grants
      where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT', 'UPDATE', 'DELETE') order by 1`)
    expect(writable.map((r) => r.t)).toEqual(['bill_categories', 'documents', 'expense_categories', 'household_settings', 'households', 'profiles'])
    // ...and each of those has a write policy limiting it to the household.
    const policies = await q<{ t: string }>(`select distinct tablename t from pg_policies where schemaname = 'public' and cmd in ('INSERT', 'UPDATE', 'ALL') order by 1`)
    expect(policies.map((r) => r.t)).toEqual(['bill_categories', 'documents', 'expense_categories', 'household_settings', 'households', 'profiles'])
  })

  it('the invitation token hash and push keys are never readable', async () => {
    const hidden = await q<{ c: string }>(`select table_name || '.' || column_name c from information_schema.column_privileges
      where table_schema = 'public' and grantee = 'authenticated' and privilege_type = 'SELECT'
        and ((table_name = 'household_invitations' and column_name = 'token_hash') or (table_name = 'push_subscriptions' and column_name in ('p256dh', 'auth')))`)
    expect(hidden).toEqual([])
  })
})
