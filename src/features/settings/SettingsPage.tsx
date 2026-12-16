import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useTheme } from 'next-themes'
import { Archive, ArchiveRestore, Check, ChevronLeft, Loader2, LogOut, Monitor, Moon, Plus, Sun, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { formatMoney, toCents } from '@/lib/money'
import { NavRowGroup } from '@/components/common/NavRows'
import { openMoreSheet } from '@/components/layout/MoreSheet'
import { SETTINGS_SECTIONS, settingsPath, type SettingsSection } from './sections'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { useAuth } from '@/hooks/useAuth'
import { useHousehold } from '@/hooks/useHousehold'
import { useMut, rpc } from '@/hooks/useData'
import { useOnline } from '@/hooks/useOnline'
import { supabase, unwrap } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import type { Category } from '@/lib/types'
import { useCategories } from '@/features/finance/api'
import { Field, OptionSelect } from '@/features/finance/forms'
import { NotificationSettings } from '@/features/notifications/NotificationSettings'
import { SecuritySettings } from './SecuritySettings'

const SCREENS: Record<SettingsSection, () => React.JSX.Element> = {
  profile: ProfileSettings,
  security: SecuritySettings,
  household: HouseholdSettingsTab,
  money: MoneySettings,
  reminders: ReminderSettings,
  notifications: NotificationSettings,
  categories: CategorySettings,
  appearance: Appearance,
}

/** /settings is a menu; /settings?tab=<section> shows just that one screen. */
export default function SettingsPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const section = SETTINGS_SECTIONS.find((x) => x.value === params.get('tab'))
  if (!section) {
    return (
      <>
        <PageHeader title="Settings" description="Your profile, your house, money, chores and reminders." />
        <div className="max-w-2xl space-y-6">
          <NavRowGroup rows={SETTINGS_SECTIONS.map((x) => ({ to: settingsPath(x.value), label: x.label, description: x.description, icon: x.icon }))} />
        </div>
      </>
    )
  }
  const Screen = SCREENS[section.value]
  return (
    <>
      {/* Phones: one compact row. Back returns to where you were, with More open (settings live there). */}
      <div className="mb-4 flex items-center gap-2 md:hidden">
        <Button variant="ghost" size="icon" className="-ml-2 size-9 rounded-full" aria-label="Back to More" onClick={() => {
          if (location.key !== 'default') navigate(-1)
          else navigate('/')
          openMoreSheet()
        }}>
          <ChevronLeft className="size-5" />
        </Button>
        <h1 className="text-xl font-semibold tracking-tight">{section.label}</h1>
      </div>
      {/* Wider screens: back to the Settings menu, with a full header. */}
      <div className="hidden md:block">
        <Link to="/settings" className="-ml-1 mb-3 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" /> Settings
        </Link>
        <PageHeader title={section.label} description={section.description} />
      </div>
      <Screen />
    </>
  )
}

function ProfileSettings() {
  const { profile, refreshProfile } = useAuth()
  const { refetch } = useHousehold()
  const online = useOnline()
  const [form, setForm] = useState({ full_name: '', display_name: '', phone: '' })
  useEffect(() => {
    if (profile) setForm({ full_name: profile.full_name ?? '', display_name: profile.display_name ?? '', phone: profile.phone ?? '' })
  }, [profile])
  const phoneInvalid = Boolean(form.phone) && !/^[+\d][\d\s-]{6,19}$/.test(form.phone)
  const save = useMut(
    async () =>
      unwrap(await supabase.from('profiles').update({ full_name: form.full_name.trim() || null, display_name: form.display_name.trim() || null, phone: form.phone.trim() || null }).eq('id', profile!.id)),
    { success: 'Profile saved', invalidate: [['household']], onSuccess: () => { refreshProfile(); refetch() } },
  )
  return (
    <Card className="max-w-xl gap-4 p-5">
      <Field label="Full name"><Input value={form.full_name} maxLength={120} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></Field>
      <Field label="Short name" hint="What housemates see on balances and bills, e.g. “Ben”."><Input value={form.display_name} maxLength={40} onChange={(e) => setForm({ ...form, display_name: e.target.value })} /></Field>
      <Field label="Phone (optional)" error={phoneInvalid ? 'Enter a valid phone number, e.g. +60 12-345 6789' : undefined}><Input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+60 12-345 6789" /></Field>
      <Field label="Email"><Input value={profile?.email ?? ''} disabled /></Field>
      <Button className="self-start" onClick={() => save.mutate(undefined)} disabled={!online || save.isPending || phoneInvalid}>{save.isPending && <Loader2 className="animate-spin" />} Save profile</Button>
    </Card>
  )
}

