/**
 * PostgREST refuses an embed like `profile:profiles(...)` when the base table
 * has more than one foreign key to that table (PGRST201) unless the query names
 * the key with `!fkey_name`. The SQL tests can't see this because they bypass
 * PostgREST, so check every embed in the app against the real schema.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { asSystem, createDatabase, type DB } from './harness'

let db: DB
const SRC = path.resolve(import.meta.dirname, '../../src')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f)
    return statSync(p).isDirectory() ? (f === '__tests__' ? [] : files(p)) : /\.(ts|tsx)$/.test(f) ? [p] : []
  })
}

interface Embed { file: string; base: string; target: string; hint: string | null }

/** `.from('base') ... .select('... alias:target!hint(...)')` within one query chain. */
function findEmbeds(): Embed[] {
  const out: Embed[] = []
  for (const file of files(SRC)) {
    const src = readFileSync(file, 'utf8')
    const re = /\.from\('([a-z_]+)'\)([\s\S]{0,200}?)\.select\('([^']*)'\)/g
    for (const m of src.matchAll(re)) {
      const [, base, , cols] = m
      for (const e of cols.matchAll(/(?:[a-z_]+:)?([a-z_]+)(?:!([a-z_]+))?\(/g)) {
        out.push({ file: path.relative(SRC, file), base, target: e[1], hint: e[2] ?? null })
      }
    }
  }
  return out
}

beforeAll(async () => {
  db = await createDatabase()
  await asSystem(db)
})

describe('PostgREST embeds', () => {
  it('finds the embeds the app uses', () => {
    expect(findEmbeds().length).toBeGreaterThan(0)
  })

  it('name the foreign key whenever the relationship is ambiguous', async () => {
    for (const e of findEmbeds()) {
      const fks = (await db.query<{ conname: string }>(
        `select conname from pg_constraint where contype = 'f' and conrelid = $1::regclass and confrelid = $2::regclass`,
        [`public.${e.base}`, `public.${e.target}`],
      )).rows.map((r) => r.conname)
      const where = `${e.file}: ${e.base} → ${e.target}`
      if (e.hint) expect(fks, `${where} names a foreign key that doesn't exist`).toContain(e.hint)
      else expect(fks.length, `${where} is ambiguous (${fks.join(', ')}); add !fkey_name`).toBeLessThanOrEqual(1)
    }
  })
})
