/** Human-readable household activity, built from the audit log. */
import { Link } from 'react-router-dom'
import { HandCoins as HandCoinsIcon, Activity, ArrowLeftRight, Ban, CalendarDays, CheckCircle2, ClipboardCheck, DoorOpen, FileText, Home, Megaphone, MessageSquare, MessagesSquare, Pause, Pin, Play, Receipt, Repeat, Package, Scale, Settings, ShoppingBag, SkipForward, Tag, Trash2, Users, Wrench } from 'lucide-react'
import { DataTable, type Column } from '@/components/common/DataTable'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, LoadingState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useRows } from '@/hooks/useData'
import { formatDate, formatDateTime, formatRelative, toISODate } from '@/lib/dates'
import { formatMoney, toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { ActivityLog } from '@/lib/types'
import { cn } from '@/lib/utils'

const FEED_TYPES = ['bills', 'shared_expenses', 'rent_periods', 'rent_payments', 'money_transfers', 'financial_adjustments', 'household_members', 'household_invitations', 'households', 'documents', 'bill_categories', 'expense_categories', 'household_settings', 'chores', 'chore_rotations', 'house_events', 'comments', 'announcements', 'remarks', 'maintenance_issues', 'inventory_items', 'move_in_payments']

export function useActivity(limit = 200) {
  const { householdId } = useHousehold()
  return useRows<ActivityLog>(['activity', householdId, limit], () =>
    supabase.from('activity_logs').select('*').eq('household_id', householdId).in('entity_type', FEED_TYPES).order('created_at', { ascending: false }).limit(limit),
    Boolean(householdId),
  )
}

type Described = { icon: typeof Activity; text: string; to?: string; tone?: string; actor?: string } | null

function rm(v: unknown) {
  return v === null || v === undefined ? '' : formatMoney(toCents(v as string))
}

export function useDescribe() {
  const { memberName, allMembers } = useHousehold()
  const byUser = (id: string | null) => {
    const m = allMembers.find((x) => x.user_id === id)
    return m ? memberName(m.id) : 'Someone'
  }
  return (l: ActivityLog): Described => {
    const a = (l.after ?? l.before ?? {}) as Record<string, unknown>
    const actor = byUser(l.actor_id)
    const voided = l.action === 'void'
    switch (l.entity_type) {
      case 'bills':
        if (l.action === 'insert') return { actor, icon: Receipt, text: `added bill “${a.title}” (${rm(a.amount)})`, to: `/bills/${l.entity_id}` }
        if (l.action === 'status:paid') return { actor, icon: Receipt, text: `marked “${a.title}” paid by ${memberName(a.paid_by_member_id as string)}`, to: `/bills/${l.entity_id}`, tone: 'text-success' }
        if (voided || l.action === 'status:void') return { actor, icon: Ban, text: `voided bill “${a.title}”`, to: `/bills/${l.entity_id}`, tone: 'text-muted-foreground' }
        return { actor, icon: Receipt, text: `updated bill “${a.title}”`, to: `/bills/${l.entity_id}` }
      case 'shared_expenses':
        if (l.action === 'insert') return { actor, icon: ShoppingBag, text: `added “${a.description}” (${rm(a.amount)}, paid by ${memberName(a.paid_by_member_id as string)})`, to: `/expenses/${l.entity_id}` }
        if (voided || l.action === 'status:void') return { actor, icon: Ban, text: `voided expense “${a.description}”`, to: `/expenses/${l.entity_id}`, tone: 'text-muted-foreground' }
        return { actor, icon: ShoppingBag, text: `updated expense “${a.description}”`, to: `/expenses/${l.entity_id}` }
      case 'rent_periods':
        if (l.action === 'insert') return { actor, icon: Home, text: `set up rent for ${String(a.period_month).slice(0, 7)} (${rm(a.total_rent)})`, to: `/rent/${l.entity_id}` }
        if (voided) return { actor, icon: Ban, text: `voided rent for ${String(a.period_month).slice(0, 7)}`, to: `/rent/${l.entity_id}`, tone: 'text-muted-foreground' }
        return null
      case 'rent_payments':
        if (l.action === 'insert') return { actor, icon: Home, text: `recorded ${rm(a.amount)} paid to the landlord by ${memberName(a.paid_by_member_id as string)}`, to: `/rent/${a.rent_period_id}`, tone: 'text-success' }
        if (voided) return { actor, icon: Ban, text: `voided a ${rm(a.amount)} landlord payment`, to: `/rent/${a.rent_period_id}`, tone: 'text-muted-foreground' }
        return null
      case 'money_transfers':
        if (a.method === 'offset') return null // net-offs are bookkeeping, not real money movement
        if (l.action === 'insert') return { actor, icon: ArrowLeftRight, text: `recorded ${memberName(a.from_member_id as string)} paying ${memberName(a.to_member_id as string)} ${rm(a.amount)}`, to: '/balances', tone: 'text-success' }
        if (voided) return { actor, icon: Ban, text: `reversed a ${rm(a.amount)} repayment`, to: '/balances', tone: 'text-muted-foreground' }
        return null
      case 'financial_adjustments':
        if (l.action === 'insert') return { actor, icon: Scale, text: `adjusted: ${memberName(a.debtor_member_id as string)} owes ${memberName(a.creditor_member_id as string)} ${rm(a.amount)} (“${a.reason}”)`, to: '/balances' }
        if (voided) return { actor, icon: Ban, text: `reversed an adjustment of ${rm(a.amount)}`, to: '/balances', tone: 'text-muted-foreground' }
        return null
      case 'household_members':
        if (l.action === 'insert') return { actor: '', icon: Users, text: `${byUser(a.user_id as string)} joined the house`, to: '/members' }
        if (l.action === 'status:left') return { actor: '', icon: Users, text: `${byUser(a.user_id as string)} left the house`, to: '/members', tone: 'text-muted-foreground' }
        if (l.before && (l.before as Record<string, unknown>).role !== a.role && a.role === 'owner') return { actor: '', icon: Users, text: `${byUser(a.user_id as string)} is now the house owner`, to: '/members' }
        return null
      case 'household_invitations':
        if (l.action === 'insert') return { actor, icon: Users, text: `invited ${a.email}`, to: '/members' }
        return null
      case 'households':
        if (l.action === 'insert') return { actor, icon: Home, text: `created the house “${a.name}”` }
        return { actor, icon: Settings, text: 'updated house details', to: '/settings?tab=household' }
      case 'household_settings':
        return { actor, icon: Settings, text: 'changed money settings', to: '/settings?tab=money' }
      case 'documents':
        if (l.action === 'insert') return { actor, icon: FileText, text: `attached “${a.title}”` }
        if (a.deleted_at) return { actor, icon: FileText, text: `removed file “${a.title}”`, tone: 'text-muted-foreground' }
        return null
      case 'bill_categories':
      case 'expense_categories':
        if (l.action === 'insert') return { actor, icon: Tag, text: `added category “${a.name}”`, to: '/settings?tab=categories' }
        return null
      case 'chores': {
        const to = `/chores/${l.entity_id}`
        const b = (l.before ?? {}) as Record<string, unknown>
        if (l.action === 'insert') return a.rotation_id ? null : { actor, icon: ClipboardCheck, text: `added chore “${a.title}”${a.assigned_member_id ? ` for ${memberName(a.assigned_member_id as string)}` : ''}`, to }
        if (l.action === 'delete') return { actor, icon: Trash2, text: `deleted chore “${b.title}”`, tone: 'text-muted-foreground' }
        if (l.action === 'status:done') return { actor: '', icon: CheckCircle2, text: `${memberName(a.completed_by_member_id as string)} finished “${a.title}”`, to, tone: 'text-success' }
        if (l.action === 'status:skipped') return { actor, icon: SkipForward, text: `skipped “${a.title}”${a.status_note ? `: ${a.status_note}` : ''}`, to, tone: 'text-muted-foreground' }
        if (l.action === 'status:cancelled') return { actor, icon: Ban, text: `cancelled “${a.title}”`, to, tone: 'text-muted-foreground' }
        if (l.action === 'status:todo' && b.status !== 'in_progress') return { actor, icon: ClipboardCheck, text: `reopened “${a.title}”`, to }
        if (l.action === 'update' && b.assigned_member_id !== a.assigned_member_id && b.assigned_member_id !== undefined)
          return { actor, icon: Users, text: a.assigned_member_id ? `gave “${a.title}” to ${memberName(a.assigned_member_id as string)}` : `unassigned “${a.title}”`, to }
        return null
      }
      case 'chore_rotations': {
        const b = (l.before ?? {}) as Record<string, unknown>
        const to = '/chores?tab=rotations'
        if (l.action === 'insert') return { actor, icon: Repeat, text: `set up the rotation “${a.title}”`, to }
        if (l.action === 'delete') return { actor, icon: Trash2, text: `deleted the rotation “${b.title}”`, tone: 'text-muted-foreground' }
        if (b.is_active !== a.is_active) return { actor, icon: a.is_active ? Play : Pause, text: `${a.is_active ? 'resumed' : 'paused'} the rotation “${a.title}”`, to }
        if (b.title !== a.title || JSON.stringify(b.member_order) !== JSON.stringify(a.member_order) || b.frequency !== a.frequency || b.interval_count !== a.interval_count || b.anchor_date !== a.anchor_date)
          return l.actor_id ? { actor, icon: Repeat, text: `changed the rotation “${a.title}”`, to } : null
        return null
      }
      case 'house_events': {
        const b = (l.before ?? {}) as Record<string, unknown>
        if (l.action === 'insert') return { actor, icon: CalendarDays, text: `added “${a.title}” to the calendar`, to: `/calendar/events/${l.entity_id}` }
        if (l.action === 'delete') return { actor, icon: Trash2, text: `removed “${b.title}” from the calendar`, tone: 'text-muted-foreground' }
        return { actor, icon: CalendarDays, text: `updated “${a.title}”`, to: `/calendar/events/${l.entity_id}` }
      }
      case 'comments': {
        if (l.action !== 'insert') return null
        const where: Record<string, [string, string]> = {
          chore: ['a chore', `/chores/${a.target_id}`], house_event: ['an event', `/calendar/events/${a.target_id}`],
          announcement: ['a notice', `/notices/${a.target_id}`], remark: ['a remark', `/remarks/${a.target_id}`], maintenance: ['a repair', `/maintenance/${a.target_id}`],
        }
        const [label, to] = where[a.target_type as string] ?? ['something', '/']
        return { actor, icon: MessageSquare, text: `commented on ${label}: “${String(a.body).slice(0, 80)}${String(a.body).length > 80 ? '…' : ''}”`, to }
      }
      case 'announcements': {
        const b = (l.before ?? {}) as Record<string, unknown>
        const to = `/notices/${l.entity_id}`
        if (l.action === 'insert') return { actor, icon: Megaphone, text: `posted ${a.is_important ? 'an important notice' : 'a notice'}: “${a.title}”`, to }
        if (l.action === 'delete') return { actor, icon: Trash2, text: `removed the notice “${b.title}”`, tone: 'text-muted-foreground' }
        if (Boolean(b.pinned_at) !== Boolean(a.pinned_at)) return { actor, icon: Pin, text: `${a.pinned_at ? 'pinned' : 'unpinned'} “${a.title}”`, to }
        if (b.edited_at !== a.edited_at) return { actor, icon: Megaphone, text: `edited the notice “${a.title}”`, to }
        return null
      }
      case 'remarks': {
        const b = (l.before ?? {}) as Record<string, unknown>
        const to = `/remarks/${l.entity_id}`
        if (l.action === 'insert') return { actor, icon: MessagesSquare, text: `raised a ${a.kind}: “${a.title}”`, to }
        if (l.action === 'delete') return { actor, icon: Trash2, text: `deleted the remark “${b.title}”`, tone: 'text-muted-foreground' }
        if (a.converted_to_type && !b.converted_to_type) return { actor, icon: a.converted_to_type === 'chore' ? ClipboardCheck : Wrench, text: `turned “${a.title}” into a ${a.converted_to_type === 'chore' ? 'chore' : 'repair'}`, to, tone: 'text-success' }
        if (l.action === 'status:resolved') return { actor, icon: CheckCircle2, text: `resolved “${a.title}”: ${a.resolution}`, to, tone: 'text-success' }
        if (l.action === 'status:dismissed') return { actor, icon: Ban, text: `dismissed “${a.title}”`, to, tone: 'text-muted-foreground' }
        if (l.action === 'status:open') return { actor, icon: MessagesSquare, text: `reopened “${a.title}”`, to }
        return null
      }
      case 'move_in_payments': {
        const b = (l.before ?? {}) as Record<string, unknown>
        const to = '/movein'
        const name = (r: Record<string, unknown>) => String(r.title || String(r.kind ?? 'payment').replace(/_/g, ' '))
        if (l.action === 'insert') return { actor, icon: DoorOpen, text: `recorded a move-in payment: ${name(a)} (RM ${Number(a.amount).toFixed(2)})`, to }
        if (l.action === 'delete') return { actor, icon: Trash2, text: `deleted the move-in payment “${name(b)}”`, tone: 'text-muted-foreground' }
        if (!b.refunded_on && a.refunded_on) return { actor, icon: DoorOpen, text: `got the ${name(a)} back (RM ${Number(a.amount).toFixed(2)})`, to, tone: 'text-success' }
        return null
      }
      case 'inventory_items': {
        const b = (l.before ?? {}) as Record<string, unknown>
        const to = `/inventory/${l.entity_id}`
        if (l.action === 'insert') return { actor, icon: Package, text: `added “${a.name}” to the inventory`, to }
        if (l.action === 'delete') return { actor, icon: Trash2, text: `deleted “${b.name}” from the inventory`, tone: 'text-muted-foreground' }
        if (l.action === 'status:disposed') return { actor, icon: Package, text: `marked “${a.name}” as gone${a.disposal_note ? `: ${a.disposal_note}` : ''}`, to, tone: 'text-muted-foreground' }
        if (l.action === 'status:in_use') return { actor, icon: Package, text: `put “${a.name}” back in the inventory`, to }
        if (b.condition !== a.condition) return { actor, icon: Package, text: `marked “${a.name}” as ${a.condition}`, to }
        return null
      }
      case 'maintenance_issues': {
        const b = (l.before ?? {}) as Record<string, unknown>
        const to = `/maintenance/${l.entity_id}`
        if (l.action === 'insert') return { actor, icon: Wrench, text: `reported a repair: “${a.title}”`, to }
        if (l.action === 'delete') return { actor, icon: Trash2, text: `deleted the repair “${b.title}”`, tone: 'text-muted-foreground' }
        if (l.action === 'status:resolved') return { actor, icon: CheckCircle2, text: `marked “${a.title}” fixed${a.actual_cost !== null ? ` (${rm(a.actual_cost)})` : ''}`, to, tone: 'text-success' }
        if (l.action === 'status:cancelled') return { actor, icon: Ban, text: `cancelled the repair “${a.title}”`, to, tone: 'text-muted-foreground' }
        if (l.action === 'status:scheduled') return { actor, icon: CalendarDays, text: `booked a visit for “${a.title}”`, to }
        if (l.action.startsWith('status:')) return { actor, icon: Wrench, text: `updated “${a.title}”: ${String(l.action.slice(7)).replace('_', ' ')}${a.status_note ? `: ${a.status_note}` : ''}`, to }
        if (a.expense_id && a.expense_id !== b.expense_id) return { actor, icon: HandCoinsIcon, text: `shared the repair cost for “${a.title}” (${rm(a.actual_cost)})`, to }
        return null
      }
      default:
        return null
    }
  }
}

export function ActivityList({ logs, isLoading, compact }: { logs: ActivityLog[] | undefined; isLoading: boolean; compact?: boolean }) {
  const describe = useDescribe()
  if (isLoading) return <LoadingState rows={compact ? 4 : 8} />
  const items = (logs ?? []).map((l) => ({ l, d: describe(l) })).filter((x) => x.d)
  if (!items.length) return <EmptyState icon={Activity} title="No activity yet" description="Bills, expenses, rent, repayments, chores and events will show up here." className="py-8" />
  return (
    <ol className="-mx-3">
      {items.slice(0, compact ? 6 : undefined).map(({ l, d }) => {
        const Icon = d!.icon
        const body = (
          <>
            <Icon className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground', d!.tone)} aria-hidden="true" />
            <span className="min-w-0 flex-1 text-sm">
              {d!.actor && <span className="font-medium">{d!.actor} </span>}
              <span className={d!.tone === 'text-muted-foreground' ? d!.tone : undefined}>{d!.text}</span>
              <span className="block text-xs text-muted-foreground" title={formatDateTime(l.created_at)}>{formatRelative(l.created_at)}</span>
            </span>
          </>
        )
        return (
          <li key={l.id}>
            {d!.to ? <Link to={d!.to} className="flex gap-3 rounded-lg px-3 py-2 hover:bg-muted">{body}</Link> : <div className="flex gap-3 px-3 py-2">{body}</div>}
          </li>
        )
      })}
    </ol>
  )
}

export default function ActivityPage() {
  const logs = useActivity(500)
  const describe = useDescribe()
  const rows = (logs.data ?? []).map((l) => ({ l, d: describe(l) })).filter((x) => x.d)
  const columns: Column<(typeof rows)[number]>[] = [
    { key: 'when', header: 'Time', value: (r) => r.l.created_at, className: 'w-24', cell: (r) => <span className="tabular whitespace-nowrap text-muted-foreground" title={formatDateTime(r.l.created_at)}>{new Date(r.l.created_at).toLocaleTimeString('en-MY', { hour: 'numeric', minute: '2-digit' })}</span> },
    { key: 'what', header: 'What happened', primary: true, className: 'max-w-none whitespace-normal font-normal', value: (r) => `${r.d!.actor} ${r.d!.text}`, cell: (r) => (r.d!.to ? <Link to={r.d!.to} className="hover:underline">{r.d!.actor && <strong>{r.d!.actor} </strong>}{r.d!.text}</Link> : <span>{r.d!.actor && <strong>{r.d!.actor} </strong>}{r.d!.text}</span>) },
  ]
  return (
    <>
      <PageHeader title="Activity" description="Who changed what, and when. Money history is never deleted." />
      <DataTable
        data={rows}
        isLoading={logs.isLoading}
        error={logs.error}
        onRetry={() => logs.refetch()}
        columns={columns}
        rowKey={(r) => r.l.id}
        pageSize={25}
        initialSort={{ key: 'when', dir: 'desc' }}
        groupBy={{ label: (r) => formatDate(toISODate(new Date(r.l.created_at)), 'EEEE d MMMM') }}
        searchPlaceholder="Search activity"
        filters={[{
          key: 'type', label: 'Types',
          options: [
            { value: 'money', label: 'Money' }, { value: 'chores', label: 'Chores & calendar' }, { value: 'house', label: 'House & people' },
          ],
          value: (r) => (['household_members', 'household_invitations', 'households', 'household_settings', 'announcements', 'remarks', 'maintenance_issues', 'inventory_items', 'move_in_payments', 'documents'].includes(r.l.entity_type) ? 'house' : ['chores', 'chore_rotations', 'house_events', 'comments'].includes(r.l.entity_type) ? 'chores' : 'money'),
        }]}
        empty={<EmptyState icon={Activity} title="No activity yet" />}
      />
    </>
  )
}
