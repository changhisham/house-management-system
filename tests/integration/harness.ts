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
  -- Claims of the current login token (e.g. {"aal": "aal2"} after a two-step code).
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
  $$;
  create table auth.mfa_factors (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    factor_type text not null default 'totp',
    status text not null default 'unverified'
  );
  grant usage on schema auth to authenticated, anon;
  grant execute on function auth.uid(), auth.jwt() to authenticated, anon;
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
  -- Mirror Supabase's default privileges so the security audit sees what production sees.
  alter default privileges in schema public grant all on tables to anon, authenticated;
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

/** Create an auth user (the profile is created by the on_auth_user_created trigger). */
export async function createUser(db: DB, email: string, fullName: string) {
  await asSystem(db)
  const { id } = await one<{ id: string }>(
    db,
    `insert into auth.users (email, raw_user_meta_data) values ($1, jsonb_build_object('full_name', $2::text)) returning id`,
    [email, fullName],
  )
  return id
}

/**
 * Call a function as a user. Arguments are passed by name so tests read
 * like the PostgREST calls the app makes: call(db, uid, 'fn', { p_x: 1 }).
 */
export async function call<T = unknown>(db: DB, userId: string, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  await asUser(db, userId)
  const names = Object.keys(args)
  const sqlArgs = names.map((n, i) => `${n} => $${i + 1}`).join(', ')
  const values = names.map((n) => {
    const v = args[n]
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : Array.isArray(v) && v.length && typeof v[0] === 'object' ? JSON.stringify(v) : v
  })
  const res = await db.query<{ r: T }>(`select public.${fn}(${sqlArgs}) as r`, values)
  return res.rows[0]?.r as T
}

/** Query as a user (RLS applies). */
export async function rows<T = Record<string, unknown>>(db: DB, userId: string, sql: string, params: unknown[] = []): Promise<T[]> {
  await asUser(db, userId)
  return (await db.query<T>(sql, params)).rows
}

/** Expect a promise to reject with a message matching the pattern. */
export async function rejects(p: Promise<unknown>, pattern: RegExp) {
  let error: unknown
  try {
    await p
  } catch (err) {
    error = err
  }
  if (!error) throw new Error(`Expected rejection matching ${pattern}`)
  const msg = (error as Error).message
  if (!pattern.test(msg)) throw new Error(`Expected error matching ${pattern} but got: ${msg}`)
}
