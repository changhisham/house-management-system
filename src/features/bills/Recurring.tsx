import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { format } from 'date-fns'
import { CalendarClock, Loader2, MoreHorizontal, Pause, Pencil, Play, Plus, Repeat, SkipForward, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { Section } from '@/components/common/PageHeader'
import { ColorDot, Money, StatusBadge } from '@/components/common/display'
import { EmptyState, LoadingState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { parseDate } from '@/lib/dates'
import { isValidMoneyInput, parseMoneyInput } from '@/lib/money'
import type { RecurringBill, RecurringRun } from '@/lib/types'
import { useAwaitingRuns, useCategories, useFinanceRpc, useRecurringBills } from '@/features/finance/api'
import { CategorySelect, Field, MoneyInput } from '@/features/finance/forms'
import { SplitEditor, buildSplitPayload, initialSplitState, type SplitState } from '@/features/finance/SplitEditor'

const monthLabel = (iso: string) => format(parseDate(iso)!, 'MMMM yyyy')
const SAMPLE_CENTS = 10000

export interface RecurringPrefill {
  category_id?: string
  title?: string
  provider?: string | null
  amount?: string | null
  split?: Array<{ member_id: string; share_amount: string | number; percent_bp: number | null }>
  split_method?: 'equal' | 'percentage' | 'custom'
}

/** Set up (or edit) a bill that comes every month. */
export function RecurringBillForm({ open, onOpenChange, template, prefill }: { open: boolean; onOpenChange: (o: boolean) => void; template?: RecurringBill; prefill?: RecurringPrefill }) {
  const { householdId, members } = useHousehold()
  const categories = useCategories('bill')
  const [v, setV] = useState({ category: '', title: '', provider: '', varies: false, amount: '', dueDay: '20', start: 'this' })
  const [split, setSplit] = useState<SplitState>(() => initialSplitState(members))
  const [error, setError] = useState<string | null>(null)
  const create = useFinanceRpc<Record<string, unknown>, string>('create_recurring_bill', 'Repeating bill set up')
  const update = useFinanceRpc<Record<string, unknown>>('update_recurring_bill', 'Repeating bill updated. Applies from the next one.')

  useEffect(() => {
    if (!open) return
    setError(null)
    if (template) {
      setV({ category: template.category_id, title: template.title, provider: template.provider ?? '', varies: template.amount === null, amount: template.amount === null ? '' : String(template.amount), dueDay: String(template.due_day), start: 'this' })
      const existing = template.members.map((id, i) => ({ member_id: id, share_amount: template.split_method === 'custom' ? (template.split_values?.[i] ?? 0) : 0, percent_bp: template.split_method === 'percentage' ? (template.split_values?.[i] ?? null) : null }))
      setSplit(initialSplitState(members, template.split_method, existing))
    } else {
      setV({ category: prefill?.category_id ?? '', title: prefill?.title ?? '', provider: prefill?.provider ?? '', varies: !prefill?.amount, amount: prefill?.amount ?? '', dueDay: '20', start: 'next' })
      setSplit(initialSplitState(members, prefill?.split_method ?? 'equal', prefill?.split))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const amountCents = !v.varies && v.amount && isValidMoneyInput(v.amount) ? parseMoneyInput(v.amount) : null
  const previewCents = v.varies ? SAMPLE_CENTS : amountCents
  const busy = create.isPending || update.isPending

  const submit = async () => {
    const dueDay = Number(v.dueDay)
    if (!v.category) return setError('Choose a category.')
    if (!v.title.trim()) return setError('Name the bill, e.g. “TNB” or “Unifi”.')
    if (!v.varies && !amountCents) return setError('Enter the monthly amount, or turn on “Amount changes every month”.')
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) return setError('The due day must be between 1 and 28.')
    if (v.varies && split.method === 'custom') return setError('Custom amounts need a fixed amount. Use “Equally” or “By %” for bills that vary.')
    const p = buildSplitPayload(previewCents, members, split)
    if (!p.ok) return setError(p.error)
    setError(null)
    const common = { p_category: v.category, p_title: v.title.trim(), p_split_method: p.method, p_members: p.members, p_values: p.values, p_amount: v.varies ? null : v.amount, p_provider: v.provider.trim() || null, p_due_day: dueDay }
    try {
      if (template) await update.mutateAsync({ p_template: template.id, ...common })
      else {
        const now = new Date()
        const start = v.start === 'this' ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(now.getFullYear(), now.getMonth() + 1, 1)
        await create.mutateAsync({ p_household: householdId, ...common, p_start_month: format(start, 'yyyy-MM-dd') })
      }
      onOpenChange(false)
    } catch {
      /* toast shown */
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{template ? 'Edit repeating bill' : 'Repeat a bill every month'}</DialogTitle>
          <DialogDescription>Set it up once. Fixed amounts are added automatically each month; for bills that vary you just enter the amount when it arrives.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Category"><CategorySelect categories={categories.data ?? []} value={v.category} onChange={(c) => setV({ ...v, category: c })} /></Field>
          <Field label="Name" hint="The month is added automatically, e.g. “TNB December 2026”."><Input value={v.title} maxLength={100} placeholder="e.g. TNB" onChange={(e) => setV({ ...v, title: e.target.value })} /></Field>
          <Field label="Provider (optional)"><Input value={v.provider} maxLength={80} placeholder="e.g. Tenaga Nasional" onChange={(e) => setV({ ...v, provider: e.target.value })} /></Field>
          <Field label="Due on day" hint="Of each month (1–28)"><Input inputMode="numeric" className="tabular" value={v.dueDay} onChange={(e) => setV({ ...v, dueDay: e.target.value.replace(/\D/g, '').slice(0, 2) })} /></Field>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2.5 sm:col-span-2">
            <span><span className="block text-sm font-medium">Amount changes every month</span><span className="block text-xs text-muted-foreground">Like electricity or water. You’ll be asked for the amount each month.</span></span>
            <Switch checked={v.varies} onCheckedChange={(c) => setV({ ...v, varies: c })} />
          </label>
          {!v.varies && <Field label="Monthly amount"><MoneyInput value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} /></Field>}
          {!template && (
            <Field label="Starting">
              <div className="flex gap-2">
                {(['this', 'next'] as const).map((s) => (
                  <Button key={s} type="button" variant={v.start === s ? 'secondary' : 'outline'} className="flex-1" onClick={() => setV({ ...v, start: s })} aria-pressed={v.start === s}>
                    {s === 'this' ? 'This month' : 'Next month'}
                  </Button>
                ))}
              </div>
            </Field>
          )}
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">How it’s shared {v.varies && <span className="font-normal text-muted-foreground">(preview for {`RM ${(SAMPLE_CENTS / 100).toFixed(2)}`})</span>}</h3>
          <SplitEditor members={members} totalCents={previewCents} state={split} onChange={setSplit} />
        </div>
        {error && <p className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy && <Loader2 className="animate-spin" />} {template ? 'Save' : 'Set up'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Enter this month's amount for a varying bill. */
function EnterAmountDialog({ run, template, onClose }: { run: RecurringRun | null; template?: RecurringBill; onClose: () => void }) {
  const navigate = useNavigate()
  const [amount, setAmount] = useState('')
  const [lastId, setLastId] = useState<string | null>(null)
  const complete = useFinanceRpc<Record<string, unknown>, string>('complete_recurring_run', 'Bill added with the usual split', (id) => navigate(`/bills/${id}`))
  if (run && run.id !== lastId) {
    setLastId(run.id)
    setAmount('')
  }
  const valid = Boolean(amount) && isValidMoneyInput(amount) && parseMoneyInput(amount) > 0
  return (
    <Dialog open={Boolean(run)} onOpenChange={(o) => !o && !complete.isPending && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{template?.title} · {run && monthLabel(run.period_month)}</DialogTitle>
          <DialogDescription>{run?.note ?? 'Enter the amount on the bill. It’s split the usual way and due on the usual day.'}</DialogDescription>
        </DialogHeader>
        <Field label="Amount"><MoneyInput value={amount} autoFocus onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && valid && complete.mutateAsync({ p_run: run!.id, p_amount: amount }).then(onClose).catch(() => undefined)} /></Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={complete.isPending}>Cancel</Button>
          <Button disabled={!valid || complete.isPending} onClick={() => complete.mutateAsync({ p_run: run!.id, p_amount: amount }).then(onClose).catch(() => undefined)}>{complete.isPending && <Loader2 className="animate-spin" />} Add bill</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** "Bills to enter": varying bills waiting for this month's amount. Used on Bills and the dashboard. */
export function BillsToEnter({ compact }: { compact?: boolean }) {
  const runs = useAwaitingRuns()
  const templates = useRecurringBills()
  const online = useOnline()
  const [entering, setEntering] = useState<RecurringRun | null>(null)
  const [skipping, setSkipping] = useState<RecurringRun | null>(null)
  const skip = useFinanceRpc<Record<string, unknown>>('skip_recurring_run', 'Skipped this month')
  const byId = new Map((templates.data ?? []).map((t) => [t.id, t]))
  const list = runs.data ?? []
  if (!list.length) return null
  return (
    <Section title={`Bills to enter · ${list.length}`} description={compact ? undefined : 'These repeat monthly but the amount changes. Add it when the bill arrives.'}>
      <ul className="divide-y rounded-xl border border-warning/30 bg-card">
        {list.map((r) => {
          const t = byId.get(r.recurring_bill_id)
          return (
            <li key={r.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
              {t && <ColorDot color={t.category_color} />}
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{t?.title ?? 'Repeating bill'} · {monthLabel(r.period_month)}</p>
                <p className="truncate text-xs text-muted-foreground">{r.note ?? `Due on the ${t?.due_day ?? '—'}${t?.provider ? ` · ${t.provider}` : ''}`}</p>
              </div>
              {!compact && <Button size="sm" variant="ghost" disabled={!online} onClick={() => setSkipping(r)}><SkipForward /> Skip</Button>}
              <Button size="sm" disabled={!online} onClick={() => setEntering(r)}>Enter amount</Button>
            </li>
          )
        })}
      </ul>
      <EnterAmountDialog run={entering} template={entering ? byId.get(entering.recurring_bill_id) : undefined} onClose={() => setEntering(null)} />
      <ConfirmDialog open={Boolean(skipping)} onOpenChange={(o) => !o && setSkipping(null)} title="Skip this month?" description="No bill is added for this month. Next month carries on as usual." confirmLabel="Skip" requireReason reasonLabel="Why? e.g. the landlord paid this one" onConfirm={(note) => skip.mutateAsync({ p_run: skipping!.id, p_note: note })} />
    </Section>
  )
}

function TemplateCard({ t, onEdit }: { t: RecurringBill; onEdit: () => void }) {
  const { memberName, isOwner } = useHousehold()
  const { session } = useAuth()
  const online = useOnline()
  const [deleting, setDeleting] = useState(false)
  const toggle = useFinanceRpc<Record<string, unknown>>('set_recurring_active', (_r, v) => (v.p_active ? 'Resumed' : 'Paused'))
  const remove = useFinanceRpc<Record<string, unknown>>('delete_recurring_bill', 'Repeating bill deleted. Bills already added are kept.')
  const splitText = t.split_method === 'equal' ? `Split equally · ${t.members.length} people` : t.split_method === 'percentage' ? t.members.map((m, i) => `${memberName(m)} ${((t.split_values?.[i] ?? 0) / 100).toFixed(0)}%`).join(' · ') : 'Custom amounts'
  return (
    <Card className={t.is_active ? 'gap-3 p-4' : 'gap-3 p-4 opacity-65'}>
      <div className="flex items-start gap-3">
        <span className="mt-1"><ColorDot color={t.category_color} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold">{t.title}</h3>
            {!t.is_active && <StatusBadge status="paused" label="Paused" tone="gray" />}
            {t.awaiting_count > 0 && <StatusBadge status="awaiting" label={`${t.awaiting_count} to enter`} tone="amber" />}
          </div>
          <p className="text-xs text-muted-foreground">{[t.category_name, t.provider].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="text-right">
          {t.amount !== null ? <Money value={t.amount} className="font-semibold" /> : <span className="text-sm font-medium text-muted-foreground">Varies</span>}
          <p className="text-xs text-muted-foreground">monthly</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="size-8" disabled={!online} aria-label={`Options for ${t.title}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit}><Pencil /> Edit</DropdownMenuItem>
            <DropdownMenuItem onClick={() => toggle.mutate({ p_template: t.id, p_active: !t.is_active })}>{t.is_active ? <><Pause /> Pause</> : <><Play /> Resume</>}</DropdownMenuItem>
            {(isOwner || t.created_by === session?.user.id) && (<><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}><Trash2 /> Delete</DropdownMenuItem></>)}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1"><CalendarClock className="size-3.5" /> Due on the {t.due_day}</span>
        <span>{splitText}</span>
        {t.is_active && <span>Next: {monthLabel(t.next_month)}</span>}
      </div>
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title={`Delete “${t.title}”?`} description="It stops repeating. Bills it already added stay as they are." confirmLabel="Delete" destructive onConfirm={() => remove.mutateAsync({ p_template: t.id })} />
    </Card>
  )
}

/** The "Repeating" tab on the Bills page. */
export function RepeatingBills() {
  const templates = useRecurringBills()
  const online = useOnline()
  const [form, setForm] = useState<{ open: boolean; template?: RecurringBill }>({ open: false })
  return (
    <div className="space-y-6">
      <BillsToEnter />
      <Section title="Repeating bills" actions={<Button size="sm" onClick={() => setForm({ open: true })} disabled={!online}><Plus /> Repeat a bill</Button>}>
        {templates.isLoading ? <LoadingState rows={2} /> : !templates.data?.length ? (
          <EmptyState icon={Repeat} title="Nothing repeating yet" description="Set up TNB, water, internet or sewerage once, and HomeBase adds each month’s bill for you." action={<Button onClick={() => setForm({ open: true })} disabled={!online}><Plus /> Repeat a bill</Button>} />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">{templates.data.map((t) => <TemplateCard key={t.id} t={t} onEdit={() => setForm({ open: true, template: t })} />)}</div>
        )}
      </Section>
      <RecurringBillForm open={form.open} onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))} template={form.template} />
    </div>
  )
}