function HouseholdSettingsTab() {
  const { household, householdId, isOwner, me, refetch } = useHousehold()
  const online = useOnline()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [leaving, setLeaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmName, setConfirmName] = useState('')
  useEffect(() => {
    setName(household?.name ?? '')
    setAddress(household?.address ?? '')
  }, [household])
  const save = useMut(async () => unwrap(await supabase.from('households').update({ name: name.trim(), address: address.trim() || null }).eq('id', householdId)), { success: 'House details saved', invalidate: [['household']], onSuccess: refetch })
  const leave = useMut(() => rpc('leave_household', { p_household: householdId }), { success: 'You have left the house', invalidate: [['household']], onSuccess: () => navigate('/welcome') })
  const del = useMut(() => rpc('delete_household', { p_household: householdId, p_confirm_name: confirmName }), { success: 'House deleted', invalidate: [['household']], onSuccess: () => navigate('/welcome') })

  return (
    <div className="max-w-xl space-y-5">
      <Card className="gap-4 p-5">
        <Field label="House name"><Input value={name} maxLength={80} disabled={!isOwner} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Address"><Input value={address} maxLength={300} disabled={!isOwner} onChange={(e) => setAddress(e.target.value)} /></Field>
        <Field label="Currency"><Input value="MYR (RM)" disabled /></Field>
        {isOwner ? (
          <Button className="self-start" onClick={() => save.mutate(undefined)} disabled={!online || save.isPending || !name.trim()}>{save.isPending && <Loader2 className="animate-spin" />} Save</Button>
        ) : (
          <p className="text-xs text-muted-foreground">Only the house owner can change these.</p>
        )}
      </Card>
      <Card className="gap-3 border-destructive/30 p-5">
        <h3 className="text-sm font-semibold text-destructive">Danger zone</h3>
        {me?.role !== 'owner' && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">Leave this house. Your history stays so balances remain correct.</p>
            <Button variant="outline" onClick={() => setLeaving(true)} disabled={!online}><LogOut /> Leave house</Button>
          </div>
        )}
        {isOwner && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">Delete the house and all its records for everyone. To leave instead, make someone else the owner first.</p>
            <Button variant="destructive" onClick={() => setDeleting(true)} disabled={!online}><Trash2 /> Delete house</Button>
          </div>
        )}
      </Card>
      <ConfirmDialog open={leaving} onOpenChange={setLeaving} title="Leave this house?" description="You’ll lose access straight away. Settle any balances with your housemates first." confirmLabel="Leave" destructive onConfirm={() => leave.mutateAsync(undefined)} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={(o) => { setDeleting(o); if (!o) setConfirmName('') }}
        title="Delete the whole house?"
        description="This permanently removes every bill, expense, rent month, repayment and file for all housemates. It cannot be undone."
        confirmLabel="Delete forever"
        destructive
        onConfirm={() => del.mutateAsync(undefined)}
      >
        <Field label={`Type “${household?.name}” to confirm`}><Input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} /></Field>
      </ConfirmDialog>
    </div>
  )
}

