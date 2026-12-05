import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { KeyValue, Money, StatusBadge } from '@/components/common/display'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { EmptyState, QueryBoundary } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useRow, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { formatDate } from '@/lib/dates'
import { titleCase } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import type { Asset, MaintenanceRequest, Occupancy, RoomOccupancyRow } from '@/lib/types'
import { RoomFormDialog } from './PropertyPage'

export default function RoomDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { propertyId } = useProperty()
  const { can } = useAuth()
  const [edit, setEdit] = useState(false)
  const room = useRow<RoomOccupancyRow>(['rooms', id], () => supabase.from('v_room_occupancy').select('*').eq('id', id!).single())
  const history = useRows<Occupancy & { occupants: { full_name: string } }>(['occupancies', 'room', id], () =>
    supabase.from('occupancies').select('*, occupants(full_name)').eq('room_id', id!).order('start_date', { ascending: false }), can('occupants.view', propertyId))
  const assets = useRows<Asset>(['assets', 'room', id], () => supabase.from('assets').select('*').eq('room_id', id!).order('name'), can('inventory.view', propertyId))
  const repairs = useRows<MaintenanceRequest>(['maintenance', 'room', id], () =>
    supabase.from('maintenance_requests').select('*').eq('room_id', id!).order('reported_date', { ascending: false }).limit(10), can('maintenance.view', propertyId))

  return (
    <QueryBoundary query={room}>
      {(r) => (
        <div className="space-y-6">
          <PageHeader title={r.name} back={{ to: '/properties', label: 'Property & rooms' }} badge={<StatusBadge status={r.occupancy_status} />}
            actions={can('properties.manage', propertyId) && <Button variant="outline" size="sm" onClick={() => setEdit(true)}><Pencil /> Edit room</Button>} />
          <Card className="p-5">
            <KeyValue className="sm:grid-cols-4" items={[
              ['Type', titleCase(r.room_type)], ['Floor', r.floor], ['Size', r.size_sqm ? `${r.size_sqm} m²` : null],
              ['Base rent', r.base_rent ? <Money value={r.base_rent} /> : null], ['Capacity', `${r.current_occupants}/${r.max_occupants}`],
              ['Bathroom', r.has_attached_bathroom ? 'Attached' : 'Shared'], ['Room status', titleCase(r.status)],
              ['Features', r.features.length ? r.features.join(', ') : null],
            ]} />
            {r.notes && <p className="mt-4 text-sm text-muted-foreground">{r.notes}</p>}
          </Card>

          {can('occupants.view', propertyId) && (
            <Section title="Occupancy history" description="Every occupancy is preserved, including past occupants.">
              {!history.data?.length ? <EmptyState title="No occupancy history" className="py-8" /> : (
                <ol className="relative space-y-3 border-l pl-5">
                  {history.data.map((o) => {
                    const current = !o.end_date || o.end_date >= new Date().toISOString().slice(0, 10)
                    return (
                      <li key={o.id} className="relative">
                        <span className={`absolute -left-[25px] top-1.5 size-2.5 rounded-full ${current ? 'bg-primary' : 'bg-muted-foreground/40'}`} />
                        <Link to={`/occupants/${o.occupant_id}`} className="font-medium hover:underline">{o.occupants.full_name}</Link>
                        <p className="text-sm text-muted-foreground">
                          {formatDate(o.start_date)} → {o.end_date ? formatDate(o.end_date) : 'present'}
                          {o.rent_amount ? <> · Rent <Money value={o.rent_amount} /></> : null}
                          {o.end_reason ? ` · ${o.end_reason}` : ''}
                        </p>
                      </li>
                    )
                  })}
                </ol>
              )}
            </Section>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            {can('inventory.view', propertyId) && (
              <Section title="Inventory in this room">
                {!assets.data?.length ? <EmptyState title="No items recorded" className="py-6" /> : (
                  <ul className="divide-y rounded-xl border bg-card">
                    {assets.data.map((a) => (
                      <li key={a.id}><Link to={`/inventory/${a.id}`} className="flex items-center justify-between px-3 py-2.5 text-sm hover:bg-muted/40">
                        <span>{a.name} <span className="text-muted-foreground">{[a.brand, a.model].filter(Boolean).join(' ')}</span></span>
                        <StatusBadge status={a.condition} />
                      </Link></li>
                    ))}
                  </ul>
                )}
              </Section>
            )}
            {can('maintenance.view', propertyId) && (
              <Section title="Recent maintenance">
                {!repairs.data?.length ? <EmptyState title="No maintenance records" className="py-6" /> : (
                  <ul className="divide-y rounded-xl border bg-card">
                    {repairs.data.map((m) => (
                      <li key={m.id}><Link to={`/maintenance/${m.id}`} className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm hover:bg-muted/40">
                        <span className="truncate">{m.title} <span className="text-muted-foreground">· {formatDate(m.reported_date)}</span></span>
                        <StatusBadge status={m.status} />
                      </Link></li>
                    ))}
                  </ul>
                )}
              </Section>
            )}
          </div>
          <RoomFormDialog open={edit} onOpenChange={setEdit} room={r} />
        </div>
      )}
    </QueryBoundary>
  )
}
