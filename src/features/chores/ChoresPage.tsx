import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertCircle, CheckCircle2, ChevronDown, ClipboardCheck, ListTodo, MoreHorizontal, Pause, Pencil, Play, Plus, Repeat, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable, type Column } from '@/components/common/DataTable'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { MemberAvatar, StatCard, StatusBadge } from '@/components/common/display'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { daysUntil, formatDate, formatDateTime } from '@/lib/dates'
import { describeSchedule } from '@/lib/chores/rotation'
import { cn } from '@/lib/utils'
import type { Chore, ChoreRotation } from '@/lib/types'
import { WhatsAppGroupReminder } from '@/features/reminders/WhatsAppReminder'
import { CHORE_CATEGORIES, CHORE_STATUS_LABEL, choreDueIn, isOpen, useChores, useHouseRpc, useRotations } from './api'
import { CategoryIcon, ChoreRow, useQuickDone } from './ChoreParts'
import { ChoreForm } from './ChoreForm'
import { RotationForm } from './RotationForm'

const TABS = ['board', 'rotations', 'history'] as const

export default function ChoresPage() {
  const chores = useChores()
  const online = useOnline()
  const navigate = useNavigate()
  const { me } = useHousehold()
  const [params, setParams] = useSearchParams()
  const [choreOpen, setChoreOpen] = useState(false)
  const [rotationOpen, setRotationOpen] = useState(false)
  const tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? params.get('tab')! : 'board'

  useEffect(() => {
    const n = params.get('new')
    if (!n) return
    if (n === 'rotation') setRotationOpen(true)
    else setChoreOpen(true)
    params.delete('new')
    setParams(params, { replace: true })
  }, [params, setParams])

  const stats = useMemo(() => {
    const rows = chores.data ?? []
    const weekAgo = Date.now() - 7 * 86_400_000
    return {
      mine: rows.filter((c) => isOpen(c) && c.assigned_member_id === me?.id).length,
      overdue: rows.filter((c) => (choreDueIn(c) ?? 0) < 0).length,
      unassigned: rows.filter((c) => isOpen(c) && !c.assigned_member_id).length,
      doneWeek: rows.filter((c) => c.status === 'done' && new Date(c.completed_at!).getTime() >= weekAgo).length,
    }
  }, [chores.data, me?.id])

  return (
    <>
      <PageHeader
        title="Chores"
        description="Who’s doing what around the house, and whose turn is next."
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button disabled={!online}><Plus /> New <ChevronDown className="opacity-70" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem onClick={() => setChoreOpen(true)}>
                <ListTodo /> <span><span className="block">One-off chore</span><span className="text-xs text-muted-foreground">A single job for someone</span></span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setRotationOpen(true)}>
                <Repeat /> <span><span className="block">Rotation</span><span className="text-xs text-muted-foreground">Repeats and takes turns</span></span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <StatCard label="My open chores" value={stats.mine} hint={stats.unassigned ? `${stats.unassigned} unassigned — anyone can pick up` : 'Assigned to you'} icon={ListTodo} />
        <StatCard label="Overdue" value={stats.overdue} hint={stats.overdue ? 'Across the house' : 'Nothing overdue'} icon={AlertCircle} tone={stats.overdue ? 'red' : 'green'} />
        <StatCard label="Done this week" value={stats.doneWeek} hint="Last 7 days, everyone" icon={CheckCircle2} tone="green" />
      </div>
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList className="mb-5">
          <TabsTrigger value="board">Board</TabsTrigger>
          <TabsTrigger value="rotations">Rotations</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="board"><Board chores={chores.data} isLoading={chores.isLoading} error={chores.error} retry={() => chores.refetch()} onNew={() => setChoreOpen(true)} onNewRotation={() => setRotationOpen(true)} /></TabsContent>
        <TabsContent value="rotations"><Rotations onNew={() => setRotationOpen(true)} /></TabsContent>
        <TabsContent value="history"><History chores={chores.data} isLoading={chores.isLoading} error={chores.error} retry={() => chores.refetch()} /></TabsContent>
      </Tabs>
      <ChoreForm open={choreOpen} onOpenChange={setChoreOpen} onSaved={(id) => navigate(`/chores/${id}`)} />
      <RotationForm open={rotationOpen} onOpenChange={setRotationOpen} onSaved={() => setParams({ tab: 'rotations' }, { replace: true })} />
    </>
  )
}

