/**
 * Two-step login with an authenticator app (TOTP), via Supabase Auth.
 * Optional per person; the database enforces it once someone turns it on
 * (see migration 20261211000001_mfa_enforcement.sql).
 */
import { supabase } from './supabase'

export interface TotpFactor {
  id: string
  friendly_name?: string
  status: 'verified' | 'unverified'
  created_at: string
}

export async function listTotpFactors(): Promise<TotpFactor[]> {
  const { data, error } = await supabase.auth.mfa.listFactors()
  if (error) throw error
  return (data?.all ?? []).filter((f) => f.factor_type === 'totp') as TotpFactor[]
}

/** Start setup: returns a QR code (SVG data URL) and the secret for manual entry. */
export async function startTotpSetup(label: string) {
  // Clear any half-finished setup first, so a retry doesn't hit "factor already exists".
  for (const f of await listTotpFactors()) if (f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id })
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `${label} · ${new Date().toISOString().slice(0, 10)}` })
  if (error) throw error
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret }
}

/** Confirm a 6-digit code: finishes setup, or completes sign-in. */
export async function verifyTotp(factorId: string, code: string) {
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s+/g, '') })
  if (error) throw error
}

export async function removeTotp(factorId: string) {
  const { error } = await supabase.auth.mfa.unenroll({ factorId })
  if (error) throw error
  // Drop back to a password-level session so stale aal2 claims don't linger.
  await supabase.auth.refreshSession()
}

export const isSixDigits = (code: string) => /^\d{6}$/.test(code.replace(/\s+/g, ''))
