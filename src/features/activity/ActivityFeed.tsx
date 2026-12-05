/** Human-readable household activity, built from the audit log. */
import { Link } from 'react-router-dom'
import { Activity, ArrowLeftRight, Ban, FileText, Home, Receipt, Scale, Settings, ShoppingBag, Tag, Users } from 'lucide-react'
import { DataTable, type Column } from '@/components/common/DataTable'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, LoadingState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useRows } from '@/hooks/useData'
import { formatDateTime, formatRelative } from '@/lib/dates'
import { formatMoney, toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { ActivityLog } from '@/lib/types'
import { cn } from '@/lib/utils'

const FEED_TYPES = ['bills', 'shared_expenses', 'rent_periods', 'rent_payments', 'money_transfers', 'financial_adjustments', 'household_members', 'household_invitations', 'households', 'documents', 'bill_categories', 'expense_categories', 'household_settings']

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
        if (l.action === 'insert') return { actor, icon: Scale, text: `adjusted: ${memberName(a.debtor_member_id as string)} owes ${memberName(a.creditor_member_id as string)} ${rm(a.amount)} — “${a.reason}”`, to: '/balances' }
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
      default:
        return null
    }
  }
}

export function ActivityList({ logs, isLoading, compact }: { logs: ActivityLog[] | undefined; isLoading: boolean; compact?: boolean }) {
  const describe = useDescribe()
  if (isLoading) return <LoadingState rows={compact ? 4 : 8} />
  const items = (logs ?? []).map((l) => ({ l, d: describe(l) })).filter((x) => x.d)
  if (!items.length) return <EmptyState icon={Activity} title="No activity yet" description="Bills, expenses, rent and repayments will show up here." className="py-8" />
  return (
    <ol className="space-y-0.5">
      {items.slice(0, compact ? 8 : undefined).map(({ l, d }) => {
        const Icon = d!.icon
        const body = (
          <>
            <span className={cn('mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-muted', d!.tone)}>
              <Icon className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1 text-sm">
              {d!.actor && <span className="font-medium">{d!.actor} </span>}
              <span className={d!.tone}>{d!.text}</span>
              <span className="block text-xs text-muted-foreground" title={formatDateTime(l.created_at)}>{formatRelative(l.created_at)}</span>
            </span>
          </>
        )
        return (
          <li key={l.id}>
            {d!.to ? <Link to={d!.to} className="flex gap-3 rounded-lg px-2 py-2 hover:bg-muted/50">{body}</Link> : <div className="flex gap-3 px-2 py-2">{body}</div>}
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
    { key: 'when', header: 'When', value: (r) => r.l.created_at, cell: (r) => <span className="whitespace-nowrap text-muted-foreground">{formatDateTime(r.l.created_at)}</span> },
    { key: 'what', header: 'What happened', primary: true, value: (r) => `${r.d!.actor} ${r.d!.text}`, cell: (r) => (r.d!.to ? <Link to={r.d!.to} className="hover:underline">{r.d!.actor && <strong>{r.d!.actor} </strong>}{r.d!.text}</Link> : <span>{r.d!.actor && <strong>{r.d!.actor} </strong>}{r.d!.text}</span>) },
  ]
  return (
    <>
      <PageHeader title="Activity" description="Every change to shared records — who did what and when. Financial history is never deleted." />
      <DataTable
        data={rows}
        isLoading={logs.isLoading}
        error={logs.error}
        onRetry={() => logs.refetch()}
        columns={columns}
        rowKey={(r) => r.l.id}
        pageSize={25}
        initialSort={{ key: 'when', dir: 'desc' }}
        searchPlaceholder="Search activity…"
        filters={[{
          key: 'type', label: 'Types',
          options: [
            { value: 'money', label: 'Money' }, { value: 'house', label: 'House & people' },
          ],
          value: (r) => (['household_members', 'household_invitations', 'households', 'household_settings'].includes(r.l.entity_type) ? 'house' : 'money'),
        }]}
        empty={<EmptyState icon={Activity} title="No activity yet" />}
      />
    </>
  )
}
