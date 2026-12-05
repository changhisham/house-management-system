import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { z } from 'zod'
import { Pencil, Plus, Trash2, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Attachments } from '@/components/common/Attachments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { KeyValue, Money, StatusBadge } from '@/components/common/display'
import { FormDialog } from '@/components/common/FormDialog'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { EmptyState, QueryBoundary } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useLookups, useMut, useRow, useRows } from '@/hooks/useData'
import { daysUntil, formatDate, todayISO } from '@/lib/dates'
import { titleCase } from '@/lib/format'
import { supabase, unwrap } from '@/lib/supabase'
import type { Asset, AssetMaintenance } from '@/lib/types'
import { zDate, zOptDate, zOptUuid, zText } from '@/lib/validation'
import { useContractors } from '../maintenance/forms'
import { AssetFormDialog } from './InventoryPage'

type ServiceRow = AssetMaintenance & { contractors: { name: string } | null; expenses: { amount: string | number; status: string } | null }

const serviceSchema = z.object({
  service_date: zDate('Service date'),
  description: zText('Description', 500),
  contractor_id: zOptUuid(),
  expense_id: zOptUuid(),
  next_service_date: zOptDate(),
})

export default function AssetDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { can } = useAuth()
  const { roomName } = useLookups()
  const contractors = useContractors()
  const [dialog, setDialog] = useState<null | 'edit' | 'service'>(null)
  const [deleting, setDeleting] = useState<ServiceRow | null>(null)
  const asset = useRow<Asset>(['assets', id], () => supabase.from('assets').select('*').eq('id', id!).single())
  const services = useRows<ServiceRow>(['assets', id, 'services'], () => supabase.from('asset_maintenance').select('*, contractors(name), expenses(amount,status)').eq('asset_id', id!).order('service_date', { ascending: false }))
  const repairs = useRows<{ id: string; title: string; status: string; reported_date: string }>(['maintenance', 'asset', id], () => supabase.from('maintenance_requests').select('id,title,status,reported_date').eq('asset_id', id!).order('reported_date', { ascending: false }))
  const expenses = useRows<{ id: string; description: string; amount: string; expense_date: string }>(['expenses', 'asset-options', asset.data?.property_id], () =>
    supabase.from('expenses').select('id,description,amount,expense_date').eq('property_id', asset.data!.property_id).eq('status', 'recorded').order('expense_date', { ascending: false }).limit(100), Boolean(asset.data))

  const addService = useMut(async (v: z.infer<typeof serviceSchema>) => { unwrap(await supabase.from('asset_maintenance').insert({ ...v, asset_id: id }).select()) },
    { invalidate: [['assets', id, 'services']], success: 'Service record added' })
  const removeService = useMut(async (s: ServiceRow) => { const { error } = await supabase.from('asset_maintenance').delete().eq('id', s.id); if (error) throw error },
    { invalidate: [['assets', id, 'services']], success: 'Service record removed' })

  return (
    <QueryBoundary query={asset}>
      {(a) => {
        const canManage = can('inventory.manage', a.property_id)
        const w = daysUntil(a.warranty_expiry)
        return (
          <div className="space-y-6">
            <PageHeader title={a.name} back={{ to: '/inventory', label: 'Inventory' }} badge={<StatusBadge status={a.condition} />}
              description={[a.brand, a.model].filter(Boolean).join(' ') || titleCase(a.category)}
              actions={canManage && <Button size="sm" variant="outline" onClick={() => setDialog('edit')}><Pencil /> Edit</Button>} />
            <Card className="p-5">
              <KeyValue className="sm:grid-cols-4" items={[
                ['Category', titleCase(a.category)], ['Location', a.room_id ? <Link key="r" to={`/rooms/${a.room_id}`} className="text-primary hover:underline">{roomName(a.room_id)}</Link> : 'Common area'],
                ['Serial number', a.serial_number], ['Vendor', a.vendor], ['Purchased', formatDate(a.purchase_date)], ['Price', a.purchase_price ? <Money value={a.purchase_price} /> : null],
                ['Warranty', a.warranty_expiry ? <span key="w" className={w !== null && w >= 0 && w <= 60 ? 'text-warning' : ''}>{formatDate(a.warranty_expiry)}{w !== null && w < 0 ? ' (expired)' : w !== null ? ` (${w} days left)` : ''}</span> : 'None'],
              ]} />
              {a.notes && <p className="mt-4 text-sm text-muted-foreground">{a.notes}</p>}
            </Card>
            <div className="grid gap-6 lg:grid-cols-2">
              <Section title="Service history" actions={canManage && <Button size="xs" variant="outline" onClick={() => setDialog('service')}><Plus /> Add service</Button>}>
                {!services.data?.length ? <EmptyState icon={Wrench} title="No service records" className="py-6" /> : (
                  <ul className="divide-y rounded-xl border bg-card">
                    {services.data.map((s) => (
                      <li key={s.id} className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm">
                        <div>
                          <p className="font-medium">{s.description}</p>
                          <p className="text-xs text-muted-foreground">{formatDate(s.service_date)}{s.contractors ? ` · ${s.contractors.name}` : ''}{s.next_service_date ? ` · next ${formatDate(s.next_service_date)}` : ''}</p>
                        </div>
                        <div className="flex items-center gap-1">
                          {s.expenses && <Money value={s.expenses.amount} className="text-sm" />}
                          {canManage && <Button size="icon-xs" variant="ghost" onClick={() => setDeleting(s)} aria-label="Remove"><Trash2 /></Button>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <Section title="Repair requests">
                {!repairs.data?.length ? <EmptyState title="No repairs" className="py-6" /> : (
                  <ul className="divide-y rounded-xl border bg-card">
                    {repairs.data.map((r) => (
                      <li key={r.id}><Link to={`/maintenance/${r.id}`} className="flex justify-between px-3 py-2.5 text-sm hover:bg-muted/40"><span>{r.title} <span className="text-xs text-muted-foreground">· {formatDate(r.reported_date)}</span></span><StatusBadge status={r.status} /></Link></li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>
            <Card className="p-5"><Attachments propertyId={a.property_id} entityType="asset" entityId={a.id} category="warranty" canEdit label="Warranty, manuals & photos" /></Card>

            <AssetFormDialog open={dialog === 'edit'} onOpenChange={(o) => setDialog(o ? 'edit' : null)} asset={a} />
            <FormDialog open={dialog === 'service'} onOpenChange={(o) => setDialog(o ? 'service' : null)} title="Add service record" schema={serviceSchema}
              description="Costs are linked from Expenses so they are counted once."
              fields={[
                { name: 'service_date', label: 'Service date', type: 'date' }, { name: 'next_service_date', label: 'Next service', type: 'date' },
                { name: 'contractor_id', label: 'Contractor', type: 'select', noneLabel: 'None', options: (contractors.data ?? []).map((c) => ({ value: c.id, label: c.name })) },
                { name: 'expense_id', label: 'Linked expense', type: 'select', noneLabel: 'No cost / not recorded', options: (expenses.data ?? []).map((e) => ({ value: e.id, label: `${e.description} · RM ${e.amount}` })) },
                { name: 'description', label: 'Work done', type: 'textarea' },
              ]}
              defaultValues={{ service_date: todayISO(), contractor_id: '__none', expense_id: '__none', description: '' }} onSubmit={(v) => addService.mutateAsync(v)} />
            <ConfirmDialog open={Boolean(deleting)} onOpenChange={(o) => !o && setDeleting(null)} title="Remove service record?" destructive confirmLabel="Remove" onConfirm={() => removeService.mutateAsync(deleting!)} />
          </div>
        )
      }}
    </QueryBoundary>
  )
}
