/**
 * send-push: delivers one HomeBase notification as Web Push to every device
 * the recipient has subscribed.
 *
 * Called only by the database (public.dispatch_push via pg_net) with
 * `Authorization: Bearer <PUSH_DISPATCH_SECRET>`; JWT verification is off for
 * this function because the caller is the database, not a user.
 *
 * Secrets (supabase secrets set …):
 *   PUSH_DISPATCH_SECRET  same value as the Vault secret push_dispatch_secret
 *   VAPID_PUBLIC_KEY      same as the app's VITE_VAPID_PUBLIC_KEY
 *   VAPID_PRIVATE_KEY     never leaves this function
 *   VAPID_SUBJECT         mailto: or https: contact for push services
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
 */
import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

const env = (k: string) => Deno.env.get(k) ?? ''

function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' })
  const secret = env('PUSH_DISPATCH_SECRET')
  const given = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!secret || !timingSafeEqual(given, secret)) return json(401, { error: 'unauthorized' })

  let id: string | undefined
  try {
    id = (await req.json())?.notification_id
  } catch {
    return json(400, { error: 'bad body' })
  }
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return json(400, { error: 'notification_id required' })

  webpush.setVapidDetails(env('VAPID_SUBJECT') || 'mailto:admin@example.com', env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'))
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })

  const { data: n, error } = await db.from('notifications').select('id, member_id, kind, title, body, link').eq('id', id).maybeSingle()
  if (error || !n) return json(404, { error: 'notification not found' })

  const [{ data: subs }, { count }] = await Promise.all([
    db.from('push_subscriptions').select('id, endpoint, p256dh, auth, failure_count').eq('member_id', n.member_id),
    db.from('notifications').select('id', { count: 'exact', head: true }).eq('member_id', n.member_id).is('read_at', null),
  ])
  const payload = JSON.stringify({ title: n.title, body: n.body ?? '', url: n.link ?? '/', tag: `${n.kind}:${n.id}`, unread: count ?? undefined })

  let sent = 0
  await Promise.all(
    (subs ?? []).map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60 * 60 * 24, urgency: 'normal' })
        sent++
        await db.from('push_subscriptions').update({ last_success_at: new Date().toISOString(), failure_count: 0 }).eq('id', s.id)
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode
        // 404/410: the browser dropped this subscription. Repeated failures: give up on it.
        if (status === 404 || status === 410 || s.failure_count >= 9) await db.from('push_subscriptions').delete().eq('id', s.id)
        else await db.from('push_subscriptions').update({ failure_count: s.failure_count + 1 }).eq('id', s.id)
      }
    }),
  )
  return json(200, { sent, devices: subs?.length ?? 0 })
})
