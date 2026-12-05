import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { BedDouble, MapPin, Pencil, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DataTable, type Column } from '@/components/common/DataTable'
import { KeyValue, Money, StatusBadge } from '@/components/common/display'
import { FormDialog, type FieldDef } from '@/components/common/FormDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { options, ROOM_TYPES, titleCase } from '@/lib/format'
import { toCents } from '@/lib/money'
import { supabase, unwrap } from '@/lib/supabase'
import type { Room, RoomOccupancyRow } from '@/lib/types'
import { zInt, zOptMoney, zOptText, zText } from '@/lib/validation'

export const propertySchema = z.object({
  name: zText('Name', 120),
  address_line1: zOptText(200),
  address_line2: zOptText(200),
  city: zOptText(80),
  state: zOptText(80),
  postcode: zOptText(10),
  notes: zOptText(2000),
})

export const propertyFields: FieldDef[] = [
  { name: 'name', label: 'Property name', span: 2 },
  { name: 'address_line1', label: 'Address line 1', span: 2 },
  { name: 'address_line2', label: 'Address line 2', span: 2 },
  { name: 'city', label: 'City' },
  { name: 'state', label: 'State' },
  { name: 'postcode', label: 'Postcode' },
  { name: 'notes', label: 'Notes', type: 'textarea' },
]

const roomSchema = z.object({
  name: zText('Room name', 60),
  floor: zOptText(40),
  room_type: z.enum(ROOM_TYPES),
  size_sqm: z.string().optional().refine((v) => !v || /^\d+(\.\d{1,2})?$/.test(v), 'Enter a size like 12.5').transform((v) => (v ? v : null)),
  base_rent: zOptMoney(),
  max_occupants: zInt('Max occupants', 1, 20),
  status: z.enum(['active', 'maintenance', 'inactive']),
  has_attached_bathroom: z.boolean(),
  features: z.string().optional().transform((v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : [])),
  notes: zOptText(),
})


const roomFields: FieldDef[] = [
  { name: 'name', label: 'Room name', placeholder: 'e.g. Master Bedroom' },
  { name: 'floor', label: 'Floor', placeholder: 'e.g. 1st floor' },
  { name: 'room_type', label: 'Type', type: 'select', options: options(ROOM_TYPES) },
  { name: 'status', label: 'Status', type: 'select', options: options(['active', 'maintenance', 'inactive'] as const) },
  { name: 'size_sqm', label: 'Size (m²)', type: 'number', inputMode: 'decimal' },
  { name: 'base_rent', label: 'Base rent (monthly)', type: 'money' },
  { name: 'max_occupants', label: 'Max occupants', type: 'number' },
  { name: 'has_attached_bathroom', label: 'Attached bathroom', type: 'switch' },
  { name: 'features', label: 'Features', placeholder: 'aircon, wardrobe, desk', description: 'Comma-separated', span: 2 },
  { name: 'notes', label: 'Notes', type: 'textarea' },
]

export function roomDefaults(r?: Partial<Room>) {
  return {
    name: r?.name ?? '',
    floor: r?.floor ?? '',
    room_type: r?.room_type ?? 'single',
    status: r?.status ?? 'active',
    size_sqm: r?.size_sqm ?? '',
    base_rent: r?.base_rent ?? '',
    max_occupants: r?.max_occupants ?? 1,
    has_attached_bathroom: r?.has_attached_bathroom ?? false,
    features: (r?.features ?? []).join(', '),
    notes: r?.notes ?? '',
  }
}

export function RoomFormDialog({ open, onOpenChange, room }: { open: boolean; onOpenChange: (o: boolean) => void; room?: Room }) {
  const { propertyId } = useProperty()
  const save = useMut(
    async (v: z.infer<typeof roomSchema>) => {
      if (room) unwrap(await supabase.from('rooms').update(v).eq('id', room.id).select().single())
      else unwrap(await supabase.from('rooms').insert({ ...v, property_id: propertyId }).select().single())
    },
    { invalidate: [['rooms']], success: room ? 'Room updated' : 'Room added' },
  )
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={room ? `Edit ${room.name}` : 'Add room'} fields={roomFields} schema={roomSchema}
      defaultValues={roomDefaults(room)} onSubmit={(v) => save.mutateAsync(v)} wide />
  )
}

