import { z } from 'zod'
import { FormDialog, type FieldDef } from '@/components/common/FormDialog'
import { rpc, useLookups, useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { todayISO } from '@/lib/dates'
import { MAINTENANCE_CATEGORIES, MAINTENANCE_STATUSES, options, PRIORITIES } from '@/lib/format'
import { supabase, unwrap } from '@/lib/supabase'
import type { Contractor, MaintenanceRequest } from '@/lib/types'
import { zDate, zEmail, zOptDate, zOptMoney, zOptText, zOptUuid, zPhone, zText } from '@/lib/validation'

export function useContractors() {
  const { propertyId } = useProperty()
  return useRows<Contractor>(['contractors', propertyId], () => supabase.from('contractors').select('*').eq('property_id', propertyId).order('name'), Boolean(propertyId))
}

const requestSchema = z.object({
  title: zText('Title', 160),
  category: z.enum(MAINTENANCE_CATEGORIES),
  priority: z.enum(PRIORITIES),
  room_id: zOptUuid(),
  asset_id: zOptUuid(),
  contractor_id: zOptUuid(),
  assigned_to: zOptUuid(),
  reported_by_occupant_id: zOptUuid(),
  reported_date: zDate('Reported date'),
  scheduled_date: zOptDate(),
  cost_estimate: zOptMoney(),
  description: zOptText(),
})

export function MaintenanceFormDialog({ open, onOpenChange, request, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; request?: MaintenanceRequest; onSaved?: (id: string) => void }) {
  const { propertyId } = useProperty()
  const { rooms, occupants, admins } = useLookups()
  const contractors = useContractors()
  const assets = useRows<{ id: string; name: string }>(['assets', propertyId, 'lookup'], () => supabase.from('assets').select('id,name').eq('property_id', propertyId).neq('condition', 'disposed').order('name'))
  const save = useMut(async (v: z.infer<typeof requestSchema>) => {
    if (request) return unwrap<MaintenanceRequest>(await supabase.from('maintenance_requests').update(v).eq('id', request.id).select().single()).id
    const created = unwrap<MaintenanceRequest>(await supabase.from('maintenance_requests').insert({ ...v, property_id: propertyId, status: v.scheduled_date ? 'scheduled' : 'reported' }).select().single())
    await supabase.from('maintenance_updates').insert({ request_id: created.id, status_to: created.status, note: 'Request logged.' })
    return created.id
  }, { invalidate: [['maintenance']], success: request ? 'Request updated' : 'Maintenance request logged', onSuccess: (id) => onSaved?.(id) })
  const none = (label: string) => ({ type: 'select' as const, noneLabel: label })
  const fields: FieldDef[] = [
    { name: 'title', label: 'Issue', span: 2, placeholder: 'e.g. Leaking bathroom tap' },
    { name: 'category', label: 'Category', type: 'select', options: options(MAINTENANCE_CATEGORIES) },
    { name: 'priority', label: 'Priority', type: 'select', options: options(PRIORITIES) },
    { name: 'room_id', label: 'Room', ...none('Common area'), options: rooms.map((r) => ({ value: r.id, label: r.name })) },
    { name: 'asset_id', label: 'Item / appliance', ...none('None'), options: (assets.data ?? []).map((a) => ({ value: a.id, label: a.name })) },
    { name: 'reported_by_occupant_id', label: 'Reported by', ...none('Administrator'), options: occupants.map((o) => ({ value: o.id, label: o.full_name })) },
    { name: 'assigned_to', label: 'Admin in charge', ...none('Unassigned'), options: admins.map((a) => ({ value: a.id, label: a.full_name ?? a.email })) },
    { name: 'contractor_id', label: 'Contractor', ...none('None yet'), options: (contractors.data ?? []).filter((c) => c.is_active).map((c) => ({ value: c.id, label: `${c.name}${c.trade ? ` · ${c.trade}` : ''}` })) },
    { name: 'cost_estimate', label: 'Cost estimate', type: 'money' },
    { name: 'reported_date', label: 'Reported on', type: 'date' },
    { name: 'scheduled_date', label: 'Scheduled visit', type: 'date' },
    { name: 'description', label: 'Details', type: 'textarea' },
  ]
  const base = request ?? ({} as Partial<MaintenanceRequest>)
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={request ? 'Edit request' : 'Report maintenance issue'} wide fields={fields} schema={requestSchema}
      defaultValues={{ category: 'other', priority: 'medium', reported_date: todayISO(), ...base,
        room_id: base.room_id ?? '__none', asset_id: base.asset_id ?? '__none', contractor_id: base.contractor_id ?? '__none', assigned_to: base.assigned_to ?? '__none', reported_by_occupant_id: base.reported_by_occupant_id ?? '__none' }}
      onSubmit={(v) => save.mutateAsync(v)} />
  )
}

