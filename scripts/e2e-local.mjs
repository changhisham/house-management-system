#!/usr/bin/env node
/**
 * Run the end-to-end tests against a throwaway local Supabase:
 * start it (Docker), reset it to the migrations, load the demo seed,
 * then run Playwright with that stack's URL and anon key.
 * Used locally (`npm run e2e:local`) and by CI (.github/workflows/ci.yml).
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const shell = process.platform === 'win32'
// CI installs the CLI directly; locally we go through npx.
const supabase = process.env.SUPABASE_CLI ? [process.env.SUPABASE_CLI] : ['npx', 'supabase']
const sb = (args, opts = {}) => execFileSync(supabase[0], [...supabase.slice(1), ...args], { cwd: root, stdio: 'inherit', shell, ...opts })

try {
  execFileSync('docker', ['info', '--format', '{{.ServerVersion}}'], { stdio: 'pipe' })
} catch {
  console.error('Docker isn’t running. Start Docker Desktop (it needs hardware virtualisation enabled), then try again.')
  process.exit(1)
}

// The tests need the database, auth, the REST API, storage and realtime; skip the rest to start faster.
sb(['start', '-x', 'studio,imgproxy,mailpit,edge-runtime,logflare,vector,supavisor,postgres-meta'])
if (!process.env.CI) sb(['db', 'reset', '--local', '--no-seed', '--yes'])

const status = execFileSync(supabase[0], [...supabase.slice(1), 'status', '-o', 'env'], { cwd: root, encoding: 'utf8', shell })
const env = Object.fromEntries(status.split(/\r?\n/).map((l) => l.match(/^([A-Z_]+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m[1], m[2]]))
const apiUrl = env.API_URL
const anonKey = env.ANON_KEY ?? env.PUBLISHABLE_KEY
if (!apiUrl || !anonKey) throw new Error('Could not read API_URL / ANON_KEY from `supabase status`.')

const projectId = readFileSync(path.join(root, 'supabase/config.toml'), 'utf8').match(/^project_id\s*=\s*"([^"]+)"/m)?.[1] ?? 'homebase'
const container = `supabase_db_${projectId}`
for (const seed of ['supabase/seeds/demo_users.sql', 'supabase/seeds/demo_data.sql']) {
  console.log(`Seeding ${seed}…`)
  execFileSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: readFileSync(path.join(root, seed)),
    stdio: ['pipe', 'inherit', 'inherit'],
  })
}

const result = spawnSync('npx', ['playwright', 'test', ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  shell,
  env: { ...process.env, E2E_SUPABASE_URL: apiUrl, E2E_SUPABASE_ANON_KEY: anonKey },
})
process.exit(result.status ?? 1)