function Board({ chores, isLoading, error, retry, onNew, onNewRotation }: { chores?: Chore[]; isLoading: boolean; error: unknown; retry: () => void; onNew: () => void; onNewRotation: () => void }) {
  const { me, memberName } = useHousehold()
  const online = useOnline()
  const [scope, setScope] = useState<'all' | 'mine'>('all')
  const { done, pending } = useQuickDone()

  const groups = useMemo(() => {
    const open = (chores ?? []).filter((c) => isOpen(c) && (scope === 'all' || c.assigned_member_id === me?.id || !c.assigned_member_id))
    const by = (f: (d: number | null) => boolean) => open.filter((c) => f(c.due_date ? daysUntil(c.due_date) : null))
    return [
      { key: 'overdue', title: 'Overdue', tone: 'text-destructive', items: by((d) => d !== null && d < 0) },
      { key: 'today', title: 'Today', tone: 'text-warning', items: by((d) => d === 0) },
      { key: 'week', title: 'This week', items: by((d) => d !== null && d >= 1 && d <= 6) },
      { key: 'later', title: 'Later', items: by((d) => d !== null && d > 6) },
      { key: 'nodate', title: 'Whenever', items: by((d) => d === null) },
    ].filter((g) => g.items.length)
  }, [chores, scope, me?.id])

  // The group hears about everyone's overdue chores and this week's, whichever filter is on.
  const groupLines = (chores ?? [])
    .filter((c) => (choreDueIn(c) ?? Infinity) <= 6)
    .map((c) => `${c.assigned_member_id ? memberName(c.assigned_member_id) : 'Anyone'}: ${c.title} (${choreDueIn(c)! < 0 ? 'overdue, ' : ''}due ${formatDate(c.due_date, 'EEE d MMM')})`)

  if (isLoading) return <LoadingState rows={5} />
  if (error) return <ErrorState error={error} onRetry={retry} />
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border bg-card p-0.5 text-sm" role="group" aria-label="Show chores for">
          {(['all', 'mine'] as const).map((s) => (
            <button key={s} type="button" onClick={() => setScope(s)} aria-pressed={scope === s} className={cn('rounded-md px-3 py-1 font-medium text-muted-foreground', scope === s && 'bg-muted text-foreground')}>
              {s === 'all' ? 'Everyone' : 'Mine + unassigned'}
            </button>
          ))}
        </div>
        <WhatsAppGroupReminder title="HomeBase reminder: chores" lines={groupLines} />
      </div>
      {groups.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title={(chores ?? []).length ? 'All caught up' : 'No chores yet'}
          description={(chores ?? []).length ? 'Nothing open right now. Enjoy the clean house.' : 'Set up a rotation for the regular jobs (bins, bathroom, floors) and add one-off chores as they come up.'}
          action={
            <div className="flex gap-2">
              <Button variant="outline" onClick={onNew} disabled={!online}><ListTodo /> One-off chore</Button>
              <Button onClick={onNewRotation} disabled={!online}><Repeat /> Rotation</Button>
            </div>
          }
        />
      ) : (
        groups.map((g) => (
          <Section key={g.key} title={`${g.title} · ${g.items.length}`}>
            <ul className={cn('divide-y rounded-xl border bg-card', g.key === 'overdue' && 'border-destructive/30')}>
              {g.items.map((c) => <ChoreRow key={c.id} chore={c} onDone={done} pending={pending === c.id} />)}
            </ul>
          </Section>
        ))
      )}
    </div>
  )
}

