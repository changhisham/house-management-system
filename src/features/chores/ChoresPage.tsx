import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2, ChevronDown, ClipboardCheck, ListTodo, MoreHorizontal, Pause, Pencil, Play, Plus, Repeat, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable, type Column } from '@/components/common/DataTable'
import { PageHeader, Section, SideLayout } from '@/components/common/PageHeader'
import { MemberAvatar, StatusBadge } from '@/components/common/display'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { daysUntil, formatDate, formatDateTime } from '@/lib/dates'
import { describeSchedule } from '@/lib/chores/rotation'
import { cn } from '@/lib/utils'
import type { Chore, ChoreRotation } from '@/lib/types'
import { WhatsAppGroupReminder } from '@/features/reminders/WhatsAppReminder'
import { CHORE_CATEGORIES, CHORE_STATUS_LABEL, choreDueIn, isOpen, useChores, useHouseRpc, useRotations } from './api'
import { Segmented } from '@/components/common/Toggles'
import { CategoryIcon, ChoreRow, useQuickDone } from './ChoreParts'
import { ChoreForm } from './ChoreForm'
import { RotationForm } from './RotationForm'

const TABS = ['board', 'rotations', 'history'] as const

export default function ChoresPage() {
  const chores = useChores()
  const online = useOnline()
  const navigate = useNavigate()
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
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList className="mb-4">
          <TabsTrigger value="board">To do</TabsTrigger>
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
  const { me, members, member, memberName } = useHousehold()
  const online = useOnline()
  const [scope, setScope] = useState<'all' | 'mine'>('all')
  const { done, pending } = useQuickDone()

  const groups = useMemo(() => {
    const open = (chores ?? []).filter((c) => isOpen(c) && (scope === 'all' || c.assigned_member_id === me?.id || !c.assigned_member_id))
    const by = (f: (d: number | null) => boolean) => open.filter((c) => f(c.due_date ? daysUntil(c.due_date) : null))
    return [
      { key: 'overdue', title: 'Overdue', items: by((d) => d !== null && d < 0) },
      { key: 'today', title: 'Today', items: by((d) => d === 0) },
      { key: 'week', title: 'This week', items: by((d) => d !== null && d >= 1 && d <= 6) },
      { key: 'later', title: 'Later', items: by((d) => d !== null && d > 6) },
      { key: 'nodate', title: 'Whenever', items: by((d) => d === null) },
    ].filter((g) => g.items.length)
  }, [chores, scope, me?.id])

  // How the work is spread: open chores and what got done in the last seven days.
  const load = useMemo(() => {
    const weekAgo = new Date()
    weekAgo.setDate(weekAgo.getDate() - 7)
    const rows = chores ?? []
    return [
      ...members.map((m) => ({
        id: m.id as string | null,
        open: rows.filter((c) => isOpen(c) && c.assigned_member_id === m.id).length,
        late: rows.filter((c) => c.assigned_member_id === m.id && (choreDueIn(c) ?? 0) < 0).length,
        done: rows.filter((c) => c.status === 'done' && c.completed_by_member_id === m.id && new Date(c.completed_at!) >= weekAgo).length,
      })),
      { id: null, open: rows.filter((c) => isOpen(c) && !c.assigned_member_id).length, late: 0, done: 0 },
    ].filter((x) => x.id || x.open)
  }, [chores, members])

  // The group hears about everyone's overdue chores and this week's, whichever filter is on.
  const groupLines = (chores ?? [])
    .filter((c) => (choreDueIn(c) ?? Infinity) <= 6)
    .map((c) => `${c.assigned_member_id ? memberName(c.assigned_member_id) : 'Anyone'}: ${c.title} (${choreDueIn(c)! < 0 ? 'overdue, ' : ''}due ${formatDate(c.due_date, 'EEE d MMM')})`)

  if (isLoading) return <LoadingState rows={5} />
  if (error) return <ErrorState error={error} onRetry={retry} />
  return (
    <SideLayout
      aside={
        <Section title="Who has what">
          <ul className="rows">
            {load.map((x) => (
              <li key={x.id ?? 'anyone'} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                {x.id ? <MemberAvatar name={memberName(x.id)} color={member(x.id)?.color} /> : <span className="size-8 shrink-0 rounded-full border border-dashed border-input" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{x.id ? (x.id === me?.id ? 'You' : memberName(x.id)) : 'Up for grabs'}</span>
                  <span className="block text-xs text-muted-foreground">{x.id ? `${x.done} done in the last 7 days` : 'Anyone can pick these up'}</span>
                </span>
                <span className="text-right text-sm">
                  <span className="tabular block font-semibold">{x.open} open</span>
                  {x.late > 0 && <span className="block text-xs text-destructive">{x.late} overdue</span>}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented label="Show chores for" value={scope} onChange={setScope} options={[{ value: 'all', label: 'Everyone' }, { value: 'mine', label: 'Mine and unassigned' }]} />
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
          <Section key={g.key} title={g.key === 'overdue' ? <span className="text-destructive">Overdue</span> : g.title} actions={<span className="tabular text-sm text-muted-foreground">{g.items.length}</span>}>
            <ul className="rows">
              {g.items.map((c) => <ChoreRow key={c.id} chore={c} onDone={done} pending={pending === c.id} />)}
            </ul>
          </Section>
        ))
      )}
    </SideLayout>
  )
}

function RotationRow({ r, onEdit }: { r: ChoreRotation; onEdit: () => void }) {
  const { member, memberName, isOwner } = useHousehold()
  const online = useOnline()
  const [deleting, setDeleting] = useState(false)
  const toggle = useHouseRpc<Record<string, unknown>>('set_rotation_active', (_r, v) => (v.p_active ? 'Rotation resumed' : 'Rotation paused'))
  const remove = useHouseRpc('delete_chore_rotation', 'Rotation deleted')
  return (
    <li className={cn('grid gap-x-8 gap-y-3 px-3 py-5 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]', !r.is_active && 'opacity-70')}>
      <div className="flex items-start gap-3 md:col-start-1">
        <CategoryIcon category={r.category} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">{r.title}</h2>
            {!r.is_active && <StatusBadge status="paused" label="Paused" tone="gray" />}
          </div>
          <p className="text-xs text-muted-foreground">{r.turn_length === 'period' && r.frequency !== 'daily' ? `${r.interval_count > 1 ? `Every ${r.interval_count} ${r.frequency === 'weekly' ? 'weeks' : 'months'}` : r.frequency === 'weekly' ? 'Weekly' : 'Monthly'} turns, whole ${r.frequency === 'weekly' ? 'week' : 'month'}` : describeSchedule(r.frequency, r.interval_count, r.anchor_date)}, {CHORE_CATEGORIES[r.category].label.toLowerCase()}</p>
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
      <div className="space-y-2.5 md:col-start-2 md:row-start-1">
      <ol className="flex flex-wrap items-center gap-1.5" aria-label="Turn order">
        {r.member_order.map((id, i) => (
          <li key={id} className={cn('flex items-center gap-1.5 rounded-full py-0.5 pl-0.5 pr-2.5 text-xs', id === r.next_member_id && r.is_active ? 'bg-accent font-medium text-accent-foreground' : 'text-muted-foreground')}>
            <MemberAvatar name={memberName(id)} color={member(id)?.color} size="sm" />
            {memberName(id)}
            {i < r.member_order.length - 1 && <span className="sr-only">, then</span>}
          </li>
        ))}
        {r.member_order.length === 0 && <li className="text-xs text-muted-foreground">No one left in this rotation. Edit it to add housemates.</li>}
      </ol>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {r.current_member_id && r.current_until && <span>Now: <strong className="text-foreground">{memberName(r.current_member_id)}</strong> until {formatDate(r.current_until, 'EEE d MMM')}</span>}
        {r.is_active && r.next_due && r.next_member_id && <span>{r.turn_length === 'period' ? 'Next' : 'Next new turn'}: <strong className="text-foreground">{memberName(r.next_member_id)}</strong>{r.turn_length === 'period' ? ' from ' : ', '}{formatDate(r.next_due, 'EEE d MMM')}</span>}
        <span>{r.open_turns} open, {r.done_turns} done</span>
        {r.last_done_at && <span>Last done {formatDateTime(r.last_done_at)}</span>}
      </div>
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
    </li>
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
      <ul className="rows">
        {rotations.data.map((r) => <RotationRow key={r.id} r={r} onEdit={() => setEditing(r)} />)}
      </ul>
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
    { key: 'title', header: 'Chore', primary: true, value: (c) => c.title, cell: (c) => <span className="flex items-center gap-2.5"><CategoryIcon category={c.category} /><span className="truncate font-medium">{c.title}</span></span> },
    { key: 'status', header: 'Outcome', value: (c) => c.status, cell: (c) => <StatusBadge status={c.status} label={CHORE_STATUS_LABEL[c.status]} tone={c.status === 'skipped' ? 'gray' : undefined} /> },
    { key: 'by', header: 'Done by', value: (c) => memberName(c.completed_by_member_id), cell: (c) => (c.completed_by_member_id ? memberName(c.completed_by_member_id) : <span className="text-muted-foreground">—</span>) },
    { key: 'turn', header: 'Assigned to', mobileHidden: true, value: (c) => memberName(c.rotation_member_id ?? c.assigned_member_id), cell: (c) => memberName(c.rotation_member_id ?? c.assigned_member_id) },
    { key: 'due', header: 'Due', mobileHidden: true, value: (c) => c.due_date ?? '', cell: (c) => formatDate(c.due_date) },
    { key: 'when', header: 'When', value: (c) => c.completed_at ?? c.updated_at, cell: (c) => <span className="whitespace-nowrap">{formatDate(c.completed_at ?? c.updated_at)}</span> },
  ]

  return (
    <div className="space-y-9">
      <Section title="Done in the last 30 days" className="max-w-2xl">
        <div className="space-y-2.5 pt-2.5">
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
        </div>
      </Section>
      <DataTable
        data={finished}
        isLoading={isLoading}
        error={error}
        onRetry={retry}
        columns={columns}
        rowKey={(c) => c.id}
        onRowClick={(c) => navigate(`/chores/${c.id}`)}
        searchPlaceholder="Search history"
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
