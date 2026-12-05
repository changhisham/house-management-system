import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { z } from 'zod'
import { CheckCircle2, Circle, ListChecks, Pencil, Plus, Repeat, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable, type Column } from '@/components/common/DataTable'
import { StatCard, StatusBadge } from '@/components/common/display'
import { FormDialog, type FieldDef } from '@/components/common/FormDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { rpc, useLookups, useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { daysUntil, formatDate, todayISO } from '@/lib/dates'
import { options, PRIORITIES, TASK_STATUSES, titleCase } from '@/lib/format'
import { supabase, unwrap } from '@/lib/supabase'
import type { Task } from '@/lib/types'
import { cn } from '@/lib/utils'
import { zOptDate, zOptText, zOptUuid, zText } from '@/lib/validation'

const schema = z
  .object({
    title: zText('Title', 160),
    task_type: z.enum(['task', 'chore']),
    priority: z.enum(PRIORITIES),
    status: z.enum(TASK_STATUSES),
    assigned_to: zOptUuid(),
    room_id: zOptUuid(),
    due_date: zOptDate(),
    recurrence: z.enum(['none', 'daily', 'weekly', 'monthly']),
    recurrence_interval: z.string().refine((v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 365, 'Every 1–365').transform(Number),
    description: zOptText(),
  })
  .refine((v) => v.recurrence === 'none' || v.due_date, { message: 'Recurring tasks need a due date', path: ['due_date'] })

export default function TasksPage() {
  const { propertyId } = useProperty()
  const { can, session } = useAuth()
  const { admins, rooms, adminName, roomName } = useLookups()
  const [params, setParams] = useSearchParams()
  const [editing, setEditing] = useState<Task | 'new' | null>(params.get('new') === '1' ? 'new' : null)
  const [deleting, setDeleting] = useState<Task | null>(null)
  const [scope, setScope] = useState<'open' | 'mine' | 'all'>('open')
  useEffect(() => { if (params.get('new')) setParams({}, { replace: true }) }, [params, setParams])
  const canManage = can('tasks.manage', propertyId)

  const tasks = useRows<Task>(['tasks', propertyId, 'all'], () => supabase.from('tasks').select('*').eq('property_id', propertyId).order('due_date', { ascending: true, nullsFirst: false }))
  const save = useMut(async (v: z.infer<typeof schema>) => {
    const row = { ...v, completed_at: v.status === 'done' ? new Date().toISOString() : null }
    if (editing && editing !== 'new') unwrap(await supabase.from('tasks').update(row).eq('id', editing.id).select().single())
    else unwrap(await supabase.from('tasks').insert({ ...row, property_id: propertyId }).select().single())
  }, { invalidate: [['tasks']], success: 'Task saved' })
  const complete = useMut((t: Task) => rpc<string | null>('complete_task', { p_task_id: t.id }), {
    invalidate: [['tasks'], ['notifications']], success: (next) => (next ? 'Done! Next occurrence scheduled.' : 'Task completed'),
  })
  const setStatus = useMut(async ({ t, status }: { t: Task; status: Task['status'] }) => {
    if (status === 'done') return rpc('complete_task', { p_task_id: t.id })
    unwrap(await supabase.from('tasks').update({ status, completed_at: null }).eq('id', t.id).select().single())
  }, { invalidate: [['tasks']] })
  const remove = useMut(async (t: Task) => { const { error } = await supabase.from('tasks').delete().eq('id', t.id); if (error) throw error }, { invalidate: [['tasks']], success: 'Task deleted' })

  const all = tasks.data ?? []
  const open = all.filter((t) => !['done', 'cancelled'].includes(t.status))
  const rows = scope === 'all' ? all : scope === 'mine' ? open.filter((t) => t.assigned_to === session?.user.id) : open
  const overdue = open.filter((t) => t.due_date && t.due_date < todayISO())

  const columns: Column<Task>[] = [
    { key: 'title', header: 'Task', primary: true, value: (t) => t.title, cell: (t) => (
      <div className="flex items-start gap-2.5">
        {canManage && (
          <button type="button" onClick={(e) => { e.stopPropagation(); if (t.status !== 'done') complete.mutate(t) }} aria-label={t.status === 'done' ? 'Completed' : 'Mark complete'}
            className="mt-0.5 text-muted-foreground hover:text-success">{t.status === 'done' ? <CheckCircle2 className="size-4.5 text-success" /> : <Circle className="size-4.5" />}</button>
        )}
        <div className="min-w-0">
          <p className={cn('font-medium', t.status === 'done' && 'text-muted-foreground line-through')}>{t.title}</p>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">{titleCase(t.task_type)}{t.room_id ? ` · ${roomName(t.room_id)}` : ''}{t.recurrence !== 'none' && <><Repeat className="ml-1 size-3" /> {t.recurrence}</>}</p>
        </div>
      </div>) },
    { key: 'priority', header: 'Priority', value: (t) => PRIORITIES.indexOf(t.priority), cell: (t) => <StatusBadge status={t.priority} /> },
    { key: 'due', header: 'Due', value: (t) => t.due_date ?? '9999', cell: (t) => {
      const d = daysUntil(t.due_date)
      return <span className={cn(d !== null && d < 0 && !['done', 'cancelled'].includes(t.status) && 'font-medium text-destructive')}>{t.due_date ? formatDate(t.due_date) : '—'}</span>
    } },
    { key: 'assignee', header: 'Assigned to', value: (t) => adminName(t.assigned_to), cell: (t) => (t.assigned_to ? adminName(t.assigned_to) : <span className="text-muted-foreground">Unassigned</span>) },
    { key: 'status', header: 'Status', value: (t) => t.status, cell: (t) => canManage ? (
      <Select value={t.status} onValueChange={(s) => setStatus.mutate({ t, status: s as Task['status'] })}>
        <SelectTrigger size="sm" className="h-7 w-32" onClick={(e) => e.stopPropagation()}><SelectValue /></SelectTrigger>
        <SelectContent>{TASK_STATUSES.map((s) => <SelectItem key={s} value={s}>{titleCase(s)}</SelectItem>)}</SelectContent>
      </Select>) : <StatusBadge status={t.status} /> },
    { key: 'actions', header: '', mobileHidden: true, cell: (t) => canManage && (
      <div className="flex justify-end">
        <Button size="icon-sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setEditing(t) }} aria-label="Edit"><Pencil /></Button>
        <Button size="icon-sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setDeleting(t) }} aria-label="Delete"><Trash2 /></Button>
      </div>) },
  ]

  const fields: FieldDef[] = [
    { name: 'title', label: 'Title', span: 2 },
    { name: 'task_type', label: 'Type', type: 'select', options: [{ value: 'task', label: 'Task' }, { value: 'chore', label: 'Chore' }] },
    { name: 'priority', label: 'Priority', type: 'select', options: options(PRIORITIES) },
    { name: 'assigned_to', label: 'Assign to', type: 'select', noneLabel: 'Unassigned', options: admins.map((a) => ({ value: a.id, label: a.full_name ?? a.email })) },
    { name: 'status', label: 'Status', type: 'select', options: options(TASK_STATUSES) },
    { name: 'due_date', label: 'Due date', type: 'date' },
    { name: 'room_id', label: 'Room', type: 'select', noneLabel: 'Whole house', options: rooms.map((r) => ({ value: r.id, label: r.name })) },
    { name: 'recurrence', label: 'Repeats', type: 'select', options: options(['none', 'daily', 'weekly', 'monthly'] as const) },
    { name: 'recurrence_interval', label: 'Every (interval)', type: 'number' },
    { name: 'description', label: 'Description', type: 'textarea' },
  ]

  return (
    <div className="space-y-6">
      <PageHeader title="Tasks & chores" description="Assign work to administrators. Completing a recurring task schedules the next one."
        actions={canManage && <Button size="sm" onClick={() => setEditing('new')}><Plus /> New task</Button>} />
      <div className="grid grid-cols-3 gap-3">
        <StatCard label="Open" value={open.length} tone="blue" />
        <StatCard label="Overdue" value={overdue.length} tone={overdue.length ? 'red' : 'green'} />
        <StatCard label="Assigned to me" value={open.filter((t) => t.assigned_to === session?.user.id).length} tone="teal" />
      </div>
      <DataTable data={rows} isLoading={tasks.isLoading} error={tasks.error} onRetry={() => tasks.refetch()} columns={columns} rowKey={(t) => t.id}
        searchPlaceholder="Search tasks…" initialSort={{ key: 'due', dir: 'asc' }} onRowClick={canManage ? (t) => setEditing(t) : undefined}
        filters={[
          { key: 'priority', label: 'Priority', value: (t) => t.priority, options: options(PRIORITIES) },
          { key: 'type', label: 'Type', value: (t) => t.task_type, options: [{ value: 'task', label: 'Tasks' }, { value: 'chore', label: 'Chores' }] },
          { key: 'assignee', label: 'Assignee', value: (t) => t.assigned_to ?? '__none', options: [{ value: '__none', label: 'Unassigned' }, ...admins.map((a) => ({ value: a.id, label: a.full_name ?? a.email }))] },
        ]}
        toolbar={
          <Select value={scope} onValueChange={(v) => setScope(v as typeof scope)}>
            <SelectTrigger className="h-9 w-36"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="open">Open tasks</SelectItem><SelectItem value="mine">My open tasks</SelectItem><SelectItem value="all">All incl. done</SelectItem></SelectContent>
          </Select>
        }
        empty={<EmptyState icon={ListChecks} title="No tasks" description="Create tasks and recurring chores for the house." />} />
      <FormDialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)} title={editing === 'new' ? 'New task' : 'Edit task'} wide fields={fields} schema={schema}
        onSubmit={(v) => save.mutateAsync(v)}
        defaultValues={editing && editing !== 'new' ? { ...editing, assigned_to: editing.assigned_to ?? '__none', room_id: editing.room_id ?? '__none' }
          : { title: '', task_type: 'task', priority: 'medium', status: 'todo', assigned_to: '__none', room_id: '__none', due_date: todayISO(), recurrence: 'none', recurrence_interval: '1', description: '' }} />
      <ConfirmDialog open={Boolean(deleting)} onOpenChange={(o) => !o && setDeleting(null)} title="Delete task?" destructive confirmLabel="Delete" onConfirm={() => remove.mutateAsync(deleting!)} />
    </div>
  )
}