function MoneySettings() {
  const { settings, householdId, isOwner, refetch, members, memberName } = useHousehold()
  const online = useOnline()
  const navigate = useNavigate()
  const [s, setS] = useState({ rent_due_day: '1', default_split_method: 'equal', auto_rent: false, collector: '' })
  useEffect(() => {
    if (settings) setS({ rent_due_day: String(settings.rent_due_day), default_split_method: settings.default_split_method, auto_rent: settings.auto_rent, collector: settings.rent_collector_member_id ?? '' })
  }, [settings])
  const sharers = members.filter((m) => toCents(m.default_rent_contribution) > 0)
  const totalCents = sharers.reduce((a, m) => a + toCents(m.default_rent_contribution), 0)
  const autoProblem = s.auto_rent ? (!s.collector ? 'Choose who collects the rent.' : totalCents === 0 ? 'Set everyone’s usual rent share on the Housemates page first.' : null) : null
  const due = Number(s.rent_due_day)
  const invalid = !Number.isInteger(due) || due < 1 || due > 28
  const save = useMut(
    async () => unwrap(await supabase.from('household_settings').update({ rent_due_day: due, default_split_method: s.default_split_method, auto_rent: s.auto_rent, rent_collector_member_id: s.collector || null }).eq('household_id', householdId)),
    { success: 'Settings saved', invalidate: [['household']], onSuccess: refetch },
  )
  return (
    <Card className="max-w-xl gap-4 p-5">
      <Field label="Rent due day" hint="Day of the month (1–28) used for new rent months."><Input type="number" min={1} max={28} value={s.rent_due_day} disabled={!isOwner} onChange={(e) => setS({ ...s, rent_due_day: e.target.value })} /></Field>
      <Field label="Default split for bills & expenses">
        <OptionSelect options={[{ value: 'equal', label: 'Equally' }, { value: 'percentage', label: 'By percentage' }, { value: 'custom', label: 'Custom amounts' }]} value={s.default_split_method} onChange={(v) => isOwner && setS({ ...s, default_split_method: v })} />
      </Field>
      <div className="space-y-3 rounded-lg border p-3">
        <label className="flex cursor-pointer items-center justify-between gap-3">
          <span>
            <span className="block text-sm font-medium">Set up each month’s rent automatically</span>
            <span className="block text-xs text-muted-foreground">On the 1st, from everyone’s usual share. A month you void isn’t recreated.</span>
          </span>
          <Switch checked={s.auto_rent} disabled={!isOwner} onCheckedChange={(c) => setS({ ...s, auto_rent: c })} />
        </label>
        {s.auto_rent && (
          <>
            <Field label="Who collects the rent and pays the landlord?">
              <OptionSelect options={members.map((x) => ({ value: x.id, label: memberName(x.id) }))} value={s.collector} placeholder="Choose a housemate" onChange={(v) => isOwner && setS({ ...s, collector: v })} />
            </Field>
            <div className="rounded-md bg-muted/40 p-2.5 text-xs">
              {totalCents > 0 ? (
                <>Monthly total <strong className="text-foreground">{formatMoney(totalCents)}</strong>: {sharers.map((x) => memberName(x.id) + ' ' + formatMoney(toCents(x.default_rent_contribution))).join(' · ')}</>
              ) : (
                <>Nobody has a usual rent share yet.</>
              )}{' '}
              <button type="button" className="text-primary hover:underline" onClick={() => navigate('/members')}>Edit shares</button>
            </div>
            {autoProblem && <p className="text-xs text-warning">{autoProblem}</p>}
          </>
        )}
      </div>
      {isOwner ? (
        <Button className="self-start" onClick={() => save.mutate(undefined)} disabled={!online || save.isPending || invalid || Boolean(autoProblem)}>{save.isPending && <Loader2 className="animate-spin" />} Save</Button>
      ) : (
        <p className="text-xs text-muted-foreground">Only the house owner can change these.</p>
      )}
    </Card>
  )
}

function ReminderSettings() {
  const { settings, householdId, isOwner, refetch } = useHousehold()
  const online = useOnline()
  const navigate = useNavigate()
  const [s, setS] = useState({ chore_reminder_days: '1', reminder_days_before: '3', week_starts_on: '1' })
  useEffect(() => {
    if (settings) setS({ chore_reminder_days: String(settings.chore_reminder_days), reminder_days_before: String(settings.reminder_days_before), week_starts_on: String(settings.week_starts_on) })
  }, [settings])
  const chore = Number(s.chore_reminder_days)
  const bill = Number(s.reminder_days_before)
  const invalid = !Number.isInteger(chore) || chore < 0 || chore > 14 || !Number.isInteger(bill) || bill < 0 || bill > 30
  const save = useMut(
    async () => unwrap(await supabase.from('household_settings').update({ chore_reminder_days: chore, reminder_days_before: bill, week_starts_on: Number(s.week_starts_on) }).eq('household_id', householdId)),
    { success: 'Settings saved', invalidate: [['household']], onSuccess: refetch },
  )
  return (
    <Card className="max-w-xl gap-4 p-5">
      <Field label="Remind about chores (days before due)" hint="The default for chores and rotations. Each one can override it. 0 = on the day."><Input type="number" min={0} max={14} value={s.chore_reminder_days} disabled={!isOwner} onChange={(e) => setS({ ...s, chore_reminder_days: e.target.value })} /></Field>
      <Field label="Remind about bills & rent (days before due)" hint="Unpaid bills and rent due this soon show in the reminders bell and are highlighted on the dashboard."><Input type="number" min={0} max={30} value={s.reminder_days_before} disabled={!isOwner} onChange={(e) => setS({ ...s, reminder_days_before: e.target.value })} /></Field>
      <Field label="Calendar weeks start on">
        <OptionSelect options={[{ value: '1', label: 'Monday' }, { value: '0', label: 'Sunday' }]} value={s.week_starts_on} onChange={(v) => isOwner && setS({ ...s, week_starts_on: v })} />
      </Field>
      {isOwner ? (
        <Button className="self-start" onClick={() => save.mutate(undefined)} disabled={!online || save.isPending || invalid}>{save.isPending && <Loader2 className="animate-spin" />} Save</Button>
      ) : (
        <p className="text-xs text-muted-foreground">Only the house owner can change these.</p>
      )}
      <div className="flex items-center justify-between gap-3 border-t pt-4 text-sm">
        <span className="text-muted-foreground">Chore rotations (who takes turns, how often) are managed on the Chores page.</span>
        <Button size="sm" variant="outline" onClick={() => navigate('/chores?tab=rotations')}>Manage rotations</Button>
      </div>
    </Card>
  )
}

