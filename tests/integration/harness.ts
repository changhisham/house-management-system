/**
 * Integration-test harness: boots an in-process PostgreSQL (PGlite),
 * stubs the small parts of Supabase's `auth` and `storage` schemas the
 * migrations depend on, then applies every migration in order.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../supabase/migrations')

const SUPABASE_STUBS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text not null,
    raw_user_meta_data jsonb not null default '{}'::jsonb
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to authenticated, anon;
  grant execute on function auth.uid() to authenticated, anon;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean,
    file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(),
    bucket_id text, name text, owner uuid);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
  $$;
  grant usage on schema public, storage to authenticated;
`

export type DB = PGlite

export async function createDatabase(): Promise<DB> {
  const db = new PGlite()
  await db.exec(SUPABASE_STUBS)
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()
  for (const file of files) {
    const sql = readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
    try {
      await db.exec(sql)
    } catch (err) {
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`)
    }
  }
  return db
}

/** Run as the superuser (bypasses RLS) with no JWT. */
export async function asSystem(db: DB) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`)
}

/** Run as an authenticated Supabase user: RLS and grants apply. */
export async function asUser(db: DB, userId: string) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${userId}', false); set role authenticated;`)
}

export async function one<T = Record<string, unknown>>(db: DB, sql: string, params: unknown[] = []): Promise<T> {
  const res = await db.query<T>(sql, params)
  if (res.rows.length !== 1) throw new Error(`Expected 1 row, got ${res.rows.length}: ${sql}`)
  return res.rows[0]
}

export async function createAdmin(db: DB, email: string, roleKey: string, propertyId: string | null = null) {
  await asSystem(db)
  const { id } = await one<{ id: string }>(db, `insert into auth.users (email) values ($1) returning id`, [email])
  await db.query(`select set_config('homebase.system_op','on',false)`)
  await db.query(`update public.profiles set status = 'active' where id = $1`, [id])
  await db.query(
    `insert into public.role_assignments (profile_id, role_id, property_id)
     select $1, id, $2 from public.roles where key = $3`,
    [id, propertyId, roleKey],
  )
  await db.query(`select set_config('homebase.system_op','',false)`)
  return id
}
