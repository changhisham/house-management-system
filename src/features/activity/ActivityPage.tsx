import { useState } from 'react'
import { Activity } from 'lucide-react'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { DataTable, type Column } from '@/components/common/DataTable'
import { StatusBadge } from '@/components/common/display'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/states'
import { useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { formatDateTime } from '@/lib/dates'
import { titleCase } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import type { AuditLog } from '@/lib/types'

const ACTION_TONE: Record<string, 'green' | 'blue' | 'red'> = { insert: 'green', update: 'blue', delete: 'red' }
const HIDDEN = new Set(['updated_at', 'created_at'])

function fmt(v: unknown) {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

export default function ActivityPage() {
  const { propertyId } = useProperty()
  const [selected, setSelected] = useState<AuditLog | null>(null)
  const logs = useRows<AuditLog>(['audit', propertyId, 'all'], () =>
    supabase.from('audit_logs').select('*').or(`property_id.eq.${propertyId},property_id.is.null`).order('occurred_at', { ascending: false }).limit(1000))

  const columns: Column<AuditLog>[] = [
    { key: 'when', header: 'When', value: (l) => l.occurred_at, cell: (l) => <span className="whitespace-nowrap text-sm">{formatDateTime(l.occurred_at)}</span> },
    { key: 'actor', header: 'Actor', primary: true, value: (l) => l.actor_email ?? 'System', cell: (l) => <span className="font-medium">{l.actor_email ?? 'System'}</span> },
    { key: 'action', header: 'Action', value: (l) => l.action, cell: (l) => <StatusBadge status={l.action} tone={ACTION_TONE[l.action] ?? 'gray'} /> },
    { key: 'entity', header: 'Entity', value: (l) => l.entity_type, cell: (l) => titleCase(l.entity_type) },
    { key: 'changes', header: 'Changed', value: (l) => (l.changed_fields ?? []).join(', '), cell: (l) => <span className="text-xs text-muted-foreground">{(l.changed_fields ?? []).join(', ') || '—'}</span>, mobileHidden: true },
    { key: 'reason', header: 'Reason', value: (l) => l.reason ?? '', cell: (l) => <span className="text-sm">{l.reason ?? '—'}</span> },
  ]
  const entities = [...new Set((logs.data ?? []).map((l) => l.entity_type))].sort()
  const actors = [...new Set((logs.data ?? []).map((l) => l.actor_email ?? 'System'))].sort()

  const keys = selected ? [...new Set([...Object.keys(selected.before_data ?? {}), ...Object.keys(selected.after_data ?? {})])].filter((k) => !HIDDEN.has(k)) : []
  const changed = new Set(selected?.changed_fields ?? [])

  return (
    <div>
      <PageHeader title="Activity log" description="Append-only record of every change: who, when, what, before/after and why. Entries cannot be edited or deleted." />
      <DataTable data={logs.data} isLoading={logs.isLoading} error={logs.error} onRetry={() => logs.refetch()} columns={columns} rowKey={(l) => l.id} pageSize={25}
        searchPlaceholder="Search actor, entity, reason…" initialSort={{ key: 'when', dir: 'desc' }} onRowClick={setSelected}
        filters={[
          { key: 'action', label: 'Action', value: (l) => l.action, options: ['insert', 'update', 'delete'].map((a) => ({ value: a, label: titleCase(a) })) },
          { key: 'entity', label: 'Entity', value: (l) => l.entity_type, options: entities.map((e) => ({ value: e, label: titleCase(e) })) },
          { key: 'actor', label: 'Actor', value: (l) => l.actor_email ?? 'System', options: actors.map((a) => ({ value: a, label: a })) },
        ]}
        empty={<EmptyState icon={Activity} title="No activity yet" />} />
      <Sheet open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          {selected && <>
            <SheetHeader><SheetTitle>{titleCase(selected.action)} · {titleCase(selected.entity_type)}</SheetTitle></SheetHeader>
            <div className="space-y-4 px-4 pb-6 text-sm">
              <p className="text-muted-foreground">{formatDateTime(selected.occurred_at)} by <span className="text-foreground">{selected.actor_email ?? 'System'}</span></p>
              {selected.reason && <p className="rounded-lg bg-muted/50 px-3 py-2"><span className="text-muted-foreground">Reason: </span>{selected.reason}</p>}
              <p className="font-mono text-xs text-muted-foreground">Record {selected.entity_id}</p>
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50"><tr><th className="px-2 py-1.5 text-left">Field</th><th className="px-2 py-1.5 text-left">Before</th><th className="px-2 py-1.5 text-left">After</th></tr></thead>
                  <tbody>
                    {keys.map((k) => (
                      <tr key={k} className={`border-t ${changed.has(k) ? 'bg-primary/5' : ''}`}>
                        <td className="px-2 py-1.5 font-medium">{k}</td>
                        <td className="max-w-[160px] break-words px-2 py-1.5 text-muted-foreground">{fmt(selected.before_data?.[k])}</td>
                        <td className="max-w-[160px] break-words px-2 py-1.5">{fmt(selected.after_data?.[k])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>}
        </SheetContent>
      </Sheet>
    </div>
  )
}
