import { z } from 'zod'
import { FormDialog, type FieldDef } from '@/components/common/FormDialog'
import { rpc, useLookups, useMut } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { todayISO } from '@/lib/dates'
import { supabase, unwrap } from '@/lib/supabase'
import type { Occupancy, Occupant } from '@/lib/types'
import { zDate, zDecimal, zEmail, zOptDate, zOptMoney, zOptText, zOptUuid, zPhone, zText } from '@/lib/validation'

const occupantSchema = z.object({
  full_name: zText('Full name', 120),
  preferred_name: zOptText(60),
  email: zEmail(),
  phone: zPhone(),
  id_number: zOptText(30),
  occupation: zOptText(80),
  emergency_contact_name: zOptText(120),
  emergency_contact_phone: zPhone(),
  status: z.enum(['prospective', 'active', 'former']),
  notes: zOptText(),
  move_in_room: zOptUuid(),
  move_in_date: zOptDate(),
  rent_amount: zOptMoney(),
  deposit_amount: zOptMoney(),
})

export function OccupantFormDialog({ open, onOpenChange, occupant, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; occupant?: Occupant; onCreated?: (id: string) => void }) {
  const { propertyId } = useProperty()
  const { rooms } = useLookups()
  const save = useMut(
    async (v: z.infer<typeof occupantSchema>) => {
      const { move_in_room, move_in_date, rent_amount, deposit_amount, ...fields } = v
      if (occupant) {
        unwrap(await supabase.from('occupants').update(fields).eq('id', occupant.id).select().single())
        return occupant.id
      }
      if (move_in_room && !move_in_date) throw new Error('Choose a move-in date for the selected room.')
      const created = unwrap<Occupant>(
        await supabase.from('occupants').insert({ ...fields, status: move_in_room ? 'active' : fields.status, property_id: propertyId }).select().single(),
      )
      if (move_in_room && move_in_date) {
        await rpc('move_in_occupant', { p_occupant_id: created.id, p_room_id: move_in_room, p_start_date: move_in_date, p_rent_amount: rent_amount, p_deposit_amount: deposit_amount })
      }
      return created.id
    },
    { invalidate: [['occupants'], ['occupancies'], ['rooms'], ['balances']], success: occupant ? 'Occupant updated' : 'Occupant added', onSuccess: (id) => onCreated?.(id) },
  )
  const fields: FieldDef[] = [
    { name: 'full_name', label: 'Full name', span: 2 },
    { name: 'preferred_name', label: 'Preferred name' },
    { name: 'status', label: 'Status', type: 'select', options: [{ value: 'prospective', label: 'Prospective' }, { value: 'active', label: 'Active' }, { value: 'former', label: 'Former' }], hidden: !occupant },
    { name: 'email', label: 'Email', type: 'email' },
    { name: 'phone', label: 'Phone', type: 'tel', placeholder: '+60 12-345 6789' },
    { name: 'id_number', label: 'IC / Passport no.', description: 'Sensitive — visible to administrators only' },
    { name: 'occupation', label: 'Occupation' },
    { name: 'emergency_contact_name', label: 'Emergency contact' },
    { name: 'emergency_contact_phone', label: 'Emergency phone', type: 'tel' },
    { name: 'move_in_room', label: 'Move into room', type: 'select', noneLabel: 'Not now', hidden: Boolean(occupant),
      options: rooms.filter((r) => r.status !== 'inactive').map((r) => ({ value: r.id, label: r.name })) },
    { name: 'move_in_date', label: 'Move-in date', type: 'date', hidden: Boolean(occupant) },
    { name: 'rent_amount', label: 'Monthly rent', type: 'money', hidden: Boolean(occupant) },
    { name: 'deposit_amount', label: 'Deposit', type: 'money', hidden: Boolean(occupant) },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ]
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={occupant ? 'Edit occupant' : 'Add occupant'} fields={fields} schema={occupantSchema} wide
      defaultValues={{ ...occupant, status: occupant?.status ?? 'prospective', move_in_room: '__none', move_in_date: todayISO(), rent_amount: '', deposit_amount: '' }}
      onSubmit={(v) => save.mutateAsync(v)} />
  )
}

const moveInSchema = z.object({
  room_id: z.string().min(1, 'Choose a room'),
  start_date: zDate('Move-in date'),
  rent_amount: zOptMoney(),
  deposit_amount: zOptMoney(),
  bill_share_weight: zDecimal('Bill share weight', 99, 3),
  notes: zOptText(),
})