export default function PropertyPage() {
  const { property, propertyId } = useProperty()
  const { can } = useAuth()
  const navigate = useNavigate()
  const [editProperty, setEditProperty] = useState(false)
  const [roomOpen, setRoomOpen] = useState(false)
  const canManage = can('properties.manage', propertyId)

  const rooms = useRows<RoomOccupancyRow>(['rooms', propertyId, 'occupancy'], () =>
    supabase.from('v_room_occupancy').select('*').eq('property_id', propertyId).order('name'))

  const saveProperty = useMut(
    async (v: z.infer<typeof propertySchema>) => unwrap(await supabase.from('properties').update(v).eq('id', propertyId).select().single()),
    { invalidate: [['properties']], success: 'Property updated' },
  )

  const columns: Column<RoomOccupancyRow>[] = [
    { key: 'name', header: 'Room', value: (r) => r.name, primary: true, cell: (r) => (
      <div><p className="font-medium">{r.name}</p><p className="text-xs text-muted-foreground">{[r.floor, titleCase(r.room_type)].filter(Boolean).join(' · ')}</p></div>
    ) },
    { key: 'status', header: 'Occupancy', value: (r) => r.occupancy_status, cell: (r) => <StatusBadge status={r.occupancy_status} /> },
    { key: 'occupants', header: 'Current occupants', value: (r) => r.current_occupant_names ?? '', cell: (r) => (
      <span className="text-sm">{r.current_occupant_names ?? <span className="text-muted-foreground">—</span>} <span className="text-xs text-muted-foreground">({r.current_occupants}/{r.max_occupants})</span></span>
    ) },
    { key: 'size', header: 'Size', value: (r) => (r.size_sqm ? Number(r.size_sqm) : null), cell: (r) => (r.size_sqm ? `${r.size_sqm} m²` : '—'), mobileHidden: true },
    { key: 'rent', header: 'Base rent', align: 'right', value: (r) => toCents(r.base_rent), cell: (r) => (r.base_rent ? <Money value={r.base_rent} /> : '—') },
  ]

  const counts = (rooms.data ?? []).reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.occupancy_status]: (acc[r.occupancy_status] ?? 0) + 1 }), {})

  return (
    <div className="space-y-6">
      <PageHeader title="Property & rooms" description="Property details, rooms and live occupancy." />
      <Card className="gap-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><MapPin className="size-5" /></span>
            <div>
              <h2 className="font-semibold">{property?.name}</h2>
              <p className="text-sm text-muted-foreground">
                {[property?.address_line1, property?.address_line2, property?.postcode, property?.city, property?.state].filter(Boolean).join(', ') || 'No address yet'}
              </p>
            </div>
          </div>
          {canManage && <Button variant="outline" size="sm" onClick={() => setEditProperty(true)}><Pencil /> Edit</Button>}
        </div>
        <KeyValue items={[
          ['Currency', property?.currency], ['Time zone', property?.timezone],
          ['Rooms', String(rooms.data?.length ?? '—')],
          ['Status', Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(' · ') || '—'],
        ]} className="sm:grid-cols-4" />
        {property?.notes && <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">{property.notes}</p>}
      </Card>

      <DataTable
        data={rooms.data}
        isLoading={rooms.isLoading}
        error={rooms.error}
        onRetry={() => rooms.refetch()}
        columns={columns}
        rowKey={(r) => r.id}
        searchPlaceholder="Search rooms…"
        initialSort={{ key: 'name', dir: 'asc' }}
        onRowClick={(r) => navigate(`/rooms/${r.id}`)}
        filters={[{ key: 'status', label: 'Occupancy', value: (r) => r.occupancy_status, options: options(['vacant', 'partial', 'occupied', 'maintenance', 'inactive'] as const) }]}
        toolbar={canManage && <Button size="sm" onClick={() => setRoomOpen(true)}><Plus /> Add room</Button>}
        empty={<EmptyState icon={BedDouble} title="No rooms yet" description="Add the rooms in this property to start assigning occupants."
          action={canManage && <Button size="sm" onClick={() => setRoomOpen(true)}><Plus /> Add room</Button>} />}
      />

      <FormDialog open={editProperty} onOpenChange={setEditProperty} title="Edit property" fields={propertyFields} schema={propertySchema}
        defaultValues={property ?? {}} onSubmit={(v) => saveProperty.mutateAsync(v)} wide />
      <RoomFormDialog open={roomOpen} onOpenChange={setRoomOpen} />
    </div>
  )
}
