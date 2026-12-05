import { useNavigate } from 'react-router-dom'
import { Bell, CheckCheck, RefreshCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { DataTable, type Column } from '@/components/common/DataTable'
import { StatusBadge } from '@/components/common/display'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { rpc, useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { formatDateTime } from '@/lib/dates'
import { titleCase } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import type { NotificationRow } from '@/lib/types'

const TYPES = [
  { type: 'bill_due', label: 'Bills due soon', days: true },
  { type: 'bill_overdue', label: 'Bills overdue', days: false },
  { type: 'payment', label: 'Overdue occupant balances', days: false },
  { type: 'task_due', label: 'Tasks due', days: true },
  { type: 'maintenance', label: 'Urgent maintenance & visits', days: false },
  { type: 'document_expiry', label: 'Document expiry', days: false },
  { type: 'warranty_expiry', label: 'Warranty expiry', days: false },
  { type: 'event_reminder', label: 'Event reminders', days: false },
] as const

export default function NotificationsPage() {
  const { session } = useAuth()
  const { propertyId } = useProperty()
  const navigate = useNavigate()
  const uid = session?.user.id
  const list = useRows<NotificationRow>(['notifications', uid, 'all'], () => supabase.from('notifications').select('*').eq('profile_id', uid!).order('created_at', { ascending: false }).limit(500), Boolean(uid))
  const prefs = useRows<{ type: string; enabled: boolean; days_before: number }>(['notification_prefs', uid], () => supabase.from('notification_preferences').select('*').eq('profile_id', uid!), Boolean(uid))

  const markAll = useMut(async () => { const { error } = await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('profile_id', uid!).is('read_at', null); if (error) throw error }, { invalidate: [['notifications']], success: 'All marked as read' })
  const clearRead = useMut(async () => { const { error } = await supabase.from('notifications').delete().eq('profile_id', uid!).not('read_at', 'is', null); if (error) throw error }, { invalidate: [['notifications']], success: 'Read notifications cleared' })
  const refresh = useMut(() => rpc<number>('refresh_notifications', { p_property_id: propertyId }), { invalidate: [['notifications']], success: (n) => (n ? `${n} new notification${n === 1 ? '' : 's'}` : 'No new reminders') })
  const savePref = useMut(async (p: { type: string; enabled: boolean; days_before: number }) => {
    const { error } = await supabase.from('notification_preferences').upsert({ profile_id: uid, ...p, updated_at: new Date().toISOString() })
    if (error) throw error
  }, { invalidate: [['notification_prefs']] })

  const open = async (n: NotificationRow) => {
    if (!n.read_at) await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', n.id)
    if (n.link) navigate(n.link)
    else void list.refetch()
  }

  const columns: Column<NotificationRow>[] = [
    { key: 'title', header: 'Notification', primary: true, value: (n) => `${n.title} ${n.body ?? ''}`, cell: (n) => (
      <div className="flex items-start gap-2"><span className={`mt-1.5 size-2 shrink-0 rounded-full ${n.read_at ? 'bg-transparent' : 'bg-primary'}`} />
        <div><p className={n.read_at ? '' : 'font-medium'}>{n.title}</p>{n.body && <p className="text-xs text-muted-foreground">{n.body}</p>}</div></div>) },
    { key: 'type', header: 'Type', value: (n) => n.type, cell: (n) => <StatusBadge status={n.type} tone="teal" label={titleCase(n.type)} /> },
    { key: 'date', header: 'Received', value: (n) => n.created_at, cell: (n) => formatDateTime(n.created_at) },
  ]

  return (
    <div className="space-y-6">
      <PageHeader title="Notifications" description="In-app reminders for bills, payments, tasks, maintenance and documents."
        actions={<>
          <Button size="sm" variant="outline" disabled={refresh.isPending} onClick={() => refresh.mutate(undefined)}><RefreshCcw className={refresh.isPending ? 'animate-spin' : ''} /> Check now</Button>
          <Button size="sm" variant="outline" onClick={() => markAll.mutate(undefined)}><CheckCheck /> Mark all read</Button>
          <Button size="sm" variant="ghost" onClick={() => clearRead.mutate(undefined)}><Trash2 /> Clear read</Button>
        </>} />
      <DataTable data={list.data} isLoading={list.isLoading} error={list.error} columns={columns} rowKey={(n) => n.id} onRowClick={open} initialSort={{ key: 'date', dir: 'desc' }}
        filters={[
          { key: 'read', label: 'Status', value: (n) => (n.read_at ? 'read' : 'unread'), options: [{ value: 'unread', label: 'Unread' }, { value: 'read', label: 'Read' }] },
          { key: 'type', label: 'Type', value: (n) => n.type, options: TYPES.map((t) => ({ value: t.type, label: t.label })) },
        ]}
        empty={<EmptyState icon={Bell} title="No notifications" description="Reminders appear here as bills, tasks and documents come due." />} />
      <Section title="Preferences" description="Choose which reminders you receive.">
        <Card className="gap-0 divide-y p-0">
          {TYPES.map((t) => {
            const p = prefs.data?.find((x) => x.type === t.type)
            const enabled = p?.enabled ?? true
            const days = p?.days_before ?? (t.type === 'task_due' ? 1 : 3)
            return (
              <div key={t.type} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span className="text-sm">{t.label}</span>
                <div className="flex items-center gap-3">
                  {t.days && (
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">Days before
                      <Input className="h-8 w-16" inputMode="numeric" defaultValue={days} disabled={!enabled}
                        onBlur={(e) => { const v = Number(e.target.value); if (Number.isInteger(v) && v >= 0 && v <= 60 && v !== days) savePref.mutate({ type: t.type, enabled, days_before: v }) }} />
                    </label>
                  )}
                  <Switch checked={enabled} onCheckedChange={(c) => savePref.mutate({ type: t.type, enabled: c, days_before: days })} aria-label={t.label} />
                </div>
              </div>
            )
          })}
        </Card>
      </Section>
    </div>
  )
}
