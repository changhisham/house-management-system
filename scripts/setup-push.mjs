#!/usr/bin/env node
/**
 * One-time Web Push setup for the linked Supabase project:
 *   1. generates a VAPID key pair and a random dispatch secret
 *   2. sets the send-push Edge Function secrets   (the CLI asks you to confirm)
 *   3. stores the function URL + secret in Vault  (the CLI asks you to confirm)
 *   4. writes the PUBLIC key to .env.local as VITE_VAPID_PUBLIC_KEY
 *
 * No secret is ever printed. Temporary files are deleted even on failure.
 * Usage: node scripts/setup-push.mjs [contact]   e.g. mailto:you@example.com
 * Re-running rotates the keys: every device has to turn push on again.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const shell = process.platform === 'win32'
const contact = process.argv[2] ?? 'mailto:push@example.com'
if (!/^(mailto:|https:\/\/)/.test(contact)) throw new Error('The contact must start with mailto: or https://')

const ref = readFileSync(path.join(root, 'supabase/.temp/project-ref'), 'utf8').trim()
const keys = JSON.parse(execFileSync('npx', ['--yes', 'web-push', 'generate-vapid-keys', '--json'], { cwd: root, shell, encoding: 'utf8' }))
const dispatch = randomBytes(48).toString('base64url')
const fnUrl = `https://${ref}.supabase.co/functions/v1/send-push`

const dir = mkdtempSync(path.join(tmpdir(), 'homebase-push-'))
const envFile = path.join(dir, 'secrets.env')
const sqlFile = path.join(dir, 'vault.sql')
try {
  writeFileSync(envFile, `VAPID_PUBLIC_KEY=${keys.publicKey}\nVAPID_PRIVATE_KEY=${keys.privateKey}\nVAPID_SUBJECT=${contact}\nPUSH_DISPATCH_SECRET=${dispatch}\n`, { mode: 0o600 })
  console.log(`\nSetting Edge Function secrets on ${ref}…`)
  execFileSync('npx', ['supabase', 'secrets', 'set', '--env-file', envFile], { cwd: root, shell, stdio: 'inherit' })

  writeFileSync(sqlFile, `delete from vault.secrets where name in ('push_dispatch_url', 'push_dispatch_secret');
select vault.create_secret('${fnUrl}', 'push_dispatch_url', 'HomeBase send-push function URL');
select vault.create_secret('${dispatch}', 'push_dispatch_secret', 'Shared secret for send-push');
`, { mode: 0o600 })
  console.log('\nStoring the function URL and secret in Vault…')
  // No -o json: the CLI only asks for confirmation in its normal output mode.
  // The output is just the new Vault ids, never the secret values.
  execFileSync('npx', ['supabase', 'db', 'query', '--remote', '--file', sqlFile], { cwd: root, shell, stdio: 'inherit' })
} finally {
  rmSync(dir, { recursive: true, force: true })
}

const envLocal = path.join(root, '.env.local')
let env = existsSync(envLocal) ? readFileSync(envLocal, 'utf8') : ''
env = /^VITE_VAPID_PUBLIC_KEY=.*$/m.test(env)
  ? env.replace(/^VITE_VAPID_PUBLIC_KEY=.*$/m, `VITE_VAPID_PUBLIC_KEY=${keys.publicKey}`)
  : `${env.trimEnd()}\n\n# Web Push public key (the private key is only an Edge Function secret)\nVITE_VAPID_PUBLIC_KEY=${keys.publicKey}\n`
writeFileSync(envLocal, env)

console.log(`\nDone. Public VAPID key (safe to share, also add it to Vercel as VITE_VAPID_PUBLIC_KEY):\n${keys.publicKey}`)
