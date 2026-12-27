import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Download, Eye, FileText, FolderOpen, Image as ImageIcon, Loader2, Pencil, ScrollText, Trash2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useDocumentPreview } from '@/components/common/Attachments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable, type Column } from '@/components/common/DataTable'
import { PageHeader } from '@/components/common/PageHeader'
import { StatusBadge } from '@/components/common/display'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useHousehold } from '@/hooks/useHousehold'
import { useMut, useRows } from '@/hooks/useData'
import { useOnline } from '@/hooks/useOnline'
import { daysUntil, formatDate } from '@/lib/dates'
import { ACCEPTED_TYPES, DOCUMENT_CATEGORIES, documentCategoryLabel, documentSource, isImage, removeDocument, uploadDocument, validateFile } from '@/lib/documents'
import { formatBytes } from '@/lib/format'
import { supabase, unwrap } from '@/lib/supabase'
import type { DocumentRow } from '@/lib/types'
import { Field, OptionSelect } from '@/features/finance/forms'

function useDocuments() {
  const { householdId } = useHousehold()
  return useRows<DocumentRow>(['documents', householdId, 'library'], () => supabase.from('documents').select('*').eq('household_id', householdId).is('deleted_at', null).order('created_at', { ascending: false }), Boolean(householdId))
}

export function ExpiryText({ doc }: { doc: Pick<DocumentRow, 'expires_on'> }) {
  const d = doc.expires_on ? daysUntil(doc.expires_on) : null
  if (d === null) return <span className="text-muted-foreground">—</span>
  if (d < 0) return <span className="font-medium text-destructive">Expired {formatDate(doc.expires_on)}</span>
  if (d <= 60) return <span className="font-medium text-warning">Expires in {d} day{d === 1 ? '' : 's'}</span>
  return <span>{formatDate(doc.expires_on)}</span>
}

function UploadDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { householdId } = useHousehold()
  const { session } = useAuth()
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [v, setV] = useState({ title: '', category: 'agreement', expires_on: '', notes: '' })
  const [error, setError] = useState<string | null>(null)
  const upload = useMut(
    () => uploadDocument(file!, { householdId, userId: session!.user.id, title: v.title.trim(), category: v.category, expiresOn: v.expires_on || null, notes: v.notes.trim() || null }),
    { invalidate: [['documents', householdId], ['activity']], success: 'Document uploaded' },
  )
  useEffect(() => {
    if (open) {
      setFile(null)
      setV({ title: '', category: 'agreement', expires_on: '', notes: '' })
      setError(null)
    }
  }, [open])
  const pick = (f: File | undefined) => {
    if (!f) return
    const problem = validateFile(f)
    setError(problem)
    if (problem) return
    setFile(f)
    if (!v.title) setV((s) => ({ ...s, title: f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ') }))
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !upload.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Upload a house document</DialogTitle>
          <DialogDescription>Tenancy agreement, inventory list from the landlord, house rules, insurance… Files are private to your house.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]) }}
            className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/5"
          >
            <Upload className="size-5" />
            {file ? <span className="font-medium text-foreground">{file.name} · {formatBytes(file.size)}</span> : 'Choose a file or drop it here (PDF or photo, up to 25 MB)'}
          </button>
          <input ref={inputRef} type="file" className="hidden" accept={ACCEPTED_TYPES.join(',')} onChange={(e) => pick(e.target.files?.[0])} />
          {error && <p className="text-xs text-destructive">{error}</p>}
          <Field label="Title"><Input value={v.title} maxLength={160} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Category"><OptionSelect options={DOCUMENT_CATEGORIES} value={v.category} onChange={(c) => setV({ ...v, category: c })} /></Field>
            <Field label="Expires (optional)" hint="Shows a reminder before it runs out"><Input type="date" value={v.expires_on} onChange={(e) => setV({ ...v, expires_on: e.target.value })} /></Field>
          </div>
          <Field label="Notes (optional)"><Textarea rows={2} maxLength={1000} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={upload.isPending}>Cancel</Button>
          <Button disabled={!file || !v.title.trim() || upload.isPending} onClick={() => upload.mutateAsync(undefined).then(() => onOpenChange(false)).catch(() => undefined)}>
            {upload.isPending ? <Loader2 className="animate-spin" /> : <Upload />} Upload
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EditDialog({ doc, onOpenChange }: { doc: DocumentRow | null; onOpenChange: (o: boolean) => void }) {
  const { householdId } = useHousehold()
  const [v, setV] = useState({ title: '', category: 'other', expires_on: '', notes: '' })
  const save = useMut(
    async () => unwrap(await supabase.from('documents').update({ title: v.title.trim(), category: v.category, expires_on: v.expires_on || null, notes: v.notes.trim() || null }).eq('id', doc!.id)),
    { invalidate: [['documents', householdId]], success: 'Saved' },
  )
  useEffect(() => {
    if (doc) setV({ title: doc.title, category: doc.category, expires_on: doc.expires_on ?? '', notes: doc.notes ?? '' })
  }, [doc])
  return (
    <Dialog open={Boolean(doc)} onOpenChange={(o) => !save.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Edit document details</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <Field label="Title"><Input value={v.title} maxLength={160} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Category"><OptionSelect options={DOCUMENT_CATEGORIES} value={v.category} onChange={(c) => setV({ ...v, category: c })} /></Field>
            <Field label="Expires"><Input type="date" value={v.expires_on} onChange={(e) => setV({ ...v, expires_on: e.target.value })} /></Field>
          </div>
          <Field label="Notes"><Textarea rows={2} maxLength={1000} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>Cancel</Button>
          <Button disabled={!v.title.trim() || save.isPending} onClick={() => save.mutateAsync(undefined).then(() => onOpenChange(false)).catch(() => undefined)}>{save.isPending && <Loader2 className="animate-spin" />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default function DocumentsPage() {
  const docs = useDocuments()
  const online = useOnline()
  const { session } = useAuth()
  const { householdId, allMembers, memberName, isOwner } = useHousehold()
  const preview = useDocumentPreview()
  const [params, setParams] = useSearchParams()
  const [uploading, setUploading] = useState(false)
  const [editing, setEditing] = useState<DocumentRow | null>(null)
  const [deleting, setDeleting] = useState<DocumentRow | null>(null)
  const remove = useMut((d: DocumentRow) => removeDocument(d), { invalidate: [['documents', householdId], ['activity']], success: 'Document removed' })

  useEffect(() => {
    if (params.get('new') !== '1') return
    setUploading(true)
    const p = new URLSearchParams(params)
    p.delete('new')
    setParams(p, { replace: true })
  }, [params, setParams])

  const uploader = (d: DocumentRow) => {
    const m = allMembers.find((x) => x.user_id === d.uploaded_by)
    return m ? memberName(m.id) : 'Someone'
  }
  const canRemove = (d: DocumentRow) => isOwner || d.uploaded_by === session?.user.id

  const key = useMemo(() => {
    const rows = docs.data ?? []
    const agreement = rows.filter((d) => d.category === 'agreement').sort((a, b) => (b.expires_on ?? '').localeCompare(a.expires_on ?? '') || b.created_at.localeCompare(a.created_at))[0]
    const expiring = rows.filter((d) => d.expires_on && daysUntil(d.expires_on)! <= 60).length
    return { agreement, expiring, standalone: rows.filter((d) => !d.entity_type).length, attached: rows.filter((d) => d.entity_type).length }
  }, [docs.data])

  const columns: Column<DocumentRow>[] = [
    {
      key: 'title', header: 'Document', primary: true, value: (d) => `${d.title} ${d.file_name} ${d.notes ?? ''}`,
      cell: (d) => (
        <span className="flex items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">{isImage(d.mime_type) ? <ImageIcon className="size-4" /> : <FileText className="size-4" />}</span>
          <span className="min-w-0">
            <span className="block truncate font-medium">{d.title}</span>
            <span className="block truncate text-xs text-muted-foreground">{d.file_name} · {formatBytes(d.size_bytes)}</span>
          </span>
        </span>
      ),
    },
    { key: 'category', header: 'Category', value: (d) => documentCategoryLabel(d.category), cell: (d) => <StatusBadge status={d.category} label={documentCategoryLabel(d.category)} tone="gray" /> },
    {
      key: 'source', header: 'Attached to', mobileHidden: true, value: (d) => documentSource(d).label,
      cell: (d) => {
        const s = documentSource(d)
        return s.to ? <Link to={s.to} onClick={(e) => e.stopPropagation()} className="text-primary hover:underline">{s.label}</Link> : <span className="text-muted-foreground">{s.label}</span>
      },
    },
    { key: 'expires', header: 'Expires', mobileHidden: true, value: (d) => d.expires_on ?? '', cell: (d) => <ExpiryText doc={d} /> },
    { key: 'added', header: 'Added', value: (d) => d.created_at, cell: (d) => <span className="whitespace-nowrap">{formatDate(d.created_at)} <span className="block text-xs text-muted-foreground">{uploader(d)}</span></span> },
    {
      key: 'actions', header: '', sortable: false, align: 'right',
      cell: (d) => (
        <span className="flex justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
          <Button size="icon" variant="ghost" className="size-8" onClick={() => preview.open(d)} aria-label={`Preview ${d.title}`}><Eye /></Button>
          <Button size="icon" variant="ghost" className="size-8" onClick={() => preview.download(d)} aria-label={`Download ${d.title}`}><Download /></Button>
          <Button size="icon" variant="ghost" className="size-8" onClick={() => setEditing(d)} disabled={!online} aria-label={`Edit ${d.title}`}><Pencil /></Button>
          {canRemove(d) && <Button size="icon" variant="ghost" className="size-8 text-destructive hover:text-destructive" onClick={() => setDeleting(d)} disabled={!online} aria-label={`Remove ${d.title}`}><Trash2 /></Button>}
        </span>
      ),
    },
  ]

  return (
    <>
      <PageHeader title="Documents" description="Every file in the house in one place: the tenancy agreement, receipts, bills, warranties and photos." actions={<Button onClick={() => setUploading(true)} disabled={!online}><Upload /> Upload</Button>} />
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Card className="gap-2 p-4 sm:col-span-2">
          <div className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><ScrollText className="size-4" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Tenancy agreement</p>
              {key.agreement ? <p className="truncate font-semibold">{key.agreement.title}</p> : <p className="text-sm text-muted-foreground">Not uploaded yet</p>}
            </div>
            {key.agreement ? (
              <Button size="sm" variant="outline" onClick={() => preview.open(key.agreement!)}><Eye /> Open</Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setUploading(true)} disabled={!online}><Upload /> Upload</Button>
            )}
          </div>
          {key.agreement && <p className="text-sm">Expires: <ExpiryText doc={key.agreement} /></p>}
        </Card>
        <Card className="gap-1 p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Files</p>
          <p className="text-xl font-semibold">{(docs.data ?? []).length}</p>
          <p className="text-xs text-muted-foreground">{key.standalone} house documents · {key.attached} attached to records{key.expiring ? ` · ${key.expiring} expiring soon` : ''}</p>
        </Card>
      </div>
      <DataTable
        data={docs.data}
        isLoading={docs.isLoading}
        error={docs.error}
        onRetry={() => docs.refetch()}
        columns={columns}
        rowKey={(d) => d.id}
        onRowClick={(d) => void preview.open(d)}
        searchPlaceholder="Search documents…"
        initialSort={{ key: 'added', dir: 'desc' }}
        filters={[
          { key: 'cat', label: 'Categories', options: DOCUMENT_CATEGORIES, value: (d) => d.category },
          { key: 'src', label: 'Where', options: [{ value: 'house', label: 'House documents' }, { value: 'attached', label: 'Attached to records' }], value: (d) => (d.entity_type ? 'attached' : 'house') },
        ]}
        empty={<EmptyState icon={FolderOpen} title="No documents yet" description="Upload the tenancy agreement first. Receipts and photos added to bills, expenses, repairs and items also show up here." action={<Button onClick={() => setUploading(true)} disabled={!online}><Upload /> Upload</Button>} />}
      />
      {preview.dialog}
      <UploadDialog open={uploading} onOpenChange={setUploading} />
      <EditDialog doc={editing} onOpenChange={(o) => !o && setEditing(null)} />
      <ConfirmDialog open={Boolean(deleting)} onOpenChange={(o) => !o && setDeleting(null)} title={`Remove “${deleting?.title}”?`} description="The file is deleted from storage. A record that it existed stays in the activity log." confirmLabel="Remove" destructive onConfirm={() => remove.mutateAsync(deleting!)} />
    </>
  )
}