function RotationCard({ r, onEdit }: { r: ChoreRotation; onEdit: () => void }) {
  const { member, memberName, isOwner } = useHousehold()
  const online = useOnline()
  const [deleting, setDeleting] = useState(false)
  const toggle = useHouseRpc<Record<string, unknown>>('set_rotation_active', (_r, v) => (v.p_active ? 'Rotation resumed' : 'Rotation paused'))
  const remove = useHouseRpc('delete_chore_rotation', 'Rotation deleted')
  return (
    <Card className={cn('gap-4 p-4', !r.is_active && 'opacity-70')}>
      <div className="flex items-start gap-3">
        <CategoryIcon category={r.category} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold">{r.title}</h3>
            {!r.is_active && <StatusBadge status="paused" label="Paused" tone="gray" />}
          </div>
          <p className="text-xs text-muted-foreground">{r.turn_length === 'period' && r.frequency !== 'daily' ? `${r.interval_count > 1 ? `Every ${r.interval_count} ${r.frequency === 'weekly' ? 'weeks' : 'months'}` : r.frequency === 'weekly' ? 'Weekly' : 'Monthly'} turns, whole ${r.frequency === 'weekly' ? 'week' : 'month'}` : describeSchedule(r.frequency, r.interval_count, r.anchor_date)} · {CHORE_CATEGORIES[r.category].label}</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" className="size-8" disabled={!online} aria-label={`Options for ${r.title}`}><MoreHorizontal /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit}><Pencil /> Edit</DropdownMenuItem>
            <DropdownMenuItem onClick={() => toggle.mutate({ p_rotation: r.id, p_active: !r.is_active })}>{r.is_active ? <><Pause /> Pause</> : <><Play /> Resume</>}</DropdownMenuItem>
            {isOwner && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}><Trash2 /> Delete</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ol className="flex flex-wrap items-center gap-1.5" aria-label="Turn order">
        {r.member_order.map((id, i) => (
          <li key={id} className={cn('flex items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2.5 text-xs', id === r.next_member_id && r.is_active ? 'border-primary/50 bg-primary/10 font-medium text-primary' : 'text-muted-foreground')}>
            <MemberAvatar name={memberName(id)} color={member(id)?.color} size="sm" />
            {memberName(id)}
            {i < r.member_order.length - 1 && <span className="sr-only">, then</span>}
          </li>
        ))}
        {r.member_order.length === 0 && <li className="text-xs text-muted-foreground">No one left in this rotation. Edit it to add housemates.</li>}
      </ol>
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
        {r.current_member_id && r.current_until && <span>Now: <strong className="text-foreground">{memberName(r.current_member_id)}</strong> · until {formatDate(r.current_until, 'EEE d MMM')}</span>}
        {r.is_active && r.next_due && r.next_member_id && <span>{r.turn_length === 'period' ? 'Next' : 'Next new turn'}: <strong className="text-foreground">{memberName(r.next_member_id)}</strong> · {r.turn_length === 'period' ? 'from ' : ''}{formatDate(r.next_due, 'EEE d MMM')}</span>}
        <span>{r.open_turns} open · {r.done_turns} done</span>
        {r.last_done_at && <span>Last done {formatDateTime(r.last_done_at)}</span>}
      </div>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete “${r.title}”?`}
        description="Open turns are removed. Turns already done or skipped stay in the history."
        confirmLabel="Delete rotation"
        destructive
        onConfirm={() => remove.mutateAsync({ p_rotation: r.id })}
      />
    </Card>
  )
}

function Rotations({ onNew }: { onNew: () => void }) {
  const rotations = useRotations()
  const online = useOnline()
  const [editing, setEditing] = useState<ChoreRotation | undefined>()
  if (rotations.isLoading) return <LoadingState rows={3} />
  if (rotations.error) return <ErrorState error={rotations.error} onRetry={() => rotations.refetch()} />
  if (!rotations.data?.length)
    return <EmptyState icon={Repeat} title="No rotations yet" description="A rotation repeats a chore on a schedule and passes it to the next housemate each time." action={<Button onClick={onNew} disabled={!online}><Plus /> New rotation</Button>} />
  return (
    <>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {rotations.data.map((r) => <RotationCard key={r.id} r={r} onEdit={() => setEditing(r)} />)}
      </div>
      <RotationForm open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(undefined)} rotation={editing} />
    </>
  )
}

function History({ chores, isLoading, error, retry }: { chores?: Chore[]; isLoading: boolean; error: unknown; retry: () => void }) {
  const { members, memberName, member } = useHousehold()
  const navigate = useNavigate()
  const finished = useMemo(() => (chores ?? []).filter((c) => !isOpen(c)), [chores])
  const since = Date.now() - 30 * 86_400_000
  const perMember = members.map((m) => ({ m, n: finished.filter((c) => c.status === 'done' && c.completed_by_member_id === m.id && new Date(c.completed_at!).getTime() >= since).length }))
  const max = Math.max(1, ...perMember.map((x) => x.n))

  const columns: Column<Chore>[] = [
    { key: 'title', header: 'Chore', primary: true, value: (c) => c.title, cell: (c) => <span className="flex items-center gap-2.5"><CategoryIcon category={c.category} className="size-7" /><span className="truncate font-medium">{c.title}</span></span> },
    { key: 'status', header: 'Outcome', value: (c) => c.status, cell: (c) => <StatusBadge status={c.status} label={CHORE_STATUS_LABEL[c.status]} tone={c.status === 'skipped' ? 'gray' : undefined} /> },
    { key: 'by', header: 'Done by', value: (c) => memberName(c.completed_by_member_id), cell: (c) => (c.completed_by_member_id ? memberName(c.completed_by_member_id) : <span className="text-muted-foreground">—</span>) },
    { key: 'turn', header: 'Assigned to', mobileHidden: true, value: (c) => memberName(c.rotation_member_id ?? c.assigned_member_id), cell: (c) => memberName(c.rotation_member_id ?? c.assigned_member_id) },
    { key: 'due', header: 'Due', mobileHidden: true, value: (c) => c.due_date ?? '', cell: (c) => formatDate(c.due_date) },
    { key: 'when', header: 'When', value: (c) => c.completed_at ?? c.updated_at, cell: (c) => <span className="whitespace-nowrap">{formatDate(c.completed_at ?? c.updated_at)}</span> },
  ]

  return (
    <div className="space-y-6">
      <Section title="Done in the last 30 days">
        <Card className="gap-3 p-4">
          {perMember.map(({ m, n }) => (
            <div key={m.id} className="flex items-center gap-3 text-sm">
              <MemberAvatar name={memberName(m.id)} color={m.color} size="sm" />
              <span className="w-24 truncate">{memberName(m.id)}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full" style={{ width: `${(n / max) * 100}%`, backgroundColor: member(m.id)?.color }} />
              </div>
              <span className="w-8 text-right tabular font-medium">{n}</span>
            </div>
          ))}
        </Card>
      </Section>
      <DataTable
        data={finished}
        isLoading={isLoading}
        error={error}
        onRetry={retry}
        columns={columns}
        rowKey={(c) => c.id}
        onRowClick={(c) => navigate(`/chores/${c.id}`)}
        searchPlaceholder="Search history…"
        initialSort={{ key: 'when', dir: 'desc' }}
        filters={[
          { key: 'status', label: 'Outcomes', options: [{ value: 'done', label: 'Done' }, { value: 'skipped', label: 'Skipped' }, { value: 'cancelled', label: 'Cancelled' }], value: (c) => c.status },
          { key: 'by', label: 'Done by', options: members.map((m) => ({ value: m.id, label: memberName(m.id) })), value: (c) => c.completed_by_member_id ?? '' },
        ]}
        empty={<EmptyState icon={CheckCircle2} title="No history yet" description="Finished, skipped and cancelled chores are kept here." />}
      />
    </div>
  )
}
