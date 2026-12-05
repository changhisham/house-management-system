// Supabase Edge Function: invite-admin
// Invites a new administrator by email and assigns their role.
// The service-role key never leaves the server. The caller must be an
// active administrator with the global `admins.manage` permission; only
// Owners may grant the Owner role. Role assignment is written with the
// caller's own JWT so the audit log records the real actor.
//
// Deploy:  supabase functions deploy invite-admin
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (provided by Supabase),
//          SITE_URL (e.g. https://homebase.example.com)
import { createClient } from 'npm:@supabase/supabase-js@2.49.4'

const ROLE_KEYS = ['owner', 'administrator', 'finance_admin', 'maintenance_admin', 'viewer'] as const
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

const SITE_URL = Deno.env.get('SITE_URL') ?? ''
const corsHeaders = {
  'Access-Control-Allow-Origin': SITE_URL || '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) return json({ error: 'Not authenticated' }, 401)

  const url = Deno.env.get('SUPABASE_URL')!
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

  const asCaller = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } })
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  const { data: userData, error: userErr } = await asCaller.auth.getUser()
  if (userErr || !userData.user) return json({ error: 'Not authenticated' }, 401)

  const { data: allowed, error: permErr } = await asCaller.rpc('has_global_permission', { p_permission: 'admins.manage' })
  if (permErr || !allowed) return json({ error: 'You do not have permission to invite administrators.' }, 403)

  let body: { email?: string; full_name?: string; role_key?: string; property_id?: string | null }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Invalid JSON body' }, 400)
  }
  const email = (body.email ?? '').trim().toLowerCase()
  const fullName = (body.full_name ?? '').trim().slice(0, 120)
  const roleKey = body.role_key as (typeof ROLE_KEYS)[number]
  const propertyId = body.property_id || null

  if (!EMAIL_RE.test(email)) return json({ error: 'Enter a valid email address.' }, 400)
  if (!ROLE_KEYS.includes(roleKey)) return json({ error: 'Invalid role.' }, 400)
  if (propertyId && !UUID_RE.test(propertyId)) return json({ error: 'Invalid property.' }, 400)

  if (roleKey === 'owner') {
    const { data: mine } = await asCaller
      .from('role_assignments')
      .select('roles!inner(key)')
      .eq('profile_id', userData.user.id)
      .eq('roles.key', 'owner')
    if (!mine?.length) return json({ error: 'Only an Owner can invite another Owner.' }, 403)
  }

  // Invite (or locate an existing account)
  let profileId: string | null = null
  const { data: existing } = await admin.from('profiles').select('id').eq('email', email).maybeSingle()
  if (existing) {
    profileId = existing.id
  } else {
    const { data: invited, error: inviteErr } = await admin.auth.admin.inviteUserByEmail(email, {
      data: { full_name: fullName || null },
      redirectTo: SITE_URL ? `${SITE_URL}/auth/accept-invite` : undefined,
    })
    if (inviteErr || !invited.user) {
      console.error('invite failed', inviteErr)
      return json({ error: 'Could not send the invitation. Check the email address and try again.' }, 400)
    }
    profileId = invited.user.id
  }

  const { data: role } = await asCaller.from('roles').select('id').eq('key', roleKey).single()
  if (!role) return json({ error: 'Role not found.' }, 400)

  const { error: assignErr } = await asCaller
    .from('role_assignments')
    .upsert(
      { profile_id: profileId, role_id: role.id, property_id: propertyId },
      { onConflict: 'profile_id,role_id,property_id', ignoreDuplicates: true },
    )
  if (assignErr) {
    console.error('assign failed', assignErr)
    return json({ error: 'Invitation sent, but the role could not be assigned. Assign it from Administrators.' }, 500)
  }

  return json({ profile_id: profileId, invited: !existing })
})