export function MoveInDialog({ open, onOpenChange, occupantId }: { open: boolean; onOpenChange: (o: boolean) => void; occupantId: string }) {
  const { rooms } = useLookups()
  const save = useMut((v: z.infer<typeof moveInSchema>) =>
    rpc('move_in_occupant', { p_occupant_id: occupantId, p_room_id: v.room_id, p_start_date: v.start_date, p_rent_amount: v.rent_amount, p_deposit_amount: v.deposit_amount, p_bill_share_weight: v.bill_share_weight, p_notes: v.notes }),
  { invalidate: [['occupants'], ['occupancies'], ['rooms']], success: 'Move-in recorded' })
  const fields: FieldDef[] = [
    { name: 'room_id', label: 'Room', type: 'select', span: 2, options: rooms.filter((r) => r.status !== 'inactive').map((r) => ({ value: r.id, label: r.name })) },
    { name: 'start_date', label: 'Move-in date', type: 'date' },
    { name: 'bill_share_weight', label: 'Bill share weight', type: 'number', inputMode: 'decimal', description: '1 = one equal share' },
    { name: 'rent_amount', label: 'Monthly rent', type: 'money' },
    { name: 'deposit_amount', label: 'Deposit', type: 'money' },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ]
  return <FormDialog open={open} onOpenChange={onOpenChange} title="Move in" fields={fields} schema={moveInSchema}
    defaultValues={{ room_id: '', start_date: todayISO(), bill_share_weight: '1', rent_amount: '', deposit_amount: '', notes: '' }} onSubmit={(v) => save.mutateAsync(v)} />
}

const moveOutSchema = z.object({ end_date: zDate('Move-out date'), reason: zOptText(300) })

export function MoveOutDialog({ open, onOpenChange, occupancy }: { open: boolean; onOpenChange: (o: boolean) => void; occupancy: Occupancy | null }) {
  const save = useMut((v: z.infer<typeof moveOutSchema>) => rpc('move_out_occupant', { p_occupancy_id: occupancy!.id, p_end_date: v.end_date, p_reason: v.reason }),
    { invalidate: [['occupants'], ['occupancies'], ['rooms']], success: 'Move-out recorded' })
  return <FormDialog open={open} onOpenChange={onOpenChange} title="Move out" description="The occupancy is kept in history. Bills already finalized are unaffected."
    fields={[{ name: 'end_date', label: 'Last day in residence', type: 'date', span: 2 }, { name: 'reason', label: 'Reason', type: 'textarea' }]}
    schema={moveOutSchema} defaultValues={{ end_date: todayISO(), reason: '' }} onSubmit={(v) => save.mutateAsync(v)} submitLabel="Record move-out" />
}

const ruleSchema = z.object({
  bill_category_id: zOptUuid(),
  mode: z.enum(['exempt', 'weight', 'percentage', 'fixed']),
  value: z.string().refine((v) => /^\d+(\.\d{1,4})?$/.test(v), 'Enter a number').refine((v) => Number(v) <= 99999999, 'Too large'),
  notes: zOptText(300),
})

export function ContributionRuleDialog({ open, onOpenChange, occupancyId, categories }: { open: boolean; onOpenChange: (o: boolean) => void; occupancyId: string; categories: Array<{ id: string; name: string }> }) {
  const save = useMut(async (v: z.infer<typeof ruleSchema>) => {
    if (v.mode === 'percentage' && Number(v.value) > 100) throw new Error('Percentage cannot exceed 100.')
    unwrap(await supabase.from('occupant_contribution_rules').upsert({ occupancy_id: occupancyId, ...v }, { onConflict: 'occupancy_id,bill_category_id' }).select())
  }, { invalidate: [['contribution_rules']], success: 'Arrangement saved' })
  const fields: FieldDef[] = [
    { name: 'bill_category_id', label: 'Bill category', type: 'select', noneLabel: 'All categories', options: categories.map((c) => ({ value: c.id, label: c.name })) },
    { name: 'mode', label: 'Arrangement', type: 'select', options: [
      { value: 'weight', label: 'Share weight (e.g. 1.5 shares)' }, { value: 'percentage', label: 'Fixed percentage' },
      { value: 'fixed', label: 'Fixed amount (RM)' }, { value: 'exempt', label: 'Exempt' }] },
    { name: 'value', label: 'Value', type: 'number', inputMode: 'decimal', description: 'Weight, percent or RM amount. Ignored when exempt.' },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ]
  return <FormDialog open={open} onOpenChange={onOpenChange} title="Contribution arrangement" description="Used as defaults when allocating bills for this occupancy."
    fields={fields} schema={ruleSchema} defaultValues={{ bill_category_id: '__none', mode: 'weight', value: '1', notes: '' }} onSubmit={(v) => save.mutateAsync(v)} />
}
