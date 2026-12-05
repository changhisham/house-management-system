import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { Boxes, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable, type Column } from '@/components/common/DataTable'
import { Money, StatCard, StatusBadge } from '@/components/common/display'
import { FormDialog, type FieldDef } from '@/components/common/FormDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useLookups, useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { daysUntil, formatDate, todayISO } from '@/lib/dates'
import { exportCSV } from '@/lib/export'
import { ASSET_CATEGORIES, ASSET_CONDITIONS, options, titleCase } from '@/lib/format'
import { sumCents, toCents } from '@/lib/money'
import { supabase, unwrap } from '@/lib/supabase'
import type { Asset } from '@/lib/types'
import { zOptDate, zOptMoney, zOptText, zOptUuid, zText } from '@/lib/validation'

const schema = z.object({
  name: zText('Name', 120),
  category: z.enum(ASSET_CATEGORIES),
  room_id: zOptUuid(),
  brand: zOptText(60),
  model: zOptText(60),
  serial_number: zOptText(80),
  purchase_date: zOptDate(),
  purchase_price: zOptMoney(),
  vendor: zOptText(120),
  warranty_expiry: zOptDate(),
  condition: z.enum(ASSET_CONDITIONS),
  notes: zOptText(),
})

export function AssetFormDialog({ open, onOpenChange, asset, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; asset?: Asset; onSaved?: (id: string) => void }) {
  const { propertyId } = useProperty()
  const { rooms } = useLookups()
  const save = useMut(async (v: z.infer<typeof schema>) => {
    if (asset) return unwrap<Asset>(await supabase.from('assets').update(v).eq('id', asset.id).select().single()).id
    return unwrap<Asset>(await supabase.from('assets').insert({ ...v, property_id: propertyId }).select().single()).id
  }, { invalidate: [['assets']], success: asset ? 'Item updated' : 'Item added', onSuccess: (id) => onSaved?.(id) })
  const fields: FieldDef[] = [
    { name: 'name', label: 'Item name', span: 2, placeholder: 'e.g. Refrigerator' },
    { name: 'category', label: 'Category', type: 'select', options: options(ASSET_CATEGORIES) },
    { name: 'room_id', label: 'Location', type: 'select', noneLabel: 'Common area', options: rooms.map((r) => ({ value: r.id, label: r.name })) },
    { name: 'brand', label: 'Brand' }, { name: 'model', label: 'Model' },
    { name: 'serial_number', label: 'Serial number' }, { name: 'condition', label: 'Condition', type: 'select', options: options(ASSET_CONDITIONS) },
    { name: 'purchase_date', label: 'Purchase date', type: 'date' }, { name: 'purchase_price', label: 'Purchase price', type: 'money' },
    { name: 'vendor', label: 'Vendor' }, { name: 'warranty_expiry', label: 'Warranty expiry', type: 'date' },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ]
  return <FormDialog open={open} onOpenChange={onOpenChange} title={asset ? 'Edit item' : 'Add inventory item'} wide fields={fields} schema={schema}
    defaultValues={{ category: 'appliance', condition: 'good', ...asset, room_id: asset?.room_id ?? '__none' }} onSubmit={(v) => save.mutateAsync(v)} />
}

