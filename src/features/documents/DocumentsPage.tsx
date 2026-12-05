import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Download, Eye, FileText, Image as ImageIcon, Loader2, Pencil, Trash2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useDocumentPreview } from '@/components/common/Attachments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable, type Column } from '@/components/common/DataTable'
import { StatCard, StatusBadge } from '@/components/common/display'
import { FormDialog } from '@/components/common/FormDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useMut, useRows } from '@/hooks/useData'
import { useOnline } from '@/hooks/useOnline'
import { useProperty } from '@/hooks/useProperty'
import { daysUntil, formatDate } from '@/lib/dates'
import { isImage, removeDocument, uploadDocument, validateFile } from '@/lib/documents'
import { DOCUMENT_CATEGORIES, formatBytes, options, titleCase } from '@/lib/format'
import { supabase, unwrap } from '@/lib/supabase'
import type { DocumentRow } from '@/lib/types'
import { zOptDate, zOptInt, zOptText, zText } from '@/lib/validation'

const metaSchema = z.object({
  title: zText('Title', 200),
  category: z.enum(DOCUMENT_CATEGORIES),
  description: zOptText(1000),
  tags: z.string().optional().transform((v) => (v ? v.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 20) : [])),
  issue_date: zOptDate(),
  expiry_date: zOptDate(),
  reminder_days_before: zOptInt(0, 365),
})
type MetaIn = z.input<typeof metaSchema>
type MetaOut = z.output<typeof metaSchema>

function UploadDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { propertyId } = useProperty()
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const form = useForm<MetaIn, unknown, MetaOut>({ resolver: zodResolver(metaSchema), defaultValues: { title: '', category: 'other', tags: '', reminder_days_before: '30' } })
  const upload = useMut((v: MetaOut) => uploadDocument(file!, {
    propertyId, title: v.title, category: v.category, description: v.description, tags: v.tags, issueDate: v.issue_date, expiryDate: v.expiry_date, reminderDaysBefore: v.expiry_date ? v.reminder_days_before : null,
  }), { invalidate: [['documents']], success: 'Document uploaded', onSuccess: () => { onOpenChange(false); setFile(null); form.reset() } })

  const pick = (f: File | null) => {
    setFile(f)
    setFileError(f ? validateFile(f) : null)
    if (f && !form.getValues('title')) form.setValue('title', f.name.replace(/\.[^.]+$/, ''))
  }
  const submit = form.handleSubmit(async (v) => {
    if (!file) return setFileError('Choose a file to upload.')
    if (fileError) return
    await upload.mutateAsync(v).catch(() => undefined)
  })
  const err = form.formState.errors

  return (
    <Dialog open={open} onOpenChange={(o) => !upload.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>Upload document</DialogTitle><DialogDescription>Stored privately. Files are only accessible through short-lived signed links.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <button type="button" onClick={() => inputRef.current?.click()} className="flex w-full flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-6 text-sm hover:border-primary/60 hover:bg-primary/5"
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0] ?? null) }}>
            <Upload className="size-5 text-primary" />
            {file ? <span className="font-medium">{file.name} <span className="text-muted-foreground">({formatBytes(file.size)})</span></span> : <span>Tap to choose or drop a file (PDF, images, Office, max 25 MB)</span>}
          </button>
          <input ref={inputRef} type="file" hidden onChange={(e) => pick(e.target.files?.[0] ?? null)} />
          {fileError && <p className="text-xs text-destructive">{fileError}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="d-title">Title</Label><Input id="d-title" {...form.register('title')} />{err.title && <p className="text-xs text-destructive">{err.title.message}</p>}</div>
            <div className="space-y-1.5"><Label>Category</Label>
              <Select value={form.watch('category')} onValueChange={(v) => form.setValue('category', v as MetaIn['category'])}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{DOCUMENT_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{titleCase(c)}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5"><Label htmlFor="d-tags">Tags</Label><Input id="d-tags" placeholder="tenancy, 2026" {...form.register('tags')} /></div>
            <div className="space-y-1.5"><Label htmlFor="d-issue">Issue date</Label><Input id="d-issue" type="date" {...form.register('issue_date')} /></div>
            <div className="space-y-1.5"><Label htmlFor="d-exp">Expiry date</Label><Input id="d-exp" type="date" {...form.register('expiry_date')} /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="d-rem">Remind days before expiry</Label><Input id="d-rem" inputMode="numeric" {...form.register('reminder_days_before')} />{err.reminder_days_before && <p className="text-xs text-destructive">{err.reminder_days_before.message}</p>}</div>
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="d-desc">Description</Label><Textarea id="d-desc" rows={2} {...form.register('description')} /></div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={upload.isPending}>{upload.isPending && <Loader2 className="animate-spin" />} Upload</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export default function DocumentsPage() {
  const { propertyId } = useProperty()
  const { can } = useAuth()
  const online = useOnline()
  const [upload, setUpload] = useState(false)
  const [editing, setEditing] = useState<DocumentRow | null>(null)
  const [deleting, setDeleting] = useState<DocumentRow | null>(null)
  const preview = useDocumentPreview()
  const canManage = can('documents.manage', propertyId)
  const docs = useRows<DocumentRow>(['documents', propertyId, 'all'], () => supabase.from('documents').select('*').eq('property_id', propertyId).is('deleted_at', null).order('created_at', { ascending: false }))
  const saveMeta = useMut(async (v: MetaOut) => { unwrap(await supabase.from('documents').update(v).eq('id', editing!.id).select().single()) }, { invalidate: [['documents']], success: 'Details updated' })
  const del = useMut((d: DocumentRow) => removeDocument(d), { invalidate: [['documents']], success: 'Document removed' })
  const rows = docs.data ?? []
  const expiring = rows.filter((d) => { const n = daysUntil(d.expiry_date); return n !== null && n <= (d.reminder_days_before ?? 30) })

  const columns: Column<DocumentRow>[] = [
    { key: 'title', header: 'Document', primary: true, value: (d) => `${d.title} ${d.file_name} ${d.tags.join(' ')} ${d.description ?? ''}`, cell: (d) => (
      <div className="flex items-center gap-2.5">
        {isImage(d.mime_type) ? <ImageIcon className="size-4 shrink-0 text-info" /> : <FileText className="size-4 shrink-0 text-primary" />}
        <div className="min-w-0"><p className="truncate font-medium">{d.title}</p><p className="truncate text-xs text-muted-foreground">{d.file_name} · {formatBytes(d.size_bytes)}{d.entity_type ? ` · linked to ${d.entity_type}` : ''}</p></div>
      </div>) },
    { key: 'category', header: 'Category', value: (d) => d.category, cell: (d) => titleCase(d.category) },
    { key: 'tags', header: 'Tags', value: (d) => d.tags.join(', '), cell: (d) => <span className="text-xs text-muted-foreground">{d.tags.join(', ') || '—'}</span>, mobileHidden: true },
    { key: 'expiry', header: 'Expiry', value: (d) => d.expiry_date ?? '', cell: (d) => {
      const n = daysUntil(d.expiry_date)
      if (n === null) return <span className="text-muted-foreground">—</span>
      return n < 0 ? <StatusBadge status="expired" tone="red" label="Expired" /> : <span className={n <= (d.reminder_days_before ?? 30) ? 'font-medium text-warning' : ''}>{formatDate(d.expiry_date)}</span>
    } },
    { key: 'uploaded', header: 'Uploaded', value: (d) => d.created_at, cell: (d) => formatDate(d.created_at), mobileHidden: true },
    { key: 'actions', header: '', cell: (d) => (
      <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
        <Button size="icon-sm" variant="ghost" onClick={() => preview.open(d)} aria-label="Preview"><Eye /></Button>
        <Button size="icon-sm" variant="ghost" onClick={() => preview.download(d)} aria-label="Download"><Download /></Button>
        {canManage && <Button size="icon-sm" variant="ghost" onClick={() => setEditing(d)} aria-label="Edit details"><Pencil /></Button>}
        {canManage && <Button size="icon-sm" variant="ghost" onClick={() => setDeleting(d)} aria-label="Remove"><Trash2 /></Button>}
      </div>) },
  ]

  return (
    <div className="space-y-6">
      <PageHeader title="Documents" description="Agreements, bills, receipts, warranties and photos — stored privately."
        actions={canManage && <Button size="sm" disabled={!online} onClick={() => setUpload(true)}><Upload /> Upload</Button>} />
      <div className="grid grid-cols-3 gap-3">
        <StatCard label="Documents" value={rows.length} tone="teal" />
        <StatCard label="Expiring / expired" value={expiring.length} tone={expiring.length ? 'amber' : 'green'} />
        <StatCard label="Storage used" value={formatBytes(rows.reduce((a, d) => a + d.size_bytes, 0))} tone="blue" />
      </div>
      <DataTable data={rows} isLoading={docs.isLoading} error={docs.error} onRetry={() => docs.refetch()} columns={columns} rowKey={(d) => d.id}
        searchPlaceholder="Search title, file, tag…" initialSort={{ key: 'uploaded', dir: 'desc' }} onRowClick={(d) => preview.open(d)}
        filters={[
          { key: 'category', label: 'Category', value: (d) => d.category, options: options(DOCUMENT_CATEGORIES) },
          { key: 'linked', label: 'Linked to', value: (d) => d.entity_type ?? '__none', options: [{ value: '__none', label: 'General' }, ...options(['bill', 'expense', 'payment', 'maintenance', 'asset', 'occupant'] as const)] },
        ]}
        empty={<EmptyState icon={FileText} title="No documents yet" description="Upload tenancy agreements, warranties, insurance and more." />} />
      <UploadDialog open={upload} onOpenChange={setUpload} />
      {preview.dialog}
      <FormDialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)} title="Edit document details" schema={metaSchema} wide
        fields={[
          { name: 'title', label: 'Title', span: 2 }, { name: 'category', label: 'Category', type: 'select', options: options(DOCUMENT_CATEGORIES) },
          { name: 'tags', label: 'Tags' }, { name: 'issue_date', label: 'Issue date', type: 'date' }, { name: 'expiry_date', label: 'Expiry date', type: 'date' },
          { name: 'reminder_days_before', label: 'Remind days before expiry', type: 'number' }, { name: 'description', label: 'Description', type: 'textarea' },
        ]}
        defaultValues={{ ...editing, tags: editing?.tags.join(', ') ?? '' }} onSubmit={(v) => saveMeta.mutateAsync(v)} />
      <ConfirmDialog open={Boolean(deleting)} onOpenChange={(o) => !o && setDeleting(null)} title="Remove document?" destructive confirmLabel="Remove"
        description="The file is deleted from storage. Its metadata remains in the audit log." onConfirm={() => del.mutateAsync(deleting!)} />
    </div>
  )
}
