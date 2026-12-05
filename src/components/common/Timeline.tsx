import { useHousehold } from '@/hooks/useHousehold'
import { useRows } from '@/hooks/useData'
import { formatDateTime, formatRelative } from '@/lib/dates'
import { supabase } from '@/lib/supabase'
import type { ActivityLog } from '@/lib/types'
import { useHouseKey } from '@/features/chores/api'
import { LoadingState } from './states'

export type Describe = (log: ActivityLog, ctx: { who: string; before: Record<string, unknown>; after: Record<string, unknown> }) => string | null

/** What happened to one record, from the audit log, oldest first. */
export function EntityTimeline({ entityId, describe }: { entityId: string; describe: Describe }) {
  const key = useHouseKey()
  const { memberName, allMembers } = useHousehold()
  const history = useRows<ActivityLog>([...key, 'history', entityId], () => supabase.from('activity_logs').select('*').eq('entity_id', entityId).order('created_at'), Boolean(entityId))
  if (history.isLoading) return <LoadingState rows={3} />
  const items = (history.data ?? []).flatMap((l) => {
    const m = allMembers.find((x) => x.user_id === l.actor_id)
    const text = describe(l, { who: m ? memberName(m.id) : 'Someone', before: (l.before ?? {}) as Record<string, unknown>, after: (l.after ?? {}) as Record<string, unknown> })
    return text ? [{ id: l.id, at: l.created_at, text }] : []
  })
  if (!items.length) return <p className="text-sm text-muted-foreground">No history yet.</p>
  return (
    <ol className="space-y-3 border-l pl-4">
      {items.map((i) => (
        <li key={i.id} className="relative text-sm">
          <span className="absolute -left-[21px] top-1.5 size-2 rounded-full bg-primary/60" aria-hidden="true" />
          {i.text}
          <span className="block text-xs text-muted-foreground" title={formatDateTime(i.at)}>{formatRelative(i.at)}</span>
        </li>
      ))}
    </ol>
  )
}
