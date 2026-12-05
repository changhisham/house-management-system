import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTheme } from 'next-themes'
import { z } from 'zod'
import { Archive, DatabaseBackup, Loader2, Monitor, Moon, Pencil, Plus, Sun, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { ColorDot, KeyValue, StatusBadge } from '@/components/common/display'
import { FormDialog, type FieldDef } from '@/components/common/FormDialog'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { EmptyState, LoadingState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useLookups, useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { todayISO } from '@/lib/dates'
import { friendlyError } from '@/lib/errors'
import { titleCase } from '@/lib/format'
import { supabase, unwrap } from '@/lib/supabase'
import type { AllocationTemplate, BillCategory, ExpenseCategory, PaymentMethod, Property, SystemSetting } from '@/lib/types'
import { cn } from '@/lib/utils'
import { zText } from '@/lib/validation'
import { useBillCategories } from '../bills/BillForm'
import { useExpenseCategories } from '../expenses/ExpensesPage'
import { propertyFields, propertySchema } from '../properties/PropertyPage'

const slug = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'custom'
const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #14b8a6')

function CategoryList<T extends { id: string; name: string; color: string; is_active: boolean; property_id: string | null }>({
  title, items, loading, onAdd, onEdit, onToggle, canManage,
}: { title: string; items: T[]; loading: boolean; onAdd: () => void; onEdit: (c: T) => void; onToggle: (c: T) => void; canManage: (c: T | null) => boolean }) {
  return (
    <Section title={title} actions={canManage(null) && <Button size="xs" variant="outline" onClick={onAdd}><Plus /> Add</Button>}>
      {loading ? <LoadingState rows={3} /> : (
        <Card className="gap-0 divide-y p-0">
          {items.map((c) => (
            <div key={c.id} className={cn('flex items-center justify-between gap-3 px-4 py-2.5', !c.is_active && 'opacity-60')}>
              <span className="flex items-center gap-2 text-sm"><ColorDot color={c.color} />{c.name}<span className="text-xs text-muted-foreground">{c.property_id ? 'This property' : 'Default'}</span></span>
              {canManage(c) && <div className="flex items-center gap-2">
                <Switch checked={c.is_active} onCheckedChange={() => onToggle(c)} aria-label={`${c.name} active`} />
                <Button size="icon-sm" variant="ghost" onClick={() => onEdit(c)} aria-label="Edit"><Pencil /></Button>
              </div>}
            </div>
          ))}
        </Card>
      )}
    </Section>
  )
}

function TemplatesSection() {
  const { propertyId } = useProperty()
  const { rooms } = useLookups()
  const categories = useBillCategories()
  const [editing, setEditing] = useState<AllocationTemplate | 'new' | null>(null)
  const [deleting, setDeleting] = useState<AllocationTemplate | null>(null)
  const templates = useRows<AllocationTemplate>(['allocation_templates', propertyId], () => supabase.from('allocation_templates').select('*').eq('property_id', propertyId).order('name'))
  const schema = z.object({
    name: zText('Name', 80),
    description: z.string().optional().transform((v) => v || null),
    bill_category_id: z.string().optional().transform((v) => (v && v !== '__none' ? v : null)),
    method: z.enum(['equal', 'percentage', 'fixed']),
    proration: z.enum(['none', 'daily']),
    vacancy_policy: z.enum(['redistribute', 'owner_absorbs']),
    allow_owner_remainder: z.boolean(),
    is_active: z.boolean(),
    ...Object.fromEntries(rooms.map((r) => [`room_${r.id}`, z.string().optional().refine((v) => !v || /^\d+(\.\d{1,4})?$/.test(v), 'Enter a number')])),
  })
  const save = useMut(async (v: Record<string, unknown>) => {
    const room_values = rooms.map((r) => ({ room_id: r.id, value: v[`room_${r.id}`] ? Number(v[`room_${r.id}`]) : null })).filter((x) => x.value !== null)
    if (v.method === 'percentage' && room_values.reduce((a, x) => a + (x.value ?? 0), 0) > 100) throw new Error('Room percentages add up to more than 100%.')
    const row = { name: v.name, description: v.description, bill_category_id: v.bill_category_id, method: v.method, proration: v.proration, vacancy_policy: v.vacancy_policy, allow_owner_remainder: v.allow_owner_remainder, is_active: v.is_active, room_values }
    if (editing && editing !== 'new') unwrap(await supabase.from('allocation_templates').update(row).eq('id', editing.id).select().single())
    else unwrap(await supabase.from('allocation_templates').insert({ ...row, property_id: propertyId }).select().single())
  }, { invalidate: [['allocation_templates']], success: 'Template saved' })
  const remove = useMut(async (t: AllocationTemplate) => { const { error } = await supabase.from('allocation_templates').delete().eq('id', t.id); if (error) throw error }, { invalidate: [['allocation_templates']], success: 'Template deleted' })

  const fields: FieldDef[] = [
    { name: 'name', label: 'Template name', span: 2 },
    { name: 'method', label: 'Method', type: 'select', options: [{ value: 'equal', label: 'Equal shares (values = weights)' }, { value: 'percentage', label: 'Percentage per room' }, { value: 'fixed', label: 'Fixed amount per room (RM)' }] },
    { name: 'bill_category_id', label: 'Suggested for category', type: 'select', noneLabel: 'Any', options: (categories.data ?? []).map((c) => ({ value: c.id, label: c.name })) },
    { name: 'proration', label: 'Proration', type: 'select', options: [{ value: 'none', label: 'None' }, { value: 'daily', label: 'By days in residence' }] },
    { name: 'vacancy_policy', label: 'Vacant days', type: 'select', options: [{ value: 'redistribute', label: 'Shared by occupants' }, { value: 'owner_absorbs', label: 'Covered by owner/house' }] },
    { name: 'allow_owner_remainder', label: 'Allow owner/house remainder', type: 'switch' },
    { name: 'is_active', label: 'Active', type: 'switch' },
    ...rooms.map((r) => ({ name: `room_${r.id}`, label: `${r.name} value`, type: 'number' as const, inputMode: 'decimal' as const, description: 'Blank = default' })),
    { name: 'description', label: 'Description', type: 'textarea' },
  ]
  const defaults = editing && editing !== 'new'
    ? { ...editing, bill_category_id: editing.bill_category_id ?? '__none', ...Object.fromEntries(editing.room_values.map((rv) => [`room_${rv.room_id}`, String(rv.value)])) }
    : { name: '', method: 'equal', proration: 'daily', vacancy_policy: 'redistribute', allow_owner_remainder: false, is_active: true, bill_category_id: '__none' }

  return (
    <Section title="Allocation templates" description="Reusable split rules applied from the bill allocation screen." actions={<Button size="xs" variant="outline" onClick={() => setEditing('new')}><Plus /> New template</Button>}>
      {templates.isLoading ? <LoadingState rows={2} /> : !templates.data?.length ? <EmptyState title="No templates" className="py-6" /> : (
        <Card className="gap-0 divide-y p-0">
          {templates.data.map((t) => (
            <div key={t.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div><p className="text-sm font-medium">{t.name} {!t.is_active && <StatusBadge status="inactive" />}</p>
                <p className="text-xs text-muted-foreground">{titleCase(t.method)} · proration {t.proration} · {t.vacancy_policy === 'owner_absorbs' ? 'owner covers vacancy' : 'vacancy shared'}{t.room_values.length ? ` · ${t.room_values.length} room values` : ''}</p></div>
              <div className="flex gap-1">
                <Button size="icon-sm" variant="ghost" onClick={() => setEditing(t)} aria-label="Edit"><Pencil /></Button>
                <Button size="icon-sm" variant="ghost" onClick={() => setDeleting(t)} aria-label="Delete"><Trash2 /></Button>
              </div>
            </div>
          ))}
        </Card>
      )}
      <FormDialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)} title={editing === 'new' ? 'New allocation template' : 'Edit template'} wide fields={fields}
        schema={schema as unknown as z.ZodType<Record<string, unknown>>} defaultValues={defaults} onSubmit={(v) => save.mutateAsync(v)} />
      <ConfirmDialog open={Boolean(deleting)} onOpenChange={(o) => !o && setDeleting(null)} title="Delete template?" description="Allocations that used it keep their saved values." destructive confirmLabel="Delete" onConfirm={() => remove.mutateAsync(deleting!)} />
    </Section>
  )
}

const BACKUP_TABLES = ['properties', 'rooms', 'occupants', 'occupancies', 'occupant_contribution_rules', 'bills', 'bill_allocations', 'bill_allocation_lines', 'financial_adjustments',
  'payments', 'payment_allocations', 'credit_balances', 'expenses', 'contractors', 'maintenance_requests', 'maintenance_updates', 'assets', 'asset_maintenance', 'house_events',
  'event_reminders', 'tasks', 'documents', 'recurring_bill_rules', 'allocation_templates', 'bill_categories', 'expense_categories', 'payment_methods', 'system_settings']

function BackupSection() {
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      const out: Record<string, unknown[]> = {}
      for (const t of BACKUP_TABLES) {
        const rows: unknown[] = []
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase.from(t).select('*').range(from, from + 999)
          if (error) throw error
          rows.push(...data)
          if (data.length < 1000) break
        }
        out[t] = rows
      }
      const blob = new Blob([JSON.stringify({ app: 'HomeBase', exported_at: new Date().toISOString(), tables: out }, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `homebase-backup-${todayISO()}.json`
      a.click()
      URL.revokeObjectURL(a.href)
      toast.success('Backup downloaded')
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section title="Backup" description="Download a JSON snapshot of every record you can access. Store it securely — it contains personal and financial data.">
      <Card className="gap-3 p-5">
        <p className="text-sm text-muted-foreground">For disaster recovery, also enable Supabase daily backups / Point-in-Time Recovery on your project (see DEPLOYMENT.md). Uploaded files live in the private <code>documents</code> storage bucket.</p>
        <div><Button onClick={run} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <DatabaseBackup />} Download data backup</Button></div>
      </Card>
    </Section>
  )
}

export default function SettingsPage() {
  const { can } = useAuth()
  const { property, propertyId, properties, setPropertyId } = useProperty()
  const { theme, setTheme } = useTheme()
  const [params] = useSearchParams()
  const setup = params.get('setup') === '1' || !property
  const [newProperty, setNewProperty] = useState(setup && can('settings.manage'))
  const [archiving, setArchiving] = useState<Property | null>(null)
  const [cat, setCat] = useState<{ kind: 'bill' | 'expense'; item: BillCategory | ExpenseCategory | null } | null>(null)
  const [method, setMethod] = useState<PaymentMethod | 'new' | null>(null)
  const canSettings = can('settings.manage', propertyId)
  const billCats = useBillCategories()
  const expCats = useExpenseCategories()
  const methods = useRows<PaymentMethod>(['payment_methods'], () => supabase.from('payment_methods').select('*').order('sort_order'))
  const settings = useRows<SystemSetting>(['system_settings'], () => supabase.from('system_settings').select('*'))

  const createProperty = useMut(async (v: z.infer<typeof propertySchema>) => unwrap<Property>(await supabase.from('properties').insert(v).select().single()),
    { invalidate: [['properties']], success: 'Property created', onSuccess: (p) => setPropertyId(p.id) })
  const archive = useMut(async (p: Property) => { unwrap(await supabase.from('properties').update({ is_active: !p.is_active }).eq('id', p.id).select().single()) },
    { invalidate: [['properties']], success: 'Property updated' })
  const saveCat = useMut(async (v: { name: string; color: string }) => {
    const table = cat!.kind === 'bill' ? 'bill_categories' : 'expense_categories'
    if (cat!.item) unwrap(await supabase.from(table).update(v).eq('id', cat!.item.id).select().single())
    else unwrap(await supabase.from(table).insert({ ...v, code: `${slug(v.name)}_${Date.now().toString(36)}`, property_id: propertyId, sort_order: 200 }).select().single())
  }, { invalidate: [['bill_categories'], ['expense_categories']], success: 'Category saved' })
  const toggleCat = useMut(async ({ kind, item }: { kind: 'bill' | 'expense'; item: BillCategory | ExpenseCategory }) => {
    unwrap(await supabase.from(kind === 'bill' ? 'bill_categories' : 'expense_categories').update({ is_active: !item.is_active }).eq('id', item.id).select().single())
  }, { invalidate: [['bill_categories'], ['expense_categories']] })
  const saveMethod = useMut(async (v: { name: string; is_active: boolean }) => {
    if (method && method !== 'new') unwrap(await supabase.from('payment_methods').update(v).eq('code', method.code).select().single())
    else unwrap(await supabase.from('payment_methods').insert({ ...v, code: slug(v.name), sort_order: 80 }).select().single())
  }, { invalidate: [['payment_methods']], success: 'Payment method saved' })
  const saveSetting = useMut(async ({ key, value }: { key: string; value: unknown }) => {
    const existing = settings.data?.find((s) => s.key === key && s.property_id === null)
    if (existing) unwrap(await supabase.from('system_settings').update({ value }).eq('id', existing.id).select())
    else unwrap(await supabase.from('system_settings').insert({ key, value, property_id: null }).select())
  }, { invalidate: [['system_settings']], success: 'Setting saved' })
  const setting = (k: string) => settings.data?.find((s) => s.key === k && s.property_id === null)?.value

  const globalManage = (c: { property_id: string | null } | null) => (c?.property_id ? can('settings.manage', c.property_id) : can('settings.manage') && (c === null || canSettings))

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Property, categories, payment methods, allocation templates, appearance and system." />
      <Tabs defaultValue={setup ? 'property' : canSettings ? 'property' : 'appearance'}>
        <TabsList className="w-full justify-start overflow-x-auto">
          {canSettings || setup ? <TabsTrigger value="property">Property</TabsTrigger> : null}
          {canSettings && <TabsTrigger value="categories">Categories</TabsTrigger>}
          {canSettings && <TabsTrigger value="payments">Payment methods</TabsTrigger>}
          {canSettings && <TabsTrigger value="templates">Allocation templates</TabsTrigger>}
          <TabsTrigger value="appearance">Appearance</TabsTrigger>
          {canSettings && <TabsTrigger value="backup">Backup</TabsTrigger>}
          {canSettings && <TabsTrigger value="system">System</TabsTrigger>}
        </TabsList>

        <TabsContent value="property" className="mt-4 space-y-4">
          {setup && <Card className="border-primary/40 bg-primary/5 p-4 text-sm">Welcome to HomeBase. Create your first property to get started — you can add rooms and occupants next.</Card>}
          <Section title="Properties" description="HomeBase supports multiple properties. Archived properties stay in reports and history." actions={can('settings.manage') && <Button size="xs" variant="outline" onClick={() => setNewProperty(true)}><Plus /> New property</Button>}>
            <Card className="gap-0 divide-y p-0">
              {properties.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div><p className="text-sm font-medium">{p.name} {p.id === propertyId && <StatusBadge status="active" label="Current" tone="teal" />} {!p.is_active && <StatusBadge status="inactive" label="Archived" />}</p>
                    <p className="text-xs text-muted-foreground">{[p.city, p.state].filter(Boolean).join(', ') || 'No address'} · {p.currency}</p></div>
                  {can('properties.manage', p.id) && <Button size="xs" variant="ghost" onClick={() => setArchiving(p)}><Archive /> {p.is_active ? 'Archive' : 'Restore'}</Button>}
                </div>
              ))}
              {!properties.length && <p className="px-4 py-6 text-center text-sm text-muted-foreground">No properties yet.</p>}
            </Card>
          </Section>
        </TabsContent>

        <TabsContent value="categories" className="mt-4 grid gap-6 lg:grid-cols-2">
          <CategoryList title="Bill categories" items={billCats.data ?? []} loading={billCats.isLoading} canManage={globalManage}
            onAdd={() => setCat({ kind: 'bill', item: null })} onEdit={(c) => setCat({ kind: 'bill', item: c })} onToggle={(c) => toggleCat.mutate({ kind: 'bill', item: c })} />
          <CategoryList title="Expense categories" items={expCats.data ?? []} loading={expCats.isLoading} canManage={globalManage}
            onAdd={() => setCat({ kind: 'expense', item: null })} onEdit={(c) => setCat({ kind: 'expense', item: c })} onToggle={(c) => toggleCat.mutate({ kind: 'expense', item: c })} />
        </TabsContent>

        <TabsContent value="payments" className="mt-4">
          <Section title="Payment methods" actions={can('settings.manage') && <Button size="xs" variant="outline" onClick={() => setMethod('new')}><Plus /> Add</Button>}>
            <Card className="gap-0 divide-y p-0">
              {(methods.data ?? []).map((m) => (
                <div key={m.code} className={cn('flex items-center justify-between px-4 py-2.5', !m.is_active && 'opacity-60')}>
                  <span className="text-sm">{m.name} <span className="font-mono text-xs text-muted-foreground">{m.code}</span></span>
                  {can('settings.manage') && <Button size="icon-sm" variant="ghost" onClick={() => setMethod(m)} aria-label="Edit"><Pencil /></Button>}
                </div>
              ))}
            </Card>
          </Section>
        </TabsContent>

        <TabsContent value="templates" className="mt-4"><TemplatesSection /></TabsContent>

        <TabsContent value="appearance" className="mt-4">
          <Section title="Theme" description="Saved on this device.">
            <div className="grid max-w-lg grid-cols-3 gap-3">
              {[['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'System', Monitor]].map(([v, l, I]) => {
                const Icon = I as typeof Sun
                return (
                  <button key={v as string} type="button" onClick={() => setTheme(v as string)}
                    className={cn('flex flex-col items-center gap-2 rounded-xl border p-4 text-sm', theme === v ? 'border-primary bg-primary/10 text-primary' : 'bg-card hover:bg-muted/50')}>
                    <Icon className="size-5" />{l as string}
                  </button>
                )
              })}
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="backup" className="mt-4"><BackupSection /></TabsContent>

        <TabsContent value="system" className="mt-4 space-y-4">
          <Card className="p-5">
            <KeyValue items={[
              ['Currency', `${String(setting('currency') ?? 'MYR')} (Malaysian Ringgit) — all amounts stored as exact decimals`],
              ['Locale', String(setting('locale') ?? 'en-MY')], ['Time zone', property?.timezone],
              ['App version', import.meta.env.VITE_APP_VERSION ?? 'dev'], ['Environment', import.meta.env.MODE],
            ]} />
          </Card>
          <Section title="Reminder defaults">
            <Card className="gap-3 p-5">
              {[['bill_due_reminder_days', 'Bill due reminder (days before)'], ['document_expiry_reminder_days', 'Document expiry reminder (days before)']].map(([k, label]) => (
                <label key={k} className="flex items-center justify-between gap-3 text-sm">{label}
                  <input type="number" min={0} max={90} defaultValue={Number(setting(k) ?? 3)} className="h-8 w-20 rounded-md border bg-transparent px-2 text-right"
                    onBlur={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n >= 0 && n <= 90 && n !== Number(setting(k))) saveSetting.mutate({ key: k, value: n }) }} />
                </label>
              ))}
            </Card>
          </Section>
        </TabsContent>
      </Tabs>

      <FormDialog open={newProperty} onOpenChange={setNewProperty} title="New property" fields={propertyFields} schema={propertySchema} wide
        defaultValues={{ name: '', address_line1: '', city: '', state: '', postcode: '' }} onSubmit={(v) => createProperty.mutateAsync(v)} />
      <ConfirmDialog open={Boolean(archiving)} onOpenChange={(o) => !o && setArchiving(null)} title={archiving?.is_active ? 'Archive property?' : 'Restore property?'}
        description={archiving?.is_active ? 'It stays available in history and reports but is hidden from day-to-day use.' : undefined}
        confirmLabel={archiving?.is_active ? 'Archive' : 'Restore'} onConfirm={() => archive.mutateAsync(archiving!)} />
      <FormDialog open={Boolean(cat)} onOpenChange={(o) => !o && setCat(null)} title={cat?.item ? 'Edit category' : 'New category'}
        schema={z.object({ name: zText('Name', 60), color: colorSchema })} fields={[{ name: 'name', label: 'Name' }, { name: 'color', label: 'Colour', placeholder: '#14b8a6' }]}
        defaultValues={{ name: cat?.item?.name ?? '', color: cat?.item?.color ?? '#14b8a6' }} onSubmit={(v) => saveCat.mutateAsync(v)} />
      <FormDialog open={method !== null} onOpenChange={(o) => !o && setMethod(null)} title={method === 'new' ? 'New payment method' : 'Edit payment method'}
        schema={z.object({ name: zText('Name', 40), is_active: z.boolean() })} fields={[{ name: 'name', label: 'Name', span: 2 }, { name: 'is_active', label: 'Active', type: 'switch', span: 2 }]}
        defaultValues={method && method !== 'new' ? method : { name: '', is_active: true }} onSubmit={(v) => saveMethod.mutateAsync(v)} />
    </div>
  )
}