const statusSchema = z.object({ status: z.enum(MAINTENANCE_STATUSES), note: zText('Progress note', 1000), completed_date: zOptDate() })

export function StatusUpdateDialog({ open, onOpenChange, request }: { open: boolean; onOpenChange: (o: boolean) => void; request: MaintenanceRequest }) {
  const save = useMut((v: z.infer<typeof statusSchema>) => rpc('set_maintenance_status', { p_request_id: request.id, p_status: v.status, p_note: v.note, p_completed_date: v.completed_date }),
    { invalidate: [['maintenance']], success: 'Progress updated' })
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title="Update progress" schema={statusSchema} onSubmit={(v) => save.mutateAsync(v)}
      fields={[
        { name: 'status', label: 'Status', type: 'select', options: options(MAINTENANCE_STATUSES) },
        { name: 'completed_date', label: 'Completed on', type: 'date', description: 'Used when status is Completed' },
        { name: 'note', label: 'Progress note', type: 'textarea', placeholder: 'What happened?' },
      ]}
      defaultValues={{ status: request.status, note: '', completed_date: todayISO() }} />
  )
}

const contractorSchema = z.object({
  name: zText('Name', 120),
  company: zOptText(120),
  trade: zOptText(60),
  phone: zPhone(),
  email: zEmail(),
  rating: z.string().optional().transform((v) => (v && v !== '__none' ? Number(v) : null)),
  is_active: z.boolean(),
  notes: zOptText(),
})

export function ContractorFormDialog({ open, onOpenChange, contractor }: { open: boolean; onOpenChange: (o: boolean) => void; contractor?: Contractor }) {
  const { propertyId } = useProperty()
  const save = useMut(async (v: z.infer<typeof contractorSchema>) => {
    if (contractor) unwrap(await supabase.from('contractors').update(v).eq('id', contractor.id).select().single())
    else unwrap(await supabase.from('contractors').insert({ ...v, property_id: propertyId }).select().single())
  }, { invalidate: [['contractors']], success: 'Contractor saved' })
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={contractor ? 'Edit contractor' : 'Add contractor'} schema={contractorSchema} onSubmit={(v) => save.mutateAsync(v)}
      fields={[
        { name: 'name', label: 'Contact name' }, { name: 'company', label: 'Company' }, { name: 'trade', label: 'Trade', placeholder: 'Plumbing, electrical…' },
        { name: 'phone', label: 'Phone', type: 'tel' }, { name: 'email', label: 'Email', type: 'email' },
        { name: 'rating', label: 'Rating', type: 'select', noneLabel: 'Not rated', options: ['5', '4', '3', '2', '1'].map((r) => ({ value: r, label: '★'.repeat(Number(r)) })) },
        { name: 'is_active', label: 'Active', type: 'switch', span: 2 }, { name: 'notes', label: 'Notes', type: 'textarea' },
      ]}
      defaultValues={{ is_active: true, ...contractor, rating: contractor?.rating ? String(contractor.rating) : '__none' }} />
  )
}