export default function InventoryPage() {
  const { propertyId } = useProperty()
  const { can } = useAuth()
  const { roomName, rooms } = useLookups()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const assets = useRows<Asset>(['assets', propertyId], () => supabase.from('assets').select('*').eq('property_id', propertyId).order('name'))
  const rows = assets.data ?? []
  const active = rows.filter((a) => a.condition !== 'disposed')
  const warrantySoon = active.filter((a) => { const d = daysUntil(a.warranty_expiry); return d !== null && d >= 0 && d <= 60 })

  const columns: Column<Asset>[] = [
    { key: 'name', header: 'Item', primary: true, value: (a) => `${a.name} ${a.brand ?? ''} ${a.model ?? ''} ${a.serial_number ?? ''}`, cell: (a) => (
      <div><p className="font-medium">{a.name}</p><p className="text-xs text-muted-foreground">{[a.brand, a.model].filter(Boolean).join(' ') || titleCase(a.category)}</p></div>) },
    { key: 'location', header: 'Location', value: (a) => (a.room_id ? roomName(a.room_id) : 'Common area') },
    { key: 'serial', header: 'Serial no.', value: (a) => a.serial_number ?? '', cell: (a) => <span className="font-mono text-xs">{a.serial_number ?? '—'}</span>, mobileHidden: true },
    { key: 'warranty', header: 'Warranty', value: (a) => a.warranty_expiry ?? '', cell: (a) => {
      const d = daysUntil(a.warranty_expiry)
      if (d === null) return <span className="text-muted-foreground">—</span>
      return <span className={d < 0 ? 'text-muted-foreground' : d <= 60 ? 'font-medium text-warning' : ''}>{d < 0 ? 'Expired' : formatDate(a.warranty_expiry)}</span>
    } },
    { key: 'condition', header: 'Condition', value: (a) => a.condition, cell: (a) => <StatusBadge status={a.condition} /> },
    { key: 'price', header: 'Value', align: 'right', value: (a) => toCents(a.purchase_price), cell: (a) => (a.purchase_price ? <Money value={a.purchase_price} /> : '—'), mobileHidden: true },
  ]

  return (
    <div className="space-y-6">
      <PageHeader title="Inventory" description="Appliances, furniture and fixtures with warranty and service history."
        actions={can('inventory.manage', propertyId) && <Button size="sm" onClick={() => setOpen(true)}><Plus /> Add item</Button>} />
      <div className="grid grid-cols-3 gap-3">
        <StatCard label="Items in use" value={active.length} tone="teal" />
        <StatCard label="Warranty ending ≤60d" value={warrantySoon.length} tone="amber" />
        <StatCard label="Purchase value" value={<Money cents={sumCents(active.map((a) => toCents(a.purchase_price)))} />} tone="blue" />
      </div>
      <DataTable data={rows} isLoading={assets.isLoading} error={assets.error} onRetry={() => assets.refetch()} columns={columns} rowKey={(a) => a.id}
        searchPlaceholder="Search name, brand, serial…" initialSort={{ key: 'name', dir: 'asc' }} onRowClick={(a) => navigate(`/inventory/${a.id}`)}
        rowClassName={(a) => (a.condition === 'disposed' ? 'opacity-60' : undefined)}
        filters={[
          { key: 'category', label: 'Category', value: (a) => a.category, options: options(ASSET_CATEGORIES) },
          { key: 'condition', label: 'Condition', value: (a) => a.condition, options: options(ASSET_CONDITIONS) },
          { key: 'room', label: 'Location', value: (a) => a.room_id ?? '__common', options: [{ value: '__common', label: 'Common area' }, ...rooms.map((r) => ({ value: r.id, label: r.name }))] },
        ]}
        toolbar={<Button size="sm" variant="outline" disabled={!rows.length} onClick={() => exportCSV({
          filename: `inventory-${todayISO()}`, title: 'Inventory', rows,
          columns: [
            { header: 'Item', value: (a) => a.name }, { header: 'Category', value: (a) => a.category }, { header: 'Brand', value: (a) => a.brand }, { header: 'Model', value: (a) => a.model },
            { header: 'Serial', value: (a) => a.serial_number }, { header: 'Location', value: (a) => (a.room_id ? roomName(a.room_id) : 'Common area') }, { header: 'Condition', value: (a) => a.condition },
            { header: 'Purchased', value: (a) => a.purchase_date }, { header: 'Price', value: (a) => (a.purchase_price ? String(a.purchase_price) : ''), numeric: true }, { header: 'Warranty until', value: (a) => a.warranty_expiry },
          ],
        })}>Export CSV</Button>}
        empty={<EmptyState icon={Boxes} title="No inventory yet" description="Track appliances, furniture and their warranties." />} />
      <AssetFormDialog open={open} onOpenChange={setOpen} onSaved={(id) => navigate(`/inventory/${id}`)} />
    </div>
  )
}