const CAT_COLORS = ['#fbbf24', '#60a5fa', '#a78bfa', '#34d399', '#fb923c', '#f472b6', '#22d3ee', '#94a3b8']

function CategorySettings() {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <CategoryList kind="bill" title="Bill categories" />
      <CategoryList kind="expense" title="Expense categories" />
    </div>
  )
}

function CategoryList({ kind, title }: { kind: 'bill' | 'expense'; title: string }) {
  const { householdId } = useHousehold()
  const { session } = useAuth()
  const online = useOnline()
  const cats = useCategories(kind, true)
  const table = kind === 'bill' ? 'bill_categories' : 'expense_categories'
  const [name, setName] = useState('')
  const [color, setColor] = useState(CAT_COLORS[0])
  const key = [['categories', householdId, kind]]
  const add = useMut(async () => unwrap(await supabase.from(table).insert({ household_id: householdId, name: name.trim(), color, sort_order: (cats.data?.length ?? 0) + 1, created_by: session!.user.id })), { success: 'Category added', invalidate: key, onSuccess: () => setName('') })
  const toggle = useMut(async (c: Category) => unwrap(await supabase.from(table).update({ is_archived: !c.is_archived }).eq('id', c.id)), { invalidate: key })
  const rename = useMut(async (v: { id: string; name: string }) => unwrap(await supabase.from(table).update({ name: v.name }).eq('id', v.id)), { invalidate: key, success: 'Renamed' })

  return (
    <Card className="gap-3 p-5">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul className="divide-y rounded-xl border">
        {(cats.data ?? []).map((c) => (
          <li key={c.id} className={cn('flex items-center gap-2 px-3 py-2', c.is_archived && 'opacity-50')}>
            <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />
            <Input
              defaultValue={c.name}
              className="h-8 flex-1 border-transparent bg-transparent px-1 shadow-none focus-visible:border-input"
              maxLength={40}
              disabled={!online}
              onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.name) rename.mutate({ id: c.id, name: v }); else e.target.value = c.name }}
              aria-label={`Rename ${c.name}`}
            />
            <Button size="icon-sm" variant="ghost" onClick={() => toggle.mutate(c)} disabled={!online} aria-label={c.is_archived ? 'Restore' : 'Archive'} title={c.is_archived ? 'Restore' : 'Archive (hidden from new entries; history kept)'}>
              {c.is_archived ? <ArchiveRestore /> : <Archive />}
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <div className="flex items-center gap-1">
          {CAT_COLORS.slice(0, 4).map((c) => (
            <button key={c} type="button" onClick={() => setColor(c)} className="size-5 rounded-full" style={{ backgroundColor: c, boxShadow: color === c ? `0 0 0 2px var(--background), 0 0 0 3px ${c}` : undefined }} aria-label={`Colour ${c}`} />
          ))}
        </div>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New category" maxLength={40} className="h-9" onKeyDown={(e) => e.key === 'Enter' && name.trim() && add.mutate(undefined)} />
        <Button size="sm" onClick={() => add.mutate(undefined)} disabled={!online || !name.trim() || add.isPending}><Plus /> Add</Button>
      </div>
    </Card>
  )
}

function Appearance() {
  const { theme, setTheme } = useTheme()
  const options = [
    { value: 'light', label: 'Light', icon: Sun },
    { value: 'dark', label: 'Dark', icon: Moon },
    { value: 'system', label: 'Match device', icon: Monitor },
  ]
  return (
    <Card className="max-w-xl gap-3 p-5">
      <h3 className="text-sm font-semibold">Theme</h3>
      <div className="grid grid-cols-3 gap-2">
        {options.map((o) => (
          <button key={o.value} type="button" onClick={() => setTheme(o.value)} className={cn('flex flex-col items-center gap-2 rounded-xl border p-4 text-sm font-medium transition-colors', theme === o.value ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted')} aria-pressed={theme === o.value}>
            <o.icon className="size-5" /> {o.label}
            {theme === o.value && <Check className="size-3.5" />}
          </button>
        ))}
      </div>
    </Card>
  )
}
