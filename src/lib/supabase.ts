import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Only the public anon key and URL are used in the browser. Every query is
 * constrained by Row Level Security; privileged operations run in
 * SECURITY DEFINER database functions or the invite-admin Edge Function.
 * The service-role key must never be exposed via VITE_* variables.
 */
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const isSupabaseConfigured = Boolean(url && anonKey)

export const supabase: SupabaseClient = createClient(url ?? 'http://localhost:54321', anonKey ?? 'missing-anon-key', {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'pkce',
  },
})

export const DOCUMENTS_BUCKET = 'documents'

/** Throw on Supabase errors so React Query surfaces them consistently. */
export function unwrap<T>(res: { data: unknown; error: { message: string; code?: string; details?: string; hint?: string } | null }): T {
  if (res.error) throw res.error
  return res.data as T
}
